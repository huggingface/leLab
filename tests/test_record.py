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
"""Tests for lelab.record — request schemas and handler entry points."""

from __future__ import annotations

import shutil
from unittest.mock import MagicMock

import pytest


def test_recording_request_rejects_missing_required_fields() -> None:
    from pydantic import ValidationError

    from lelab.record import RecordingRequest

    with pytest.raises(ValidationError):
        RecordingRequest()


def test_normalize_dataset_repo_id_adds_local_namespace_for_bare_name() -> None:
    from lelab.record import _normalize_dataset_repo_id

    assert _normalize_dataset_repo_id("test recording") == "local/test_recording"


def test_normalize_dataset_repo_id_preserves_hub_namespace() -> None:
    from lelab.record import _normalize_dataset_repo_id

    assert _normalize_dataset_repo_id("samuel-hills/test recording") == "samuel-hills/test_recording"


def test_recording_status_handler_exposes_state_fields() -> None:
    from lelab.record import handle_recording_status

    result = handle_recording_status()
    assert isinstance(result, dict)
    # Pinning the exact keys so a rename in handle_recording_status surfaces here.
    assert "recording_active" in result
    assert "current_phase" in result
    assert "session_ended" in result
    assert "available_controls" in result


def test_handle_stop_recording_when_idle_returns_dict(tmp_lerobot_home) -> None:
    from lelab.record import handle_stop_recording

    result = handle_stop_recording()
    assert isinstance(result, dict)


def test_stop_recording_and_wait_when_idle_returns() -> None:
    from lelab.record import stop_recording_and_wait

    stop_recording_and_wait()


def test_stop_recording_and_wait_lets_the_session_finalize(monkeypatch: pytest.MonkeyPatch) -> None:
    """Server shutdown must end the session through its teardown, not kill it."""
    import threading
    import time
    from types import SimpleNamespace

    from lelab import record

    events = {"stop_recording": False, "exit_early": False}
    finalized = threading.Event()

    def session() -> None:
        while not events["stop_recording"]:
            time.sleep(0.01)
        finalized.set()

    thread = threading.Thread(target=session, daemon=True)
    monkeypatch.setattr(record, "recording_active", True)
    monkeypatch.setattr(record, "recording_events", events)
    monkeypatch.setattr(record, "recording_thread", thread)
    monkeypatch.setattr(record, "recording_config", SimpleNamespace(dataset_repo_id="local/x"))
    monkeypatch.setattr(record, "current_phase", "recording")
    monkeypatch.setattr(record, "phase_start_time", None)
    thread.start()

    record.stop_recording_and_wait()

    assert finalized.is_set()


def test_resolve_dataset_dir_rejects_traversal(tmp_lerobot_home) -> None:
    from lelab.record import _resolve_dataset_dir

    assert _resolve_dataset_dir("../../etc") is None
    assert _resolve_dataset_dir(".") is None


def test_resolve_dataset_dir_accepts_nested_repo_id(tmp_lerobot_home) -> None:
    from lelab.record import _resolve_dataset_dir

    target = _resolve_dataset_dir("alice/pusht")
    assert target == tmp_lerobot_home / "alice" / "pusht"


def test_handle_delete_dataset_rejects_traversal(tmp_lerobot_home) -> None:
    from lelab.record import DatasetInfoRequest, handle_delete_dataset

    result = handle_delete_dataset(DatasetInfoRequest(dataset_repo_id="../../etc"))
    assert result["success"] is False


def test_handle_delete_dataset_reports_missing(tmp_lerobot_home) -> None:
    from lelab.record import DatasetInfoRequest, handle_delete_dataset

    result = handle_delete_dataset(DatasetInfoRequest(dataset_repo_id="nope/nope"))
    assert result["success"] is False


