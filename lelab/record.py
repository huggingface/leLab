# Copyright 2025 The HuggingFace Inc. team. All rights reserved.
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

import logging
import re
import shutil
import threading
import time
from datetime import datetime
from typing import Any

from huggingface_hub.utils import validate_repo_id
from pydantic import BaseModel, field_validator

from lerobot.configs.dataset import DatasetRecordConfig
from lerobot.configs.video import RGBEncoderConfig
from lerobot.datasets import LeRobotDataset
from lerobot.robots.so_follower import SO101FollowerConfig

# Import the main record functionality to reuse it
from lerobot.scripts.lerobot_record import RecordConfig
from lerobot.teleoperators.so_leader import SO101LeaderConfig

from .camera_config import lerobot_camera_settings, validate_camera_rotations
from .episode_media import UnreadableDatasetError, ensure_episode_index, resolve_dataset_dir
from .utils import hf_auth
from .utils.config import setup_calibration_files, with_lelab_tag
from .utils.devices import follower_lock, safe_disconnect_device

logger = logging.getLogger(__name__)

LOCAL_DATASET_NAMESPACE = "local"

# Global variables for recording state
recording_active = False
recording_thread: threading.Thread | None = None
# Live SO101Follower for the active session, set once the robot connects so the
# /camera-feed endpoint can peek its cameras' latest frames. Reset to None on
# teardown. Always gated behind `recording_active` by readers.
current_robot = None
recording_events = None  # Events dict for controlling recording session
recording_config = None  # Store recording configuration
recording_start_time = None  # Track when recording started
session_end_elapsed_seconds = None  # Final session duration after the run ends
current_episode = 1  # Track current episode number
saved_episodes = 0  # Track how many episodes have been saved
current_phase = "preparing"  # Track current phase: "preparing", "recording", "resetting", "completed"
phase_start_time = None  # Track when current phase started
last_recording_info: dict[str, Any] | None = (
    None  # Snapshot of the most recently completed dataset (for /dataset-info)
)
# Frames LeRobot's streaming encoder dropped in the active session, per video key.
_drop_counter: "EncoderDropCounter | None" = None

# LeRobot's VideoEncodingManager drops a frame when a camera's encoder queue is
# full (the encoder is slower than the camera) and says so only in its log, once
# for the first frame and then every tenth. The dataset keeps every parquet row,
# so the video ends up shorter than the episode and nothing in the UI shows it.
_QUEUE_FULL = re.compile(r"Encoder queue full for (\S+), dropped (\d+) frame")
_EPISODE_DONE = re.compile(r"Episode finished with (\d+) dropped frame\(s\) for (\S+?)\.?$")


class EncoderDropCounter(logging.Handler):
    """Counts dropped frames from the streaming encoder's own warnings.

    Reads the two messages ``lerobot.datasets.video_utils`` logs (the running count
    within an episode, and the per-episode total when it finishes), so it needs no
    access to the encoder internals. ``totals()`` is the session's count per camera.
    """

    LOGGER_NAME = "lerobot.datasets.video_utils"

    def __init__(self) -> None:
        super().__init__(level=logging.WARNING)
        self._lock = threading.Lock()
        self._finished: dict[str, int] = {}
        self._episode: dict[str, int] = {}

    def emit(self, record: logging.LogRecord) -> None:
        message = record.getMessage()
        if match := _QUEUE_FULL.search(message):
            with self._lock:
                self._episode[match.group(1)] = int(match.group(2))
        elif match := _EPISODE_DONE.search(message):
            count, key = int(match.group(1)), match.group(2)
            with self._lock:
                self._finished[key] = self._finished.get(key, 0) + count
                self._episode.pop(key, None)

    def totals(self) -> dict[str, int]:
        with self._lock:
            keys = set(self._finished) | set(self._episode)
            return {key: self._finished.get(key, 0) + self._episode.get(key, 0) for key in sorted(keys)}

    def __enter__(self) -> "EncoderDropCounter":
        logging.getLogger(self.LOGGER_NAME).addHandler(self)
        return self

    def __exit__(self, *exc_info) -> None:
        logging.getLogger(self.LOGGER_NAME).removeHandler(self)


class RecordingRequest(BaseModel):
    leader_port: str
    follower_port: str
    leader_config: str
    follower_config: str
    dataset_repo_id: str
    single_task: str
    num_episodes: int = 5
    episode_time_s: int = 30
    reset_time_s: int = 10
    fps: int = 30
    video: bool = True
    push_to_hub: bool = False
    tags: list[str] = []
    private: bool = False
    resume: bool = False
    streaming_encoding: bool = True
    # LeRobot video codec for the camera streams: None keeps LeRobot's default
    # (libsvtav1). "h264" is the choice for a CPU that cannot encode AV1 at the
    # camera rate, which the encoder reports as dropped frames.
    video_codec: str | None = None
    cameras: dict[str, dict[str, Any]] = {}
    test_mode: bool = False  # Skip robot connection for testing

    @field_validator("cameras")
    @classmethod
    def validate_rotations(cls, cameras: dict[str, dict[str, Any]]) -> dict[str, dict[str, Any]]:
        return validate_camera_rotations(cameras)


class UploadRequest(BaseModel):
    dataset_repo_id: str
    tags: list[str] = []
    private: bool = False


class DatasetInfoRequest(BaseModel):
    dataset_repo_id: str
    delete_from_hub: bool = False


def _normalize_dataset_repo_id(repo_id: str) -> str:
    """Return a LeRobot-compatible dataset ID while preserving Hub IDs.

    The landing page deliberately accepts a bare dataset name while the user is
    not authenticated. LeRobot still requires an ``owner/name`` ID for local
    recordings, so local-only recordings use a reserved local namespace.
    """
    if "/" in repo_id:
        namespace, name = repo_id.split("/", 1)
        name = re.sub(r"[^A-Za-z0-9._-]", "_", name)
        return f"{namespace}/{name}"

    name = re.sub(r"[^A-Za-z0-9._-]", "_", repo_id)
    return f"{LOCAL_DATASET_NAMESPACE}/{name}"


