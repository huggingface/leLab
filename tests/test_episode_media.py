# Copyright 2026 Vibe Embodied AI Inc. and The HuggingFace Inc. team. All rights reserved.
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
"""Tests for lelab.episode_media — on-disk layout reads and frame decoding.

Builds a real (tiny) LeRobot v3.0 dataset on disk — a genuine mp4 encoded with
PyAV plus the parquet metadata — rather than mocking the readers. The whole
point of this module is that it agrees with the on-disk format, which a mock
cannot check.
"""

from __future__ import annotations

from pathlib import Path

import pytest


def _write_dataset(
    root: Path,
    repo_id: str,
    *,
    episodes: list[tuple[int, int]],  # (episode_index, length)
    cameras: tuple[str, ...] = ("top", "wrist"),
    fps: int = 10,
    dof: int = 3,
    packed: bool = True,
    prefix: str = "observation.images.",
) -> Path:
    """Write a minimal but real v3.0 dataset. Returns its directory.

    ``packed=True`` puts every episode in one mp4 with from/to windows (the
    modern layout); ``packed=False`` omits the windows so the fallback path is
    exercised. Each camera's feature key is ``prefix`` + its name.
    """
    import av
    import numpy as np
    import pyarrow as pa
    import pyarrow.parquet as pq

    d = root / repo_id
    (d / "meta" / "episodes" / "chunk-000").mkdir(parents=True)
    (d / "data" / "chunk-000").mkdir(parents=True)

    features = {f"{prefix}{c}": {"dtype": "video", "shape": [24, 32, 3]} for c in cameras}
    features["action"] = {"dtype": "float32", "shape": [dof]}
    (d / "meta" / "info.json").write_text(
        __import__("json").dumps(
            {
                "codebase_version": "v3.0",
                "fps": fps,
                "robot_type": "test_follower",
                "total_episodes": len(episodes),
                "total_frames": sum(n for _, n in episodes),
                "features": features,
            }
        )
    )

    total = sum(n for _, n in episodes)
    for cam in cameras:
        vdir = d / "videos" / f"{prefix}{cam}" / "chunk-000"
        vdir.mkdir(parents=True)
        with av.open(str(vdir / "file-000.mp4"), "w") as c:
            s = c.add_stream("libx264", rate=fps)
            s.width, s.height, s.pix_fmt = 32, 24, "yuv420p"
            for i in range(total):
                # A per-frame ramp so a decoded frame is identifiable.
                img = np.full((24, 32, 3), (i * 3) % 256, dtype=np.uint8)
                c.mux(s.encode(av.VideoFrame.from_ndarray(img, format="rgb24")))
            c.mux(s.encode(None))

    # Episode metadata: windows laid end to end, matching how episodes are packed.
    meta: dict[str, list] = {"episode_index": [], "length": [], "tasks": []}
    for cam in cameras:
        meta[f"videos/{prefix}{cam}/chunk_index"] = []
        meta[f"videos/{prefix}{cam}/file_index"] = []
        if packed:
            meta[f"videos/{prefix}{cam}/from_timestamp"] = []
            meta[f"videos/{prefix}{cam}/to_timestamp"] = []
    meta["data/chunk_index"] = []
    meta["data/file_index"] = []

    cursor = 0.0
    for ep, n in episodes:
        meta["episode_index"].append(ep)
        meta["length"].append(n)
        meta["tasks"].append(["do the thing"])
        meta["data/chunk_index"].append(0)
        meta["data/file_index"].append(0)
        for cam in cameras:
            meta[f"videos/{prefix}{cam}/chunk_index"].append(0)
            meta[f"videos/{prefix}{cam}/file_index"].append(0)
            if packed:
                meta[f"videos/{prefix}{cam}/from_timestamp"].append(cursor)
                meta[f"videos/{prefix}{cam}/to_timestamp"].append(cursor + n / fps)
        cursor += n / fps
    pq.write_table(pa.table(meta), d / "meta" / "episodes" / "chunk-000" / "file-000.parquet")

    # Frames: a per-joint ramp so motion is a known constant.
    ep_col, act_col = [], []
    for ep, n in episodes:
        for i in range(n):
            ep_col.append(ep)
            act_col.append([float(i)] * dof)
    pq.write_table(
        pa.table({"episode_index": ep_col, "action": act_col}),
        d / "data" / "chunk-000" / "file-000.parquet",
    )
    return d