def test_handle_delete_dataset_removes_directory(tmp_lerobot_home) -> None:
    from lelab.record import DatasetInfoRequest, handle_delete_dataset

    dataset_dir = tmp_lerobot_home / "alice" / "pusht"
    (dataset_dir / "meta").mkdir(parents=True)
    (dataset_dir / "meta" / "info.json").write_text("{}")

    result = handle_delete_dataset(DatasetInfoRequest(dataset_repo_id="alice/pusht"))
    assert result["success"] is True
    assert not dataset_dir.exists()


def test_cleanup_failed_recording_removes_empty_new_dataset(tmp_lerobot_home) -> None:
    from lelab.record import _cleanup_failed_recording

    dataset_dir = tmp_lerobot_home / "alice" / "pusht"
    (dataset_dir / "meta").mkdir(parents=True)
    (dataset_dir / "meta" / "info.json").write_text("{}")

    _cleanup_failed_recording("alice/pusht", resume=False, saved_episodes=0, dir_preexisted=False)
    assert not dataset_dir.exists()


def test_cleanup_failed_recording_keeps_dataset_with_saved_episodes(tmp_lerobot_home) -> None:
    from lelab.record import _cleanup_failed_recording

    dataset_dir = tmp_lerobot_home / "alice" / "pusht"
    (dataset_dir / "meta").mkdir(parents=True)
    (dataset_dir / "meta" / "info.json").write_text("{}")

    _cleanup_failed_recording("alice/pusht", resume=False, saved_episodes=2, dir_preexisted=False)
    assert dataset_dir.exists()


def test_cleanup_failed_recording_keeps_resumed_dataset(tmp_lerobot_home) -> None:
    from lelab.record import _cleanup_failed_recording

    dataset_dir = tmp_lerobot_home / "alice" / "pusht"
    (dataset_dir / "meta").mkdir(parents=True)
    (dataset_dir / "meta" / "info.json").write_text("{}")

    _cleanup_failed_recording("alice/pusht", resume=True, saved_episodes=0, dir_preexisted=False)
    assert dataset_dir.exists()


def test_cleanup_failed_recording_keeps_preexisting_dir(tmp_lerobot_home) -> None:
    from lelab.record import _cleanup_failed_recording

    # Second-resolution name collision: create() raised FileExistsError on a dir
    # this attempt doesn't own, so its contents must survive.
    dataset_dir = tmp_lerobot_home / "alice" / "pusht"
    (dataset_dir / "meta").mkdir(parents=True)
    (dataset_dir / "meta" / "info.json").write_text("{}")

    _cleanup_failed_recording("alice/pusht", resume=False, saved_episodes=0, dir_preexisted=True)
    assert (dataset_dir / "meta" / "info.json").exists()


def test_resolve_dataset_dir_follows_hf_home_when_lerobot_home_unset(
    monkeypatch: pytest.MonkeyPatch, tmp_path
) -> None:
    from lelab.record import _resolve_dataset_dir

    monkeypatch.delenv("HF_LEROBOT_HOME", raising=False)
    monkeypatch.setenv("HF_HOME", str(tmp_path))

    assert _resolve_dataset_dir("alice/pusht") == (tmp_path / "lerobot" / "alice" / "pusht").resolve()


def test_cleanup_failed_recording_uses_hf_home_cache(monkeypatch: pytest.MonkeyPatch, tmp_path) -> None:
    from lelab.record import _cleanup_failed_recording

    monkeypatch.delenv("HF_LEROBOT_HOME", raising=False)
    monkeypatch.setenv("HF_HOME", str(tmp_path))
    dataset_dir = tmp_path / "lerobot" / "alice" / "pusht"
    (dataset_dir / "meta").mkdir(parents=True)

    _cleanup_failed_recording("alice/pusht", resume=False, saved_episodes=0, dir_preexisted=False)
    assert not dataset_dir.exists()