def _platform_backend():
    """Pin the OpenCV backend per-platform so the index→camera mapping matches
    what the /available-cameras thumbnails were captured with. cv2.CAP_ANY can
    pick different backends across calls on macOS, silently reordering cameras
    between the modal preview and the recording."""
    import platform

    from lerobot.cameras.configs import Cv2Backends

    system = platform.system()
    if system == "Darwin":
        return Cv2Backends.AVFOUNDATION
    if system == "Linux":
        return Cv2Backends.V4L2
    if system == "Windows":
        # DirectShow, matching the order /available-cameras enumerates (via
        # pygrabber) so a camera_index always opens the previewed device.
        return Cv2Backends.DSHOW
    return Cv2Backends.ANY


def _build_camera_configs(cameras: dict, default_backend) -> dict:
    """Convert the frontend camera dict into OpenCVCameraConfig objects.

    `backend` (a Cv2Backends name) and `fourcc` (a 4-char code) are optional per
    camera; when omitted they fall back to `default_backend` and auto-detect.
    """
    from lerobot.cameras.configs import Cv2Backends, Cv2Rotation
    from lerobot.cameras.opencv import OpenCVCameraConfig

    camera_configs: dict = {}
    for camera_name, camera_data in cameras.items():
        if camera_data.get("type") != "opencv":
            logger.warning(
                f"⚠️ CAMERA CONFIG: Unsupported camera type '{camera_data.get('type')}' for {camera_name}"
            )
            continue

        backend_name = camera_data.get("backend")
        backend = Cv2Backends[backend_name] if backend_name else default_backend
        fourcc = camera_data.get("fourcc") or None
        settings = lerobot_camera_settings(camera_data)

        camera_configs[camera_name] = OpenCVCameraConfig(
            index_or_path=camera_data.get("camera_index", 0),
            backend=backend,
            fps=camera_data.get("fps"),
            width=settings.get("width"),
            height=settings.get("height"),
            rotation=Cv2Rotation(settings.get("rotation", 0)),
            fourcc=fourcc,
        )
        logger.info(
            f"✅ CAMERA CONFIG: {camera_name} -> OpenCVCameraConfig("
            f"index={camera_data.get('camera_index')}, backend={backend.name}, "
            f"{camera_data.get('width')}x{camera_data.get('height')}@{camera_data.get('fps')}fps, "
            f"fourcc={fourcc}, rotation={camera_data.get('rotation', 0)})"
        )
    return camera_configs


def create_record_config(request: RecordingRequest) -> RecordConfig:
    """Create a RecordConfig from the recording request"""
    from lerobot.utils.constants import HF_LEROBOT_HOME

    # Setup calibration files
    leader_config_name, follower_config_name = setup_calibration_files(
        request.leader_config, request.follower_config
    )

    # Convert the frontend camera dict into OpenCVCameraConfig objects. Backend
    # defaults to the platform pin unless the request overrides it per camera.
    camera_configs = _build_camera_configs(request.cameras, _platform_backend())

    # Create robot config
    robot_config = SO101FollowerConfig(
        port=request.follower_port,
        id=follower_config_name,
        cameras=camera_configs,
    )

    # Create teleop config
    teleop_config = SO101LeaderConfig(
        port=request.leader_port,
        id=leader_config_name,
    )

    # Create dataset config
    encoder_kwargs = {}
    if request.video_codec:
        # RGBEncoderConfig rejects a codec LeRobot does not know, which
        # handle_start_recording reports to the caller.
        encoder_kwargs["rgb_encoder"] = RGBEncoderConfig(vcodec=request.video_codec)
    dataset_config = DatasetRecordConfig(
        repo_id=request.dataset_repo_id,
        # LeRobot's create() defaults to this directory, but resume() refuses
        # root=None, so spell it out for both.
        root=HF_LEROBOT_HOME / request.dataset_repo_id,
        single_task=request.single_task,
        num_episodes=request.num_episodes,
        episode_time_s=request.episode_time_s,
        reset_time_s=request.reset_time_s,
        fps=request.fps,
        video=request.video,
        push_to_hub=request.push_to_hub,
        # Upstream typing: tags is `list[str] | None`. None when push is off
        # keeps the lerobot default.
        tags=with_lelab_tag(request.tags) if request.push_to_hub else None,
        private=request.private,
        streaming_encoding=request.streaming_encoding,
        **encoder_kwargs,
    )

    # Create the main record config
    record_config = RecordConfig(
        robot=robot_config,
        teleop=teleop_config,
        dataset=dataset_config,
        resume=request.resume,
        display_data=False,  # Don't display data in API mode
        play_sounds=False,  # Don't play sounds in API mode
    )

    return record_config