def _png(value: int, size: tuple[int, int] = (32, 24)) -> bytes:
    import io

    from PIL import Image

    buf = io.BytesIO()
    Image.new("RGB", size, (value, value, value)).save(buf, format="PNG")
    return buf.getvalue()


def _write_image_dataset(
    root: Path,
    repo_id: str,
    *,
    episodes: list[tuple[int, int]],
    key: str = "observation.images.top",
    fps: int = 10,
) -> Path:
    """A v3.0 dataset whose one camera has dtype ``image``: PNGs in the data parquet.

    Its episodes parquet has no ``tasks`` column, as in datasets recorded without one.
    Frame ``i`` of every episode is filled with grey level ``10 * i``.
    """
    import json

    import pyarrow as pa
    import pyarrow.parquet as pq

    d = root / repo_id
    (d / "meta" / "episodes" / "chunk-000").mkdir(parents=True)
    (d / "data" / "chunk-000").mkdir(parents=True)
    features = {
        key: {"dtype": "image", "shape": [3, 24, 32], "names": ["channels", "height", "width"]},
        "action": {"dtype": "float32", "shape": [2]},
    }
    info = {"codebase_version": "v3.0", "fps": fps, "total_episodes": len(episodes), "features": features}
    (d / "meta" / "info.json").write_text(json.dumps(info))
    pq.write_table(
        pa.table(
            {
                "episode_index": [ep for ep, _ in episodes],
                "length": [n for _, n in episodes],
                "data/chunk_index": [0] * len(episodes),
                "data/file_index": [0] * len(episodes),
            }
        ),
        d / "meta" / "episodes" / "chunk-000" / "file-000.parquet",
    )
    rows = [(ep, i) for ep, n in episodes for i in range(n)]
    pq.write_table(
        pa.table(
            {
                "episode_index": [ep for ep, _ in rows],
                "action": [[float(i), 0.0] for _, i in rows],
                key: [{"bytes": _png(10 * i), "path": f"frame_{i:06d}.png"} for _, i in rows],
            }
        ),
        d / "data" / "chunk-000" / "file-000.parquet",
    )
    return d


@pytest.fixture
def dataset(tmp_lerobot_home: Path) -> str:
    _write_dataset(tmp_lerobot_home, "acme/demo", episodes=[(0, 12), (1, 8), (2, 15)])
    return "acme/demo"


# ── dataset resolution ──────────────────────────────────────────────────────


def test_resolve_dataset_dir_rejects_traversal(tmp_lerobot_home: Path) -> None:
    from lelab.episode_media import DatasetNotFoundError, resolve_dataset_dir

    with pytest.raises(DatasetNotFoundError):
        resolve_dataset_dir("../../../etc")


def test_resolve_dataset_dir_rejects_root_itself(tmp_lerobot_home: Path) -> None:
    from lelab.episode_media import DatasetNotFoundError, resolve_dataset_dir

    with pytest.raises(DatasetNotFoundError):
        resolve_dataset_dir(".")


def test_resolve_dataset_dir_rejects_non_dataset(tmp_lerobot_home: Path) -> None:
    from lelab.episode_media import DatasetNotFoundError, resolve_dataset_dir

    (tmp_lerobot_home / "not-a-dataset").mkdir()
    with pytest.raises(DatasetNotFoundError):
        resolve_dataset_dir("not-a-dataset")


def test_list_cameras_only_returns_camera_features(dataset: str) -> None:
    from lelab.episode_media import list_cameras, resolve_dataset_dir

    # `action` is a feature too, but it isn't a camera and must not appear.
    cameras = list_cameras(resolve_dataset_dir(dataset))
    assert [(c.name, c.key, c.dtype) for c in cameras] == [
        ("top", "observation.images.top", "video"),
        ("wrist", "observation.images.wrist", "video"),
    ]


def test_camera_features_come_from_dtype_not_key() -> None:
    from lelab.episode_media import CameraFeature, camera_features

    info = {
        "features": {
            # lerobot/pusht's only camera: no `observation.images.` prefix.
            "observation.image": {
                "dtype": "video",
                "shape": [96, 96, 3],
                "names": ["height", "width", "channel"],
            },
            "observation.images.wrist": {
                "dtype": "image",
                "shape": [3, 480, 640],
                "names": ["channels", "height", "width"],
            },
            "observation.images.notacamera": {"dtype": "float32", "shape": [2]},
            "observation.state": {"dtype": "float32", "shape": [2]},
        }
    }
    assert camera_features(info) == [
        CameraFeature("observation.image", "observation.image", "video", 96, 96),
        CameraFeature("wrist", "observation.images.wrist", "image", 480, 640),
    ]