def test_dataset_dir_preexisted_defaults_true_when_probe_fails(
    monkeypatch: pytest.MonkeyPatch, tmp_lerobot_home
) -> None:
    from lelab import record

    def boom(repo_id):
        raise OSError("Too many levels of symbolic links")

    monkeypatch.setattr(record, "_resolve_dataset_dir", boom)
    assert record._dataset_dir_preexisted("alice/pusht") is True


def test_worker_releases_active_state_when_path_probe_fails(
    monkeypatch: pytest.MonkeyPatch, tmp_lerobot_home
) -> None:
    from unittest.mock import MagicMock

    from lelab import record

    def boom(repo_id):
        raise OSError("Too many levels of symbolic links")

    def fail_recording(cfg, events):
        raise RuntimeError("recording failed")

    monkeypatch.setattr(record, "_resolve_dataset_dir", boom)
    monkeypatch.setattr(record, "create_record_config", lambda request: MagicMock())
    monkeypatch.setattr(record, "record_with_web_events", fail_recording)

    request = record.RecordingRequest(
        leader_port="/dev/null",
        follower_port="/dev/null",
        leader_config="l",
        follower_config="f",
        dataset_repo_id="alice/pusht",
        single_task="t",
    )
    result = record.handle_start_recording(request)
    assert result["success"] is True
    record.recording_thread.join(timeout=10)

    assert not record.recording_thread.is_alive()
    assert record.recording_active is False
    # The next start isn't rejected as "already active".
    assert record.handle_start_recording(request)["success"] is True
    record.recording_thread.join(timeout=10)
    assert record.recording_active is False


def test_cleanup_failed_recording_tolerates_missing_dir(tmp_lerobot_home) -> None:
    from lelab.record import _cleanup_failed_recording

    # No dataset dir was ever created (e.g. failure before LeRobotDataset.create()) — no-op, no crash.
    _cleanup_failed_recording("alice/never-created", resume=False, saved_episodes=0, dir_preexisted=False)


def test_create_record_config_pins_dshow_on_windows(monkeypatch: pytest.MonkeyPatch) -> None:
    """On Windows, recording must use the DSHOW backend so a camera_index opens
    the same device /available-cameras enumerated (via pygrabber, DSHOW order).
    """
    import lelab.record as record
    from lerobot.cameras.configs import Cv2Backends

    monkeypatch.setattr("platform.system", lambda: "Windows")
    monkeypatch.setattr(record, "setup_calibration_files", lambda leader, follower: ("leader", "follower"))

    request = record.RecordingRequest(
        leader_port="COM_LEADER",
        follower_port="COM_FOLLOWER",
        leader_config="leader",
        follower_config="follower",
        dataset_repo_id="user/dataset",
        single_task="pick up the cube",
        cameras={"wrist": {"type": "opencv", "camera_index": 0, "width": 640, "height": 480, "fps": 30}},
    )

    config = record.create_record_config(request)
    assert config.robot.cameras["wrist"].backend == Cv2Backends.DSHOW


def _request(**overrides):
    import lelab.record as record

    fields = {
        "leader_port": "/dev/leader",
        "follower_port": "/dev/follower",
        "leader_config": "leader",
        "follower_config": "follower",
        "dataset_repo_id": "user/dataset",
        "single_task": "pick up the cube",
    }
    return record.RecordingRequest(**{**fields, **overrides})


def test_create_record_config_keeps_lerobot_default_codec(monkeypatch: pytest.MonkeyPatch) -> None:
    import lelab.record as record
    from lerobot.configs.video import rgb_encoder_defaults

    monkeypatch.setattr(record, "setup_calibration_files", lambda leader, follower: ("leader", "follower"))

    config = record.create_record_config(_request())

    assert config.dataset.rgb_encoder.vcodec == rgb_encoder_defaults().vcodec