def handle_start_recording(request: RecordingRequest) -> dict[str, Any]:
    """Handle start recording request by using the existing record() function"""
    global \
        recording_active, \
        recording_thread, \
        recording_events, \
        recording_config, \
        recording_start_time, \
        session_end_elapsed_seconds, \
        current_episode, \
        saved_episodes, \
        current_phase, \
        phase_start_time, \
        last_recording_info

    from . import replay as _replay, rollout as _rollout, teleoperate as _teleoperate

    # Claim the active flag under the lock so two concurrent starts can't both
    # pass the precondition check.
    with follower_lock:
        if recording_active:
            return {"success": False, "message": "Recording is already active"}
        if _teleoperate.teleoperation_active:
            return {"success": False, "message": "Teleoperation is currently active. Stop it first."}
        if _rollout.inference_active:
            return {"success": False, "message": "Inference is currently active. Stop it first."}
        if _replay.replay_active:
            return {"success": False, "message": "Replay is currently active. Stop it first."}
        recording_active = True
        recording_thread = None
        recording_events = None
        recording_config = None
        recording_start_time = None
        session_end_elapsed_seconds = None
        current_episode = 1
        saved_episodes = 0
        current_phase = "preparing"
        phase_start_time = None
        last_recording_info = None

    try:
        # Sanitize the dataset name so push_to_hub never rejects a finished
        # recording over an invalid character. HF repo names allow only
        # [A-Za-z0-9._-]; everything else becomes "_".
        if request.dataset_repo_id:
            request.dataset_repo_id = _normalize_dataset_repo_id(request.dataset_repo_id)
        # Stamp the repo_id with a timestamp (matches lerobot-record CLI behavior),
        # so each session lands in a unique directory and the frontend gets the
        # final id back in the response and status payload.
        if not request.resume and request.dataset_repo_id:
            request.dataset_repo_id = f"{request.dataset_repo_id}_{datetime.now().strftime('%Y%m%d_%H%M%S')}"
        if request.resume:
            ensure_episode_index(request.dataset_repo_id)

        logger.info(f"Starting recording for dataset: {request.dataset_repo_id}")
        logger.info(f"Task: {request.single_task}")

        recording_config = request
        recording_events = {
            "exit_early": False,  # Right arrow key -> "Skip to next episode" button
            "stop_recording": False,  # ESC key -> "Stop recording" button
            "rerecord_episode": False,  # Left arrow key -> "Re-record episode" button
        }

        record_config = create_record_config(request)

        def recording_worker():
            global \
                recording_active, \
                recording_start_time, \
                session_end_elapsed_seconds, \
                current_phase, \
                phase_start_time, \
                current_episode, \
                saved_episodes, \
                last_recording_info, \
                _drop_counter
            recording_start_time = time.time()
            current_episode = 1
            saved_episodes = 0
            # Assume the dir isn't ours until the probe says otherwise, so a
            # failing probe can never make cleanup delete existing data.
            dir_preexisted = True

            try:
                dir_preexisted = _dataset_dir_preexisted(request.dataset_repo_id)
                logger.info(
                    "Recording session started: dataset=%s task=%r episodes=%d",
                    request.dataset_repo_id,
                    request.single_task,
                    request.num_episodes,
                )

                # Give the frontend's camera streams time to release the
                # underlying devices before lerobot tries to open them.
                if request.cameras:
                    logger.info(
                        "Waiting for camera resources to be released (cameras: %s)",
                        list(request.cameras.keys()),
                    )
                    time.sleep(2.0)

                with EncoderDropCounter() as drops:
                    _drop_counter = drops
                    dataset = record_with_web_events(record_config, recording_events)
                logger.info(f"Recording completed successfully. Dataset has {dataset.num_episodes} episodes")
                if dropped := drops.totals():
                    logger.warning(
                        "The video encoder dropped frames (%s): the videos are shorter than the episodes. "
                        "Record with video_codec='h264' or lower the camera resolution or fps.",
                        dropped,
                    )
                last_recording_info = {
                    "success": True,
                    "dataset_repo_id": request.dataset_repo_id,
                    "num_episodes": dataset.num_episodes,
                    "single_task": request.single_task,
                    "fps": dataset.fps,
                    "features": list(dataset.features.keys()),
                    "total_frames": dataset.num_frames,
                    "robot_type": getattr(dataset.meta, "robot_type", "Unknown robot"),
                    "dropped_frames": dropped,
                }
            except Exception as e:
                logger.exception("Recording session failed: %s", e)
                current_phase = "error"
                if recording_start_time:
                    session_end_elapsed_seconds = int(time.time() - recording_start_time)
                # Episodes already saved survive the failure (it can happen in
                # the reset phase, in finalize, or in the Hub push), so keep the
                # count: the frontend still offers them for upload.
                last_recording_info = {
                    "success": False,
                    "error": str(e) or repr(e),
                    "dataset_repo_id": request.dataset_repo_id,
                    "saved_episodes": saved_episodes,
                    "dropped_frames": _drop_counter.totals() if _drop_counter else {},
                }
                _cleanup_failed_recording(
                    request.dataset_repo_id, request.resume, saved_episodes, dir_preexisted
                )
            finally:
                if current_phase != "error":
                    current_phase = "completed"
                if recording_start_time:
                    session_end_elapsed_seconds = int(time.time() - recording_start_time)
                recording_active = False
                recording_start_time = None
                phase_start_time = None
                current_episode = 1
                saved_episodes = 0
                logger.info("Recording session ended")

        recording_thread = threading.Thread(target=recording_worker, name="recording-worker", daemon=True)
        recording_thread.start()

        return {
            "success": True,
            "message": "Recording started successfully",
            "dataset_id": request.dataset_repo_id,
            "num_episodes": request.num_episodes,
        }

    except Exception as e:
        recording_active = False
        logger.error(f"Failed to start recording: {e}")
        return {"success": False, "message": f"Failed to start recording: {str(e)}"}


def handle_stop_recording() -> dict[str, Any]:
    """Handle stop recording request - replaces ESC key"""
    global current_phase, phase_start_time

    if not recording_active or recording_events is None:
        return {"success": False, "message": "No recording session is active"}

    recording_events["stop_recording"] = True
    recording_events["exit_early"] = True
    current_phase = "stopping"
    phase_start_time = None
    logger.info("Stop recording triggered from web interface")
    return {
        "success": True,
        "message": "Recording stop requested successfully",
        "session_ending": True,
    }


def stop_recording_and_wait() -> None:
    """Stop the active session and wait for it to finalize its dataset.

    The worker is a daemon thread, so a server exiting mid-session kills it
    before finalize(): the data file and episode index stay unreadable and the
    whole session is lost.
    """
    thread = recording_thread
    if thread is None or not thread.is_alive():
        return
    handle_stop_recording()
    # Covers finalize() encoding any videos still queued.
    timeout_s = 60
    logger.info("Saving the recording before exiting (up to %ds)...", timeout_s)
    thread.join(timeout_s)
    if thread.is_alive():
        logger.error(
            "Recording did not finish saving in time; %s may be unreadable", recording_config.dataset_repo_id
        )