# ── episode index ───────────────────────────────────────────────────────────


def test_read_episode_index_duration_is_length_over_fps(dataset: str) -> None:
    from lelab.episode_media import read_episode_index, resolve_dataset_dir

    rows = read_episode_index(resolve_dataset_dir(dataset))
    assert [r.episode_idx for r in rows] == [0, 1, 2]
    assert [r.length for r in rows] == [12, 8, 15]
    assert [r.duration_s for r in rows] == [1.2, 0.8, 1.5]
    assert rows[0].tasks == ("do the thing",)


def test_read_episode_index_prefers_length_over_video_window(tmp_lerobot_home: Path) -> None:
    """An early-accepted episode's window over-reports the demonstration.

    The window says 5s because that's how long the camera ran; the parquet says
    10 frames at 10fps = 1s, which is the honest duration. Length must win.
    """
    import pyarrow as pa
    import pyarrow.parquet as pq

    from lelab.episode_media import read_episode_index, resolve_dataset_dir

    d = _write_dataset(tmp_lerobot_home, "acme/early", episodes=[(0, 10)], cameras=("top",))
    meta_path = d / "meta" / "episodes" / "chunk-000" / "file-000.parquet"
    t = pq.read_table(meta_path).to_pydict()
    t["videos/observation.images.top/to_timestamp"] = [5.0]  # camera ran 5s
    pq.write_table(pa.table(t), meta_path)

    row = read_episode_index(resolve_dataset_dir("acme/early"))[0]
    assert row.duration_s == 1.0  # not 5.0
    assert row.to_timestamp == 5.0  # window still exposed for the transport


def test_read_episode_index_empty_when_meta_missing(tmp_lerobot_home: Path) -> None:
    from lelab.episode_media import read_episode_index

    d = tmp_lerobot_home / "bare"
    (d / "meta").mkdir(parents=True)
    (d / "meta" / "info.json").write_text("{}")
    assert read_episode_index(d) == []


def test_ensure_episode_index_accepts_finalized_dataset(dataset: str) -> None:
    from lelab.episode_media import ensure_episode_index

    ensure_episode_index(dataset)


def test_ensure_episode_index_leaves_absent_dataset_to_lerobot(tmp_lerobot_home: Path) -> None:
    from lelab.episode_media import ensure_episode_index

    ensure_episode_index("acme/on-the-hub")


@pytest.mark.parametrize(
    "repo_id", ["../outside/ds", "../outside/absent", "{outside}/outside/ds", ".", "acme/link"]
)
def test_ensure_episode_index_refuses_ids_escaping_the_cache(tmp_lerobot_home: Path, repo_id: str) -> None:
    """Even when nothing exists there, an escaping id must not reach LeRobot."""
    from lelab.episode_media import DatasetNotFoundError, ensure_episode_index

    outside = tmp_lerobot_home.parent
    _write_dataset(outside, "outside/ds", episodes=[(0, 4)], cameras=())
    (tmp_lerobot_home / "acme").mkdir()
    (tmp_lerobot_home / "acme" / "link").symlink_to(outside / "elsewhere")

    with pytest.raises(DatasetNotFoundError, match="Invalid dataset path"):
        ensure_episode_index(repo_id.format(outside=outside))


@pytest.mark.parametrize("damage", ["missing", "no_footer"])
def test_ensure_episode_index_rejects_unfinalized_recording(
    tmp_lerobot_home: Path, dataset: str, damage: str
) -> None:
    """A recording killed before finalize has no index, or one without its
    parquet footer. LeRobot would take either for a Hub dataset and 404."""
    import shutil

    from lelab.episode_media import UnreadableDatasetError, ensure_episode_index

    episodes_dir = tmp_lerobot_home / dataset / "meta" / "episodes"
    if damage == "missing":
        shutil.rmtree(episodes_dir)
    else:
        index = episodes_dir / "chunk-000" / "file-000.parquet"
        index.write_bytes(index.read_bytes()[:-8])

    with pytest.raises(UnreadableDatasetError, match="record it again"):
        ensure_episode_index(dataset)