def test_create_record_config_sets_the_video_codec(monkeypatch: pytest.MonkeyPatch) -> None:
    """A CPU that cannot encode AV1 at the camera rate records h264 instead."""
    import lelab.record as record

    monkeypatch.setattr(record, "setup_calibration_files", lambda leader, follower: ("leader", "follower"))

    config = record.create_record_config(_request(video_codec="h264"))

    assert config.dataset.rgb_encoder.vcodec == "h264"
    assert config.dataset.streaming_encoding is True


def test_start_recording_reports_an_unknown_codec(monkeypatch: pytest.MonkeyPatch, tmp_lerobot_home) -> None:
    import lelab.record as record

    monkeypatch.setattr(record, "setup_calibration_files", lambda leader, follower: ("leader", "follower"))

    result = record.handle_start_recording(_request(video_codec="mpeg1video"))

    assert result["success"] is False
    assert "mpeg1video" in result["message"]
    assert record.recording_active is False


def test_encoder_drop_counter_reads_lerobot_warnings() -> None:
    """The counts come from the two messages LeRobot's VideoEncodingManager logs."""
    import logging

    from lelab.record import EncoderDropCounter

    lerobot_log = logging.getLogger(EncoderDropCounter.LOGGER_NAME)
    with EncoderDropCounter() as drops:
        assert drops.totals() == {}
        lerobot_log.warning(
            "Encoder queue full for observation.images.wrist, dropped 1 frame(s). "
            "Consider using vcodec='auto' for hardware encoding or increasing encoder_queue_maxsize."
        )
        lerobot_log.warning(
            "Encoder queue full for observation.images.wrist, dropped 10 frame(s). Consider ..."
        )
        assert drops.totals() == {"observation.images.wrist": 10}
        lerobot_log.warning("Episode finished with 12 dropped frame(s) for observation.images.wrist.")
        lerobot_log.warning("Episode finished with 3 dropped frame(s) for observation.images.top.")
        assert drops.totals() == {"observation.images.top": 3, "observation.images.wrist": 12}
        lerobot_log.warning(
            "Encoder queue full for observation.images.wrist, dropped 1 frame(s). Consider ..."
        )
        assert drops.totals() == {"observation.images.top": 3, "observation.images.wrist": 13}
        lerobot_log.warning("Video file already exists: x.mp4. Skipping encoding.")
        assert drops.totals() == {"observation.images.top": 3, "observation.images.wrist": 13}
    assert drops not in lerobot_log.handlers


def test_recording_status_carries_the_dropped_frames(monkeypatch: pytest.MonkeyPatch) -> None:
    import logging

    import lelab.record as record

    drops = record.EncoderDropCounter()
    with drops:
        logging.getLogger(drops.LOGGER_NAME).warning(
            "Encoder queue full for observation.images.wrist, dropped 4 frame(s). Consider ..."
        )
    monkeypatch.setattr(record, "_drop_counter", drops)
    monkeypatch.setattr(record, "recording_active", True)
    monkeypatch.setattr(record, "recording_config", _request())

    assert record.handle_recording_status()["dropped_frames"] == {"observation.images.wrist": 4}


def test_build_camera_configs_uses_default_backend_when_unset() -> None:
    from lelab.record import _build_camera_configs
    from lerobot.cameras.configs import Cv2Backends

    cameras = {"cam": {"type": "opencv", "camera_index": 0, "width": 640, "height": 480, "fps": 30}}
    configs = _build_camera_configs(cameras, Cv2Backends.AVFOUNDATION)

    assert configs["cam"].backend == Cv2Backends.AVFOUNDATION
    assert configs["cam"].fourcc is None
    assert configs["cam"].index_or_path == 0


def test_build_camera_configs_passes_fourcc_through() -> None:
    from lelab.record import _build_camera_configs
    from lerobot.cameras.configs import Cv2Backends

    cameras = {"cam": {"type": "opencv", "camera_index": 0, "fourcc": "MJPG"}}
    configs = _build_camera_configs(cameras, Cv2Backends.ANY)

    assert configs["cam"].fourcc == "MJPG"