def handle_exit_early() -> dict[str, Any]:
    """Handle exit early request - replaces right arrow key"""
    if not recording_active or recording_events is None:
        return {"success": False, "message": "No recording session is active"}
    recording_events["exit_early"] = True
    # Tracking flag that record_loop won't reset, so the worker can tell
    # "user pressed skip" from "control_time_s elapsed naturally".
    recording_events["_exit_early_triggered"] = True
    logger.info("Exit early triggered (current phase: %s)", current_phase)
    phase_name = "recording phase" if current_phase == "recording" else "reset phase"
    return {
        "success": True,
        "message": f"Exit early triggered successfully for {phase_name}",
        "current_phase": current_phase,
        "events_state": dict(recording_events),
    }


def handle_rerecord_episode() -> dict[str, Any]:
    """Handle rerecord episode request - replaces left arrow key"""
    if not recording_active or recording_events is None:
        return {"success": False, "message": "No recording session is active"}
    recording_events["rerecord_episode"] = True
    recording_events["exit_early"] = True
    logger.info("Re-record episode triggered")
    return {
        "success": True,
        "message": "Re-record episode requested successfully",
        "events_state": dict(recording_events),
    }


def handle_recording_status() -> dict[str, Any]:
    """Handle recording status request"""
    # If recording is not active and phase is completed or error, indicate session has ended
    session_ended = not recording_active and current_phase in ["completed", "error"]

    # Log when session has ended to help debug frontend polling
    if session_ended:
        if current_phase == "error":
            logger.info(
                "📡 RECORDING STATUS REQUEST: Session failed with error - frontend should stop polling"
            )
            print("📡 STATUS CHANGE: Frontend is still polling after session error - should stop now")
        else:
            logger.info("📡 RECORDING STATUS REQUEST: Session has ended - frontend should stop polling")
            print("📡 STATUS CHANGE: Frontend is still polling after session end - should stop now")

    status = {
        "recording_active": recording_active,
        "current_phase": current_phase,  # "preparing", "recording", "resetting", "completed"
        "session_ended": session_ended,  # New field to indicate session completion
        "available_controls": {
            "stop_recording": recording_active,  # ESC key replacement
            "exit_early": recording_active,  # Right arrow key replacement
            "rerecord_episode": recording_active
            and current_phase == "recording",  # Only during recording phase
        },
        "message": "Recording session failed with error - check logs"
        if current_phase == "error"
        else (
            "Recording session has ended - stop polling"
            if session_ended
            else "Recording status retrieved successfully"
        ),
    }

    # Always echo the stamped dataset id whenever a config exists, so the frontend
    # can read the actual on-disk repo_id (post stamp) for upload navigation.
    if recording_config:
        status["dataset_repo_id"] = recording_config.dataset_repo_id

    # Carry the failure reason and how much of the session survived it, so the
    # frontend can offer a partial dataset for upload and only send the user
    # home when nothing was saved.
    if current_phase == "error" and last_recording_info:
        status["error"] = last_recording_info.get("error", "Unknown error")
        status["saved_episodes"] = last_recording_info.get("saved_episodes", 0)

    # Add episode information if recording is active
    if recording_active and recording_config:
        status["current_episode"] = current_episode
        status["total_episodes"] = recording_config.num_episodes
        status["saved_episodes"] = saved_episodes  # Track completed episodes
        # Frames the streaming encoder has dropped so far, per camera stream, so
        # a CPU that cannot keep up shows during the session and not in the videos.
        status["dropped_frames"] = _drop_counter.totals() if _drop_counter else {}
        # Names of the cameras the user configured for this session. The frontend
        # renders a live /camera-feed/{name} preview for exactly these — nothing
        # else — so only configured cameras are ever shown.
        status["cameras"] = list(recording_config.cameras.keys())

        # Add session start time if available
        if recording_start_time:
            status["session_start_time"] = recording_start_time
            status["session_elapsed_seconds"] = int(time.time() - recording_start_time)

        # Add phase timing information
        if phase_start_time:
            status["phase_start_time"] = phase_start_time
            status["phase_elapsed_seconds"] = int(time.time() - phase_start_time)

            # Add phase time limits
            if current_phase == "recording":
                status["phase_time_limit_s"] = recording_config.episode_time_s
            elif current_phase == "resetting":
                status["phase_time_limit_s"] = recording_config.reset_time_s
    elif session_end_elapsed_seconds is not None:
        status["session_elapsed_seconds"] = session_end_elapsed_seconds

    return status


def camera_feed_frames(cam_key: str, fps: float = 15.0):
    """Yield multipart-MJPEG chunks of one recording camera's latest frames.

    Reads via the camera's non-blocking `read_latest()` peek, so it shares the
    record loop's lock-protected frame buffer with zero device contention (never
    `async_read()`, which would consume the new-frame event and could disturb
    record timing). Streams only while a session is live and the named camera
    exists; ends cleanly otherwise so the browser <img> stops. Capped well below
    the record fps so it stays a passive observer.
    """
    import cv2

    interval = 1.0 / fps
    # The session sets `current_robot` only after the robot connects (which is
    # preceded by a ~2s camera-release wait), so give it a moment to appear.
    deadline = time.time() + 15.0
    while recording_active and current_robot is None and time.time() < deadline:
        time.sleep(0.1)

    while recording_active:
        # Snapshot the module global once per iteration. The recording teardown
        # clears current_robot before it disconnects the cameras, so reading it
        # a single time avoids dereferencing a robot that went away between the
        # check and the access.
        robot = current_robot
        if robot is None:
            break
        cam = robot.cameras.get(cam_key)
        if cam is None:
            # Unknown/removed camera — nothing to stream.
            break
        try:
            # read_latest() returns an RGB frame (OpenCVCamera default color
            # mode); may raise if the camera hasn't produced a fresh frame yet.
            frame = cam.read_latest()
        except (TimeoutError, RuntimeError):
            time.sleep(interval)
            continue
        except Exception as e:
            logger.warning("camera-feed %s: unexpected read error: %s", cam_key, e)
            break

        bgr = cv2.cvtColor(frame, cv2.COLOR_RGB2BGR)
        ok, buf = cv2.imencode(".jpg", bgr)
        if not ok:
            time.sleep(interval)
            continue
        yield b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + buf.tobytes() + b"\r\n"
        time.sleep(interval)