# ── video location ──────────────────────────────────────────────────────────


def test_locate_episode_video_resolves_window(dataset: str) -> None:
    from lelab.episode_media import locate_episode_video, resolve_dataset_dir

    d = resolve_dataset_dir(dataset)
    # Episode 1 follows episode 0 (12 frames @10fps = 1.2s) in the same file.
    loc = locate_episode_video(d, 1, camera="top")
    assert loc.path.name == "file-000.mp4"
    assert loc.from_timestamp == pytest.approx(1.2)
    assert loc.to_timestamp == pytest.approx(2.0)
    assert loc.fps == 10


def test_locate_episode_video_unknown_camera(dataset: str) -> None:
    from lelab.episode_media import EpisodeNotFoundError, locate_episode_video, resolve_dataset_dir

    with pytest.raises(EpisodeNotFoundError):
        locate_episode_video(resolve_dataset_dir(dataset), 0, camera="nope")


def test_locate_episode_video_missing_episode(dataset: str) -> None:
    from lelab.episode_media import EpisodeNotFoundError, locate_episode_video, resolve_dataset_dir

    with pytest.raises(EpisodeNotFoundError):
        locate_episode_video(resolve_dataset_dir(dataset), 99)


def test_locate_episode_video_defaults_to_first_camera(dataset: str) -> None:
    from lelab.episode_media import locate_episode_video, resolve_dataset_dir

    assert locate_episode_video(resolve_dataset_dir(dataset), 0).camera == "top"


def test_locate_episode_video_without_the_images_prefix(tmp_lerobot_home: Path) -> None:
    from lelab.episode_media import (
        extract_frame_png,
        locate_episode_video,
        resolve_dataset_dir,
        resolve_video_file,
    )

    _write_dataset(
        tmp_lerobot_home,
        "lerobot/pusht",
        episodes=[(0, 4), (1, 6)],
        cameras=("observation.image",),
        prefix="",
    )
    d = resolve_dataset_dir("lerobot/pusht")
    loc = locate_episode_video(d, 1)
    assert loc.camera == "observation.image"
    assert loc.path == d / "videos" / "observation.image" / "chunk-000" / "file-000.mp4"
    assert loc.from_timestamp == pytest.approx(0.4)
    assert extract_frame_png(loc, 0)[:4] == b"\x89PNG"
    assert resolve_video_file(d, "observation.image", 0, 0) == loc.path


def test_locate_episode_video_refuses_an_image_camera(tmp_lerobot_home: Path) -> None:
    from lelab.episode_media import EpisodeNotFoundError, locate_episode_video, resolve_dataset_dir

    d = _write_image_dataset(tmp_lerobot_home, "acme/images", episodes=[(0, 3)])
    with pytest.raises(EpisodeNotFoundError):
        locate_episode_video(d, 0, camera="top")
    with pytest.raises(EpisodeNotFoundError):
        locate_episode_video(resolve_dataset_dir("acme/images"), 0)


def test_locate_falls_back_to_unpacked_layout(tmp_lerobot_home: Path) -> None:
    """Older datasets carry no from/to window: the episode is the whole file."""
    from lelab.episode_media import locate_episode_video, resolve_dataset_dir

    _write_dataset(tmp_lerobot_home, "acme/old", episodes=[(0, 6)], cameras=("top",), packed=False)
    loc = locate_episode_video(resolve_dataset_dir("acme/old"), 0, camera="top")
    assert loc.from_timestamp is None
    assert loc.to_timestamp is None
    assert loc.path.exists()


# ── decoding ────────────────────────────────────────────────────────────────


def test_extract_frame_png_returns_a_png(dataset: str) -> None:
    from lelab.episode_media import extract_frame_png, locate_episode_video, resolve_dataset_dir

    loc = locate_episode_video(resolve_dataset_dir(dataset), 0, camera="top")
    png = extract_frame_png(loc, 3)
    assert png[:4] == b"\x89PNG"


def test_extract_frame_png_respects_max_width(dataset: str) -> None:
    import io

    from PIL import Image

    from lelab.episode_media import extract_frame_png, locate_episode_video, resolve_dataset_dir

    loc = locate_episode_video(resolve_dataset_dir(dataset), 0, camera="top")
    img = Image.open(io.BytesIO(extract_frame_png(loc, 0, max_width=16)))
    assert img.width == 16
    assert img.height == 12  # 32x24 halved, aspect preserved