def test_build_camera_configs_explicit_backend_overrides_default() -> None:
    from lelab.record import _build_camera_configs
    from lerobot.cameras.configs import Cv2Backends

    cameras = {"cam": {"type": "opencv", "camera_index": 0, "backend": "V4L2"}}
    configs = _build_camera_configs(cameras, Cv2Backends.AVFOUNDATION)

    assert configs["cam"].backend == Cv2Backends.V4L2


def test_build_camera_configs_invalid_backend_raises() -> None:
    from lelab.record import _build_camera_configs
    from lerobot.cameras.configs import Cv2Backends

    cameras = {"cam": {"type": "opencv", "camera_index": 0, "backend": "NOPE"}}
    with pytest.raises(KeyError):
        _build_camera_configs(cameras, Cv2Backends.ANY)


def test_build_camera_configs_skips_non_opencv_type() -> None:
    from lelab.record import _build_camera_configs
    from lerobot.cameras.configs import Cv2Backends

    cameras = {"cam": {"type": "realsense", "camera_index": 0}}
    configs = _build_camera_configs(cameras, Cv2Backends.ANY)

    assert configs == {}


EPISODES = 2


def _record(repo_id: str):
    """Write a small finished LeRobot dataset and return its root."""
    import numpy as np

    from lerobot.datasets import LeRobotDataset

    features = {
        "action": {"dtype": "float32", "shape": (2,), "names": ["a", "b"]},
        "observation.state": {"dtype": "float32", "shape": (2,), "names": ["a", "b"]},
    }
    dataset = LeRobotDataset.create(repo_id, fps=10, features=features, use_videos=False)
    for _ in range(EPISODES):
        for frame in range(5):
            values = np.full(2, frame, dtype=np.float32)
            dataset.add_frame({"action": values, "observation.state": values, "task": "pick"})
        dataset.save_episode()
    dataset.finalize()
    return dataset.root


@pytest.mark.parametrize(
    ("source_id", "hub_id", "private"),
    [
        ("local/sushi2", "alice/sushi2", False),
        ("local/sushi2", "alice/sushi2", True),
        ("acme/sushi2", "acme/sushi2", True),
    ],
)
def test_upload_dataset_keeps_local_files_and_uses_hub_destination(
    client, tmp_lerobot_home, monkeypatch: pytest.MonkeyPatch, source_id: str, hub_id: str, private: bool
) -> None:
    from lelab.utils import hf_auth
    from lerobot.datasets import lerobot_dataset

    source_root = _record(source_id)
    identity = MagicMock(return_value={"name": "alice"})
    hub = MagicMock()
    hub.dataset_info.return_value.private = private
    card = MagicMock()
    monkeypatch.setattr(hf_auth, "cached_whoami", identity)
    monkeypatch.setattr(hf_auth, "shared_hf_api", lambda: hub)
    monkeypatch.setattr(lerobot_dataset, "HfApi", lambda: hub)
    monkeypatch.setattr(lerobot_dataset, "create_lerobot_dataset_card", card)

    response = client.post(
        "/upload-dataset", json={"dataset_repo_id": source_id, "tags": ["sushi"], "private": private}
    )

    assert response.status_code == 200
    result = response.json()
    assert result["success"] is True
    hub.create_repo.assert_called_with(repo_id=hub_id, private=private, repo_type="dataset", exist_ok=True)
    if source_id != hub_id and private:
        hub.dataset_info.assert_called_once_with(hub_id)
    else:
        hub.dataset_info.assert_not_called()
    hub.upload_folder.assert_called_once()
    assert hub.upload_folder.call_args.kwargs["folder_path"] == source_root
    assert hub.upload_folder.call_args.kwargs["repo_id"] == hub_id
    assert "sushi" in card.call_args.kwargs["tags"]
    assert result["hub_repo_id"] == hub_id
    assert result["dataset_url"] == f"https://huggingface.co/datasets/{hub_id}"
    assert result["num_episodes"] == EPISODES
    assert source_root.is_dir()
    if source_id != hub_id:
        identity.assert_called_once_with()
        assert not (tmp_lerobot_home / hub_id).exists()
    else:
        identity.assert_not_called()