def handle_get_dataset_info(request: DatasetInfoRequest) -> dict[str, Any]:
    """Return dataset metadata — from the most recent session if it matches,
    otherwise by loading the local LeRobot cache copy."""
    if last_recording_info and last_recording_info.get("dataset_repo_id") == request.dataset_repo_id:
        return last_recording_info

    try:
        from lerobot.datasets import LeRobotDataset

        ensure_episode_index(request.dataset_repo_id)

        dataset = LeRobotDataset(request.dataset_repo_id)
        return {
            "success": True,
            "dataset_repo_id": request.dataset_repo_id,
            "num_episodes": dataset.num_episodes,
            "single_task": getattr(dataset.meta, "single_task", "Unknown task"),
            "fps": dataset.fps,
            "features": list(dataset.features.keys()),
            "total_frames": dataset.num_frames,
            "robot_type": getattr(dataset.meta, "robot_type", "Unknown robot"),
        }
    except UnreadableDatasetError as e:
        logger.warning(str(e))
        return {"success": False, "message": str(e)}

    except Exception as e:
        logger.warning(f"Could not load local dataset {request.dataset_repo_id}: {e}")
        return {
            "success": False,
            "message": f"Dataset {request.dataset_repo_id} not found locally",
        }


def _resolve_dataset_dir(repo_id: str):
    """Resolve `repo_id` to a path strictly inside the local dataset cache, or None.

    Shared traversal guard for anything that deletes a dataset directory by
    repo_id coming from a request rather than a local scan. Uses
    `episode_media.lerobot_cache_root()`, which reads the cache root from the
    environment at call time rather than importing lerobot's `HF_LEROBOT_HOME`
    constant (frozen at import, so it wouldn't see a root set after startup).
    """
    from . import episode_media

    root = episode_media.lerobot_cache_root()
    target = (root / repo_id).resolve()
    if target == root or root not in target.parents:
        return None
    return target


def _dataset_dir_preexisted(dataset_repo_id: str) -> bool:
    """Whether the dataset dir already exists; True (conservative) if it can't be probed."""
    if not dataset_repo_id:
        return False
    try:
        target = _resolve_dataset_dir(dataset_repo_id)
        return target is not None and target.exists()
    except Exception as e:
        logger.warning(f"Could not probe dataset directory for {dataset_repo_id}: {e}")
        return True


def _cleanup_failed_recording(
    dataset_repo_id: str, resume: bool, saved_episodes: int, dir_preexisted: bool
) -> None:
    """Remove a dataset dir a failed recording created but never saved into.

    A dataset dir is written (meta/info.json etc.) as soon as recording
    starts, before the first episode is captured. If the session errors out
    before saving anything and wasn't resuming an existing dataset, that dir
    is an empty leftover the failure produced, not a partial recording worth
    keeping — remove it instead of leaving it in the local cache and dataset
    picker. Best-effort: logs and swallows failures rather than masking the
    original recording error.

    `dir_preexisted` is whether the dir already existed before this attempt
    started. The dataset name only has second resolution, so a collision makes
    `LeRobotDataset.create()` fail with FileExistsError on a dir this attempt
    doesn't own — never delete it.
    """
    if resume or dir_preexisted or saved_episodes != 0 or not dataset_repo_id:
        return
    target = _resolve_dataset_dir(dataset_repo_id)
    if target is None or not target.exists():
        return
    try:
        shutil.rmtree(target)
        logger.info(f"Removed empty dataset directory {target} after a failed recording")
    except Exception as e:
        logger.warning(f"Could not remove empty dataset directory {target}: {e}")


def handle_delete_dataset(request: DatasetInfoRequest) -> dict[str, Any]:
    """Remove a recorded dataset's directory from local disk."""
    global last_recording_info

    repo_id = request.dataset_repo_id
    target = _resolve_dataset_dir(repo_id)
    if target is None:
        return {"success": False, "message": "Invalid dataset path"}

    if not target.exists():
        return {"success": False, "message": f"Dataset not found on disk: {repo_id}"}

    if request.delete_from_hub:
        from huggingface_hub import delete_repo
        from huggingface_hub.errors import RepositoryNotFoundError

        try:
            delete_repo(repo_id, repo_type="dataset")
        except RepositoryNotFoundError:
            pass
        except Exception as e:
            logger.error(f"Hub deletion of {repo_id} failed: {e}")
            return {"success": False, "message": f"Could not remove the dataset on the Hub: {e}"}

    try:
        shutil.rmtree(target)
    except Exception as e:
        logger.error(f"Failed to delete dataset {repo_id}: {e}")
        return {"success": False, "message": f"Failed to delete dataset: {e}"}

    if last_recording_info and last_recording_info.get("dataset_repo_id") == repo_id:
        last_recording_info = None

    logger.info(f"Deleted dataset directory {target}")
    return {"success": True, "message": f"Deleted {repo_id}"}


def _upload_login_required() -> dict[str, Any]:
    return {
        "success": False,
        "message": "You're not logged into the Hugging Face Hub. Run `hf auth login` in your terminal, then retry.",
        "docs_url": "https://huggingface.co/docs/huggingface_hub/en/quick-start#authentication",
    }