def test_extract_frame_png_tolerates_nonpositive_max_width(dataset: str) -> None:
    """A negative max_width must be a no-op, not a PIL ValueError → 500."""
    from lelab.episode_media import extract_frame_png, locate_episode_video, resolve_dataset_dir

    loc = locate_episode_video(resolve_dataset_dir(dataset), 0, camera="top")
    for max_width in (0, -5):
        assert extract_frame_png(loc, 0, max_width=max_width)[:4] == b"\x89PNG"


def test_extract_frame_png_refuses_frames_outside_the_window(dataset: str) -> None:
    """The module itself bounds the decode, not just the route's length check.

    Episode 0 owns 0.0..1.2s of the packed file. Frame 14's target (1.4s) is
    episode 1's footage; before the window check it decoded cleanly and came
    back as a 200 — byte-identical to episode 1's frame 2.
    """
    from lelab.episode_media import (
        EpisodeNotFoundError,
        extract_frame_png,
        locate_episode_video,
        resolve_dataset_dir,
    )

    loc = locate_episode_video(resolve_dataset_dir(dataset), 0, camera="top")
    for bad in (12, 14, 10_000_000, -1):
        with pytest.raises(EpisodeNotFoundError):
            extract_frame_png(loc, bad)
    # The last real frame (11) sits just inside the window and still decodes.
    assert extract_frame_png(loc, 11)[:4] == b"\x89PNG"


def test_extract_frame_decodes_inside_the_right_episode(dataset: str) -> None:
    """Frame 0 of episode 1 must not be frame 0 of the file.

    Each frame carries a distinct grey level, so decoding the wrong window
    yields a visibly different pixel — this is the check that the from_timestamp
    offset is actually applied.
    """
    import io

    from PIL import Image

    from lelab.episode_media import extract_frame_png, locate_episode_video, resolve_dataset_dir

    d = resolve_dataset_dir(dataset)
    ep0 = Image.open(io.BytesIO(extract_frame_png(locate_episode_video(d, 0, camera="top"), 0)))
    ep1 = Image.open(io.BytesIO(extract_frame_png(locate_episode_video(d, 1, camera="top"), 0)))
    # Episode 1 starts 12 frames into the file; its first frame is a later ramp
    # value than episode 0's. Lossy encoding blurs exact values, so compare with
    # tolerance rather than equality.
    assert abs(ep0.getpixel((16, 12))[0] - ep1.getpixel((16, 12))[0]) > 10


def test_extract_thumbnails_one_pass(dataset: str) -> None:
    from lelab.episode_media import extract_thumbnails, locate_episode_video, resolve_dataset_dir

    loc = locate_episode_video(resolve_dataset_dir(dataset), 0, camera="top")
    thumbs = extract_thumbnails(loc, [0, 4, 8], max_width=16)
    # (frame_index, png) pairs, each index bound to its own image.
    assert [idx for idx, _ in thumbs] == [0, 4, 8]
    assert all(png[:4] == b"\x89PNG" for _, png in thumbs)


def test_extract_thumbnails_empty_request(dataset: str) -> None:
    from lelab.episode_media import extract_thumbnails, locate_episode_video, resolve_dataset_dir

    loc = locate_episode_video(resolve_dataset_dir(dataset), 0, camera="top")
    assert extract_thumbnails(loc, []) == []