@pytest.mark.parametrize("visibility", [False, None])
def test_private_local_upload_requires_private_hub_destination(
    client, tmp_lerobot_home, monkeypatch: pytest.MonkeyPatch, visibility: bool | None
) -> None:
    from lelab.utils import hf_auth
    from lerobot.datasets import lerobot_dataset

    _record("local/sushi2")
    hub = MagicMock()
    hub.dataset_info.return_value.private = visibility
    monkeypatch.setattr(hf_auth, "cached_whoami", lambda: {"name": "alice"})
    monkeypatch.setattr(hf_auth, "shared_hf_api", lambda: hub)
    monkeypatch.setattr(lerobot_dataset, "HfApi", lambda: hub)
    monkeypatch.setattr(lerobot_dataset, "create_lerobot_dataset_card", MagicMock())

    result = client.post("/upload-dataset", json={"dataset_repo_id": "local/sushi2", "private": True}).json()

    assert result["success"] is False
    assert "Cannot upload privately to alice/sushi2" in result["message"]
    hub.dataset_info.assert_called_once_with("alice/sushi2")
    hub.upload_folder.assert_not_called()


def test_upload_local_dataset_requires_hub_identity(
    client, tmp_lerobot_home, monkeypatch: pytest.MonkeyPatch
) -> None:
    from lelab.utils import hf_auth
    from lerobot.datasets import lerobot_dataset

    _record("local/sushi2")
    api = MagicMock()
    monkeypatch.setattr(hf_auth, "cached_whoami", lambda: None)
    monkeypatch.setattr(lerobot_dataset, "HfApi", api)

    result = client.post("/upload-dataset", json={"dataset_repo_id": "local/sushi2"}).json()

    assert result["success"] is False
    assert "not logged into the Hugging Face Hub" in result["message"]
    api.assert_not_called()


def test_upload_missing_local_dataset_does_not_load_from_the_hub(
    client, tmp_lerobot_home, monkeypatch: pytest.MonkeyPatch
) -> None:
    from lelab.utils import hf_auth
    from lerobot.datasets import LeRobotDataset

    load_dataset = MagicMock(side_effect=AssertionError("missing local dataset must not be loaded"))
    monkeypatch.setattr(hf_auth, "cached_whoami", lambda: {"name": "alice"})
    monkeypatch.setattr(LeRobotDataset, "__init__", load_dataset)

    result = client.post("/upload-dataset", json={"dataset_repo_id": "local/missing"}).json()

    assert result["success"] is False
    assert "Dataset not found locally" in result["message"]
    load_dataset.assert_not_called()


def test_upload_rejects_a_dataset_loaded_outside_its_local_directory(
    client, tmp_lerobot_home, monkeypatch: pytest.MonkeyPatch
) -> None:
    from lelab.utils import hf_auth
    from lerobot import datasets

    source_id = "local/sushi2"
    _record(source_id)
    hub_copy = MagicMock(root=tmp_lerobot_home / "other-cache" / "sushi2", num_episodes=EPISODES)
    load_dataset = MagicMock(return_value=hub_copy)
    monkeypatch.setattr(hf_auth, "cached_whoami", lambda: {"name": "alice"})
    monkeypatch.setattr(datasets, "LeRobotDataset", load_dataset)

    result = client.post("/upload-dataset", json={"dataset_repo_id": source_id}).json()

    assert result["success"] is False
    assert "could not be loaded from its local directory" in result["message"]
    load_dataset.assert_called_once_with(source_id)
    hub_copy.push_to_hub.assert_not_called()