def handle_upload_dataset(request: UploadRequest) -> dict[str, Any]:
    """Handle dataset upload to HuggingFace Hub"""
    try:
        # Import LeRobotDataset to load and upload the dataset
        from lerobot.datasets import LeRobotDataset

        source_repo_id = request.dataset_repo_id
        hub_repo_id = source_repo_id
        source_root = None
        ensure_episode_index(source_repo_id)

        if source_repo_id.startswith(f"{LOCAL_DATASET_NAMESPACE}/"):
            source_root = resolve_dataset_dir(source_repo_id)
            account = hf_auth.cached_whoami()
            if not account or not account.get("name"):
                return _upload_login_required()
            hub_repo_id = f"{account['name']}/{source_repo_id.split('/', 1)[1]}"
            validate_repo_id(hub_repo_id)

        logger.info(f"Loading dataset {source_repo_id} for upload")
        dataset = LeRobotDataset(source_repo_id)
        if source_root is not None:
            if dataset.root.resolve() != source_root:
                raise UnreadableDatasetError(f"{source_repo_id} could not be loaded from its local directory")
            if request.private:
                # Hub ignores private=True when the repository already exists.
                api = hf_auth.shared_hf_api()
                api.create_repo(repo_id=hub_repo_id, repo_type="dataset", private=True, exist_ok=True)
                if api.dataset_info(hub_repo_id).private is not True:
                    return {
                        "success": False,
                        "message": (
                            f"Cannot upload privately to {hub_repo_id}: the destination must be private. "
                            "Set the repository to private on the Hub or use another dataset name."
                        ),
                    }
            # Keep the source ID while reading. The uploader uses repo_id for the destination.
            dataset.repo_id = hub_repo_id

        logger.info(f"Dataset loaded with {dataset.num_episodes} episodes")
        tags = with_lelab_tag(request.tags)
        logger.info(f"Uploading to HuggingFace Hub with tags: {tags}, private: {request.private}")

        # Upload dataset to HuggingFace Hub
        dataset.push_to_hub(tags=tags, private=request.private)

        logger.info(f"Dataset {hub_repo_id} uploaded successfully to HuggingFace Hub")

        return {
            "success": True,
            "message": f"Dataset {hub_repo_id} uploaded successfully to HuggingFace Hub",
            "hub_repo_id": hub_repo_id,
            "dataset_url": f"https://huggingface.co/datasets/{hub_repo_id}",
            "num_episodes": dataset.num_episodes,
        }

    except UnreadableDatasetError as e:
        logger.error(f"Cannot upload {request.dataset_repo_id}: {e}")
        return {"success": False, "message": str(e)}

    except Exception as e:
        logger.exception(f"Error uploading dataset {request.dataset_repo_id}: {e}")

        err_text = str(e).lower()
        looks_like_auth = any(
            m in err_text
            for m in ("401", "you must be authenticated", "authentication required", "huggingfacehub_token")
        )
        if looks_like_auth:
            return _upload_login_required()
        return {"success": False, "message": f"Failed to upload dataset: {str(e)}"}