def test_extract_thumbnails_keeps_index_when_a_frame_drops(
    dataset: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A mid-strip decode failure must not shift later tiles onto wrong frames.

    Simulate a corrupt recording where one requested frame won't decode: the
    surviving thumbnails have to keep their true frame indices, not slide up to
    fill the gap. Because the index rides with the png, the dropped frame simply
    goes missing instead of relabelling everything after it.
    """
    import lelab.episode_media as em

    loc = em.locate_episode_video(em.resolve_dataset_dir(dataset), 0, camera="top")

    real_decode = em._decode_at
    calls = {"n": 0}

    def flaky_decode(container, stream, target_s):
        # Fail the second requested frame only.
        calls["n"] += 1
        if calls["n"] == 2:
            return None
        return real_decode(container, stream, target_s)

    monkeypatch.setattr(em, "_decode_at", flaky_decode)

    thumbs = em.extract_thumbnails(loc, [0, 4, 8], max_width=16)
    # Frame 4 dropped; 0 and 8 survive with their real indices — 8 is NOT
    # relabelled as 4.
    assert [idx for idx, _ in thumbs] == [0, 8]
    assert all(png[:4] == b"\x89PNG" for _, png in thumbs)


# ── action stream / motion ──────────────────────────────────────────────────


def test_load_episode_actions_filters_to_the_episode(dataset: str) -> None:
    from lelab.episode_media import load_episode_actions, resolve_dataset_dir

    d = resolve_dataset_dir(dataset)
    assert len(load_episode_actions(d, 0)) == 12
    assert len(load_episode_actions(d, 1)) == 8
    assert load_episode_actions(d, 1)[0] == [0.0, 0.0, 0.0]


def test_motion_trace_shape_and_values(dataset: str) -> None:
    from lelab.episode_media import episode_motion_trace, resolve_dataset_dir

    trace = episode_motion_trace(resolve_dataset_dir(dataset), 0)
    assert len(trace) == 12  # one value per frame
    assert trace[0] == 0.0  # frame 0 has no predecessor
    # Each joint steps by 1 per frame across 3 joints.
    assert trace[1] == pytest.approx(3.0)


def test_motion_trace_missing_episode(dataset: str) -> None:
    from lelab.episode_media import EpisodeNotFoundError, episode_motion_trace, resolve_dataset_dir

    with pytest.raises(EpisodeNotFoundError):
        episode_motion_trace(resolve_dataset_dir(dataset), 99)


# ── image cameras ───────────────────────────────────────────────────────────


def _grey(png: bytes) -> int:
    import io

    from PIL import Image

    with Image.open(io.BytesIO(png)) as img:
        return img.convert("L").getpixel((0, 0))


def test_read_episode_index_without_video_or_tasks(tmp_lerobot_home: Path) -> None:
    from lelab.episode_media import read_episode_index

    d = _write_image_dataset(tmp_lerobot_home, "acme/images", episodes=[(0, 3), (1, 5)])
    rows = read_episode_index(d)
    assert [(r.episode_idx, r.length, r.tasks) for r in rows] == [(0, 3, ()), (1, 5, ())]
    assert rows[1].duration_s == pytest.approx(0.5)


def test_extract_image_frames_reads_the_episode_from_the_data_parquet(tmp_lerobot_home: Path) -> None:
    from lelab.episode_media import extract_image_frames, find_camera

    d = _write_image_dataset(tmp_lerobot_home, "acme/images", episodes=[(0, 3), (1, 5)])
    camera = find_camera(d, "top")
    frames = extract_image_frames(d, 1, camera, [4, 0, 2, 9, -1])
    # Frames outside the episode are skipped, not wrapped into another one.
    assert [idx for idx, _ in frames] == [0, 2, 4]
    assert [_grey(png) for _, png in frames] == [0, 20, 40]
    assert all(png[:4] == b"\x89PNG" for _, png in frames)


def test_extract_image_frames_respects_max_width(tmp_lerobot_home: Path) -> None:
    import io

    from PIL import Image

    from lelab.episode_media import extract_image_frames, find_camera

    d = _write_image_dataset(tmp_lerobot_home, "acme/images", episodes=[(0, 2)])
    [(_, png)] = extract_image_frames(d, 0, find_camera(d, None), [1], max_width=16)
    assert Image.open(io.BytesIO(png)).size == (16, 12)


def test_stored_image_bytes_reads_paths_only_inside_the_dataset(tmp_path: Path) -> None:
    from lelab.episode_media import _stored_image_bytes

    (tmp_path / "ds" / "images").mkdir(parents=True)
    (tmp_path / "ds" / "images" / "f.png").write_bytes(b"inside")
    (tmp_path / "secret.png").write_bytes(b"outside")
    d = tmp_path / "ds"
    assert _stored_image_bytes(d, {"bytes": b"embedded", "path": "images/f.png"}) == b"embedded"
    assert _stored_image_bytes(d, {"bytes": None, "path": "images/f.png"}) == b"inside"
    assert _stored_image_bytes(d, {"bytes": None, "path": "../secret.png"}) is None
    assert _stored_image_bytes(d, {"bytes": None, "path": str(tmp_path / "secret.png")}) is None
    assert _stored_image_bytes(d, None) is None