def _resume_request(repo_id: str):
    from lelab.record import RecordingRequest

    return RecordingRequest(
        leader_port="/dev/leader",
        follower_port="/dev/follower",
        leader_config="leader",
        follower_config="follower",
        dataset_repo_id=repo_id,
        single_task="pick",
        resume=True,
    )


def test_resume_reopens_the_dataset_in_the_local_cache(
    tmp_lerobot_home, monkeypatch: pytest.MonkeyPatch
) -> None:
    import lelab.record as record
    from lerobot.datasets import LeRobotDataset

    _record("local/ds")
    monkeypatch.setattr(record, "setup_calibration_files", lambda leader, follower: ("leader", "follower"))

    config = record.create_record_config(_resume_request("local/ds"))
    dataset = LeRobotDataset.resume(config.dataset.repo_id, root=config.dataset.root)
    assert dataset.meta.total_episodes == EPISODES


def test_resume_refuses_an_unreadable_dataset_before_the_robot(
    tmp_lerobot_home, monkeypatch: pytest.MonkeyPatch
) -> None:
    import lelab.record as record

    root = _record("local/ds")
    shutil.rmtree(root / "meta" / "episodes")
    for path in (root / "data").rglob("*.parquet"):
        path.write_bytes(b"PAR1 truncated")
    monkeypatch.setattr(
        record, "create_record_config", lambda request: pytest.fail("reached the robot setup")
    )

    result = record.handle_start_recording(_resume_request("local/ds"))
    assert result["success"] is False
    assert "record it again" in result["message"]
    assert record.recording_active is False


def test_handle_delete_dataset_calls_delete_repo_when_requested(
    tmp_lerobot_home, monkeypatch: pytest.MonkeyPatch
) -> None:
    from lelab.record import DatasetInfoRequest, handle_delete_dataset

    monkeypatch.setattr("lerobot.utils.constants.HF_LEROBOT_HOME", tmp_lerobot_home)
    dataset_dir = tmp_lerobot_home / "user" / "dataset"
    dataset_dir.mkdir(parents=True)

    spy = MagicMock()
    monkeypatch.setattr("huggingface_hub.delete_repo", spy)

    result = handle_delete_dataset(DatasetInfoRequest(dataset_repo_id="user/dataset", delete_from_hub=True))

    assert result["success"] is True
    spy.assert_called_once_with("user/dataset", repo_type="dataset")
    assert not dataset_dir.exists()


def test_handle_delete_dataset_skips_hub_call_by_default(
    tmp_lerobot_home, monkeypatch: pytest.MonkeyPatch
) -> None:
    from lelab.record import DatasetInfoRequest, handle_delete_dataset

    monkeypatch.setattr("lerobot.utils.constants.HF_LEROBOT_HOME", tmp_lerobot_home)
    dataset_dir = tmp_lerobot_home / "user" / "dataset"
    dataset_dir.mkdir(parents=True)

    spy = MagicMock()
    monkeypatch.setattr("huggingface_hub.delete_repo", spy)

    result = handle_delete_dataset(DatasetInfoRequest(dataset_repo_id="user/dataset"))

    assert result["success"] is True
    spy.assert_not_called()
    assert not dataset_dir.exists()


def test_handle_delete_dataset_hub_failure_keeps_local_copy(
    tmp_lerobot_home, monkeypatch: pytest.MonkeyPatch
) -> None:
    from lelab.record import DatasetInfoRequest, handle_delete_dataset

    monkeypatch.setattr("lerobot.utils.constants.HF_LEROBOT_HOME", tmp_lerobot_home)
    dataset_dir = tmp_lerobot_home / "user" / "dataset"
    dataset_dir.mkdir(parents=True)

    def raise_error(*args, **kwargs):
        raise RuntimeError("network error")

    monkeypatch.setattr("huggingface_hub.delete_repo", raise_error)

    result = handle_delete_dataset(DatasetInfoRequest(dataset_repo_id="user/dataset", delete_from_hub=True))

    assert result["success"] is False
    assert dataset_dir.exists()