def record_with_web_events(cfg: RecordConfig, web_events: dict) -> LeRobotDataset:
    """
    Implement recording with phase tracking - exactly mirrors original record() function behavior
    """
    import time

    from lerobot.common.control_utils import (
        sanity_check_dataset_name,
        sanity_check_dataset_robot_compatibility,
    )
    from lerobot.datasets import LeRobotDataset
    from lerobot.processor import make_default_processors
    from lerobot.robots import make_robot_from_config
    from lerobot.scripts.lerobot_record import record_loop
    from lerobot.teleoperators import make_teleoperator_from_config
    from lerobot.utils.feature_utils import hw_to_dataset_features
    from lerobot.utils.utils import log_say

    global current_phase, phase_start_time, current_episode, saved_episodes, current_robot

    robot = make_robot_from_config(cfg.robot)
    teleop = make_teleoperator_from_config(cfg.teleop) if cfg.teleop is not None else None

    teleop_action_processor, robot_action_processor, robot_observation_processor = make_default_processors()

    action_features = hw_to_dataset_features(robot.action_features, "action", cfg.dataset.video)
    obs_features = hw_to_dataset_features(robot.observation_features, "observation", cfg.dataset.video)
    dataset_features = {**action_features, **obs_features}

    if cfg.resume:
        num_cameras = len(robot.cameras) if hasattr(robot, "cameras") else 0
        dataset = LeRobotDataset.resume(
            cfg.dataset.repo_id,
            root=cfg.dataset.root,
            batch_encoding_size=cfg.dataset.video_encoding_batch_size,
            rgb_encoder=cfg.dataset.rgb_encoder,
            depth_encoder=cfg.dataset.depth_encoder,
            streaming_encoding=cfg.dataset.streaming_encoding,
            encoder_queue_maxsize=cfg.dataset.encoder_queue_maxsize,
            encoder_threads=cfg.dataset.encoder_threads,
            image_writer_processes=cfg.dataset.num_image_writer_processes if num_cameras > 0 else 0,
            image_writer_threads=cfg.dataset.num_image_writer_threads_per_camera * num_cameras
            if num_cameras > 0
            else 0,
        )
        sanity_check_dataset_robot_compatibility(dataset, robot, cfg.dataset.fps, dataset_features)
    else:
        sanity_check_dataset_name(cfg.dataset.repo_id, None)
        dataset = LeRobotDataset.create(
            cfg.dataset.repo_id,
            cfg.dataset.fps,
            root=cfg.dataset.root,
            robot_type=robot.name,
            features=dataset_features,
            use_videos=cfg.dataset.video,
            image_writer_processes=cfg.dataset.num_image_writer_processes,
            image_writer_threads=cfg.dataset.num_image_writer_threads_per_camera * len(robot.cameras),
            batch_encoding_size=cfg.dataset.video_encoding_batch_size,
            rgb_encoder=cfg.dataset.rgb_encoder,
            depth_encoder=cfg.dataset.depth_encoder,
            streaming_encoding=cfg.dataset.streaming_encoding,
            encoder_queue_maxsize=cfg.dataset.encoder_queue_maxsize,
            encoder_threads=cfg.dataset.encoder_threads,
        )

    # Bring the devices up in the same order as teleoperation: buses, then
    # calibration, then cameras and motor configuration.
    #
    # `robot.connect()` can't be used here. It prompts on stdin when the motors
    # disagree with the calibration file (EOFError under the server), and it
    # ends with configure(), which leaves torque enabled — writing the
    # calibration registers afterwards corrupts the bus a few seconds into the
    # recording loop.
    # Start with episode 1 - but track it properly
    current_episode = 1
    saved_episodes = 0  # Track how many episodes we've actually saved

    # Setup runs inside the same try as the recording loop: a failure partway
    # through it still leaves buses and cameras open, and the teardown below is
    # what frees them for the next attempt (see issue #50).
    try:
        try:
            logger.info("🔧 ROBOT CONNECTION: Attempting to connect robot...")
            robot.bus.connect()
            logger.info("✅ ROBOT CONNECTION: Robot bus connected successfully")
        except Exception as e:
            logger.error(f"❌ ROBOT CONNECTION: Failed to connect robot: {e}")
            raise

        if teleop is not None:
            try:
                logger.info("🔧 TELEOP CONNECTION: Attempting to connect teleoperator...")
                teleop.bus.connect()
                logger.info("✅ TELEOP CONNECTION: Teleoperator bus connected successfully")
            except Exception as e:
                logger.error(f"❌ TELEOP CONNECTION: Failed to connect teleoperator: {e}")
                raise

        # Feetech motors only store calibration registers with the torque off,
        # which also opens their EEPROM lock.
        logger.info("Writing calibration to motors...")
        robot.bus.disable_torque()
        robot.bus.write_calibration(robot.calibration)
        if teleop is not None:
            teleop.bus.disable_torque()
            teleop.bus.write_calibration(teleop.calibration)

        try:
            logger.info("🔧 CAMERA CONNECTION: Connecting cameras...")
            for cam in robot.cameras.values():
                cam.connect()
            logger.info("✅ CAMERA CONNECTION: Cameras connected successfully")
        except Exception as e:
            logger.error(f"❌ CAMERA CONNECTION: Failed to connect cameras: {e}")
            logger.error("💡 Make sure frontend camera streams are released before recording")
            raise

        logger.info("Configuring motors...")
        robot.configure()
        if teleop is not None:
            teleop.configure()
        logger.info("✅ Devices ready")

        # Expose the connected robot so /camera-feed can stream its cameras'
        # latest frames during the session (cleared in the finally below). Set
        # only after the cameras are connected so the feed never peeks a
        # half-open device.
        current_robot = robot

        # Every phase below calls `record_loop` with the same devices and
        # pipelines and only `dataset`/`control_time_s` varying — collect the
        # shared part once so each call site states just what differs.
        loop_kwargs = {
            "robot": robot,
            "events": web_events,
            "fps": cfg.dataset.fps,
            "teleop_action_processor": teleop_action_processor,
            "robot_action_processor": robot_action_processor,
            "robot_observation_processor": robot_observation_processor,
            "teleop": teleop,
            "single_task": cfg.dataset.single_task,
            "display_data": cfg.display_data,
        }

        # Settle before the very first episode. Every later episode is already
        # preceded by the reset phase at the bottom of this loop — the same
        # non-recording stretch, with the arm still following the leader — but
        # without this the first episode starts writing frames the moment the
        # devices come up, while the user is still moving into position.
        settled_in = False

        # Checked up front too: each phase clears exit_early as it starts, so a
        # Stop sent during device setup would otherwise sit out a full reset.
        while saved_episodes < cfg.dataset.num_episodes and not web_events["stop_recording"]:
            if not settled_in and cfg.dataset.reset_time_s > 0:
                settled_in = True
                current_phase = "resetting"
                phase_start_time = time.time()
                logger.info("Starting reset phase before the first episode")
                print("🔄 STATUS CHANGE: Starting reset phase before the first episode")

                log_say("Get ready", cfg.play_sounds)
                web_events["exit_early"] = False

                # NOTE: no dataset - nothing is recorded before episode 1.
                record_loop(**loop_kwargs, control_time_s=cfg.dataset.reset_time_s)

                if web_events["exit_early"]:
                    logger.info("🟡 RESET PHASE INTERRUPTED BY EXIT_EARLY - starting episode 1")
                    web_events["exit_early"] = False

                if web_events["stop_recording"]:
                    logger.info("🛑 STOP RECORDING requested before the first episode - ending session")
                    break

            # RECORDING PHASE - with dataset (matches original record.py exactly)
            current_phase = "recording"
            phase_start_time = time.time()
            logger.info(f"Starting recording phase for episode {current_episode}")
            logger.info(f"Events state at start of recording phase: {web_events}")
            print(
                f"🎬 STATUS CHANGE: Starting recording phase for episode {current_episode}/{cfg.dataset.num_episodes}"
            )

            log_say(f"Recording episode {current_episode}", cfg.play_sounds)

            # Add a tracking flag that won't be reset by record_loop
            web_events["_exit_early_triggered"] = False
            logger.info(f"Recording phase - calling record_loop with events: {web_events}")

            record_loop(**loop_kwargs, dataset=dataset, control_time_s=cfg.dataset.episode_time_s)

            logger.info(f"Recording phase completed - events state: {web_events}")

            # Check if exit_early was triggered (use our tracking flag)
            recording_interrupted_by_exit_early = web_events.get("_exit_early_triggered", False)
            if recording_interrupted_by_exit_early:
                logger.info("🟡 RECORDING PHASE INTERRUPTED BY EXIT_EARLY - proceeding to save episode")
                print(
                    f"🟡 STATUS CHANGE: Recording phase interrupted by user - episode {current_episode} data collected"
                )
                # Reset our tracking flag
                web_events["_exit_early_triggered"] = False
            else:
                # Recording completed due to timeout - trigger re-record behavior
                logger.info("⏰ RECORDING PHASE COMPLETED DUE TO TIMEOUT - triggering re-record")
                print(
                    f"⏰ STATUS CHANGE: Recording timeout reached for episode {current_episode} - re-recording"
                )
                web_events["rerecord_episode"] = True

            # Handle rerecord logic first (before saving)
            if web_events["rerecord_episode"]:
                log_say("Re-record episode", cfg.play_sounds)
                print(
                    f"🔄 STATUS CHANGE: Re-recording episode {current_episode} (episode number stays the same)"
                )
                web_events["rerecord_episode"] = False
                web_events["exit_early"] = False
                dataset.clear_episode_buffer()

                # Stop mid-episode lands here too: drop the take, but there is
                # no next episode to reset for.
                if web_events["stop_recording"]:
                    break

                # Go through reset phase before re-recording (don't increment episode counters)
                # RESET PHASE - without dataset (matches original record.py exactly)
                current_phase = "resetting"
                phase_start_time = time.time()
                logger.info(f"Starting reset phase for re-record of episode {current_episode}")
                logger.info(f"Events state at start of reset phase: {web_events}")
                print(f"🔄 STATUS CHANGE: Starting reset phase for episode {current_episode}")

                log_say("Reset the environment", cfg.play_sounds)

                # Reset exit_early flag at the start of each phase
                web_events["exit_early"] = False
                logger.info(f"Reset phase - calling record_loop with events: {web_events}")

                # NOTE: no dataset - matches LeRobot CLI exactly, nothing is recorded.
                record_loop(**loop_kwargs, control_time_s=cfg.dataset.reset_time_s)

                logger.info(f"Reset phase completed - events state: {web_events}")

                # Check if reset was interrupted by exit_early
                if web_events["exit_early"]:
                    logger.info("🟡 RESET PHASE INTERRUPTED BY EXIT_EARLY during re-record")
                    print("🟡 STATUS CHANGE: Reset phase interrupted by user during re-record")
                    web_events["exit_early"] = False

                # Check if stop recording was requested during re-record reset phase
                if web_events["stop_recording"]:
                    logger.info("🛑 STOP RECORDING requested during re-record reset phase - ending session")
                    print(
                        "🛑 STATUS CHANGE: Stop recording requested during re-record reset - ending session"
                    )
                    break

                # Don't increment current_episode or saved_episodes - we're re-recording the same episode
                continue

            # Save episode immediately after recording phase (matches expected flow)
            logger.info(f"💾 Saving episode {current_episode}...")
            print(f"💾 STATUS CHANGE: Saving episode {current_episode}")
            dataset.save_episode()
            logger.info(f"✅ Episode {current_episode} saved successfully")
            print(f"✅ STATUS CHANGE: Episode {current_episode} saved successfully")

            # Increment episode counters after successful save
            saved_episodes += 1
            current_episode += 1

            # Check if we should stop recording
            if web_events["stop_recording"]:
                print("🛑 STATUS CHANGE: Recording manually stopped by user")
                break

            # Check if we've completed all episodes
            if saved_episodes >= cfg.dataset.num_episodes:
                break

            # Execute reset phase to prepare for next episode
            # Skip reset for the last episode that was just saved
            if saved_episodes < cfg.dataset.num_episodes:
                # RESET PHASE - without dataset (matches original record.py exactly)
                current_phase = "resetting"
                phase_start_time = time.time()
                logger.info(f"Starting reset phase for next episode {current_episode}")
                logger.info(f"Events state at start of reset phase: {web_events}")
                print(f"🔄 STATUS CHANGE: Starting reset phase for episode {current_episode}")

                log_say("Reset the environment", cfg.play_sounds)

                # Reset exit_early flag at the start of each phase
                web_events["exit_early"] = False
                logger.info(f"Reset phase - calling record_loop with events: {web_events}")

                # NOTE: no dataset - matches LeRobot CLI exactly, nothing is recorded.
                record_loop(**loop_kwargs, control_time_s=cfg.dataset.reset_time_s)

                logger.info(f"Reset phase completed - events state: {web_events}")

                # Check if reset was interrupted by exit_early
                if web_events["exit_early"]:
                    logger.info("🟡 RESET PHASE INTERRUPTED BY EXIT_EARLY - proceeding to next episode")
                    print("🟡 STATUS CHANGE: Reset phase interrupted by user - proceeding to next episode")
                    web_events["exit_early"] = False

                # Check if stop recording was requested during reset phase
                if web_events["stop_recording"]:
                    logger.info("🛑 STOP RECORDING requested during reset phase - ending session")
                    print("🛑 STATUS CHANGE: Stop recording requested during reset - ending session")
                    break

        # Recording completed
        current_phase = "completed"
        phase_start_time = None
        print("🏁 STATUS CHANGE: Recording session completed - all episodes finished")
        log_say("Stop recording", cfg.play_sounds, blocking=True)

    finally:
        # Stop the camera-feed endpoint from reading before tearing the cameras
        # down, so it can't peek a half-disconnected device.
        current_robot = None
        try:
            # Writes the parquet footers for meta/episodes/. Without it the
            # dataset is invalid on disk, so reopening it (upload,
            # /dataset-info) misses meta/episodes and falls back to downloading
            # from the Hub — which 404s for a dataset that was never pushed.
            dataset.finalize()
        finally:
            # safe_disconnect_device force-releases the serial port / cameras if
            # a normal disconnect fails, so a flaky teardown can't leave the
            # device busy and block the next recording session (see issue #50).
            # Nested so a failed finalize can't strand the hardware.
            safe_disconnect_device(robot, logger, context="recording cleanup")
            if teleop:
                safe_disconnect_device(teleop, logger, context="recording cleanup")

    if cfg.dataset.push_to_hub:
        if dataset.num_episodes > 0:
            dataset.push_to_hub(tags=cfg.dataset.tags, private=cfg.dataset.private)
        else:
            logger.warning("No episodes saved — skipping push to hub")

    log_say("Exiting", cfg.play_sounds)
    return dataset
