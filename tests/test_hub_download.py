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
"""Tests for lelab.hub_download — pulling a Hub dataset into the local cache."""

from __future__ import annotations

import threading
import time
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

import httpx
import pytest
from fastapi.testclient import TestClient

from .test_episode_media import _write_dataset


def _not_found() -> Exception:
    from huggingface_hub.errors import RepositoryNotFoundError

    request = httpx.Request("GET", "https://huggingface.co/api/datasets/alice/missing")
    return RepositoryNotFoundError("404", response=httpx.Response(404, request=request))


@pytest.fixture
def fake_hub(monkeypatch: pytest.MonkeyPatch, tmp_lerobot_home: Path) -> MagicMock:
    """A Hub holding one v3.0 dataset; snapshot_download writes it like huggingface_hub does."""
    from lelab import hub_download

    source = tmp_lerobot_home.parent / "hub" / "alice" / "demo"
    _write_dataset(tmp_lerobot_home.parent / "hub", "alice/demo", episodes=[(0, 6), (1, 4)])

    def snapshot_download(repo_id, *, repo_type, revision, local_dir):
        import shutil

        shutil.copytree(source, local_dir)
        bookkeeping = Path(local_dir) / ".cache" / "huggingface" / "download"
        bookkeeping.mkdir(parents=True)
        (bookkeeping / "info.json.metadata").write_text("x")
        return str(local_dir)

    api = MagicMock()
    api.dataset_info.return_value = SimpleNamespace(
        siblings=[SimpleNamespace(size=1000), SimpleNamespace(size=None), SimpleNamespace(size=24)]
    )
    api.snapshot_download.side_effect = snapshot_download
    monkeypatch.setattr(hub_download, "shared_hf_api", lambda: api)
    monkeypatch.setattr(hub_download, "get_safe_version", lambda repo_id, version: "v3.0")
    return api


@pytest.fixture(autouse=True)
def _no_downloads_left():
    from lelab import hub_download

    yield
    hub_download._downloads.clear()


def _wait_for_outcome(repo_id: str) -> dict:
    from lelab.hub_download import handle_download_status

    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        status = handle_download_status(repo_id)
        if status["state"] != "downloading":
            return status
        time.sleep(0.02)
    pytest.fail("download did not finish")


def test_download_puts_the_dataset_where_a_local_recording_lives(
    tmp_lerobot_home: Path, fake_hub: MagicMock
) -> None:
    from lelab.datasets import handle_list_episodes, list_local_datasets
    from lelab.hub_download import handle_download_dataset

    started = handle_download_dataset("alice/demo")

    assert started == {"success": True, "repo_id": "alice/demo", "total_bytes": 1024}
    assert _wait_for_outcome("alice/demo") == {"success": True, "state": "done", "error": None}
    fake_hub.snapshot_download.assert_called_once()
    assert fake_hub.snapshot_download.call_args.kwargs["revision"] == "v3.0"
    dataset_dir = tmp_lerobot_home / "alice" / "demo"
    # LeRobot reads a folder with huggingface_hub's download bookkeeping as a
    # stale Hub mirror and fetches it again, so none must be left behind.
    assert not (dataset_dir / ".cache").exists()
    assert [d["repo_id"] for d in list_local_datasets()] == ["alice/demo"]
    assert handle_list_episodes("alice/demo")["total_episodes"] == 2
    # The outcome is reported once.
    assert _wait_for_outcome("alice/demo") == {"success": True, "state": "idle"}


def test_download_staging_stays_out_of_the_dataset_list(tmp_lerobot_home: Path, fake_hub: MagicMock) -> None:
    from lelab.datasets import list_local_datasets
    from lelab.hub_download import handle_download_dataset, handle_download_status

    release = threading.Event()
    copy = fake_hub.snapshot_download.side_effect

    def slow_snapshot_download(*args, **kwargs):
        path = copy(*args, **kwargs)
        release.wait(10)
        return path

    fake_hub.snapshot_download.side_effect = slow_snapshot_download
    handle_download_dataset("alice/demo")
    try:
        deadline = time.monotonic() + 10
        status = handle_download_status("alice/demo")
        while status["downloaded_bytes"] == 0 and time.monotonic() < deadline:
            time.sleep(0.02)
            status = handle_download_status("alice/demo")
        assert status["state"] == "downloading"
        assert 0 < status["downloaded_bytes"] <= status["total_bytes"] == 1024
        assert list_local_datasets() == []
        # Asking again while it runs joins the running download.
        assert handle_download_dataset("alice/demo")["total_bytes"] == 1024
    finally:
        release.set()
    assert _wait_for_outcome("alice/demo")["state"] == "done"
    assert fake_hub.snapshot_download.call_count == 1
    assert [p.name for p in (tmp_lerobot_home / "alice").iterdir()] == ["demo"]


def test_download_removes_what_an_interrupted_download_left(
    tmp_lerobot_home: Path, fake_hub: MagicMock
) -> None:
    from lelab.hub_download import handle_download_dataset

    leftover = tmp_lerobot_home / "alice" / ".demo.download-abc123"
    (leftover / "dataset" / "meta").mkdir(parents=True)

    handle_download_dataset("alice/demo")

    assert _wait_for_outcome("alice/demo")["state"] == "done"
    assert not leftover.exists()


@pytest.mark.parametrize(
    ("repo_id", "message"),
    [
        ("demo", "full Hub id"),
        ("local/demo", "local-only"),
        ("alice/../../etc", "Invalid dataset id"),
        ("alice/bad name", "Invalid dataset id"),
    ],
)
def test_download_rejects_ids_it_cannot_fetch(
    tmp_lerobot_home: Path, fake_hub: MagicMock, repo_id: str, message: str
) -> None:
    from lelab.hub_download import handle_download_dataset

    with pytest.raises(ValueError, match=message):
        handle_download_dataset(repo_id)
    fake_hub.snapshot_download.assert_not_called()


def test_download_refuses_a_dataset_already_on_disk(tmp_lerobot_home: Path, fake_hub: MagicMock) -> None:
    from lelab.hub_download import handle_download_dataset

    _write_dataset(tmp_lerobot_home, "alice/demo", episodes=[(0, 3)])

    with pytest.raises(ValueError, match="already in the local cache"):
        handle_download_dataset("alice/demo")
    fake_hub.snapshot_download.assert_not_called()


def test_download_reports_a_missing_repo_before_starting(tmp_lerobot_home: Path, fake_hub: MagicMock) -> None:
    from lelab.hub_download import handle_download_dataset

    fake_hub.dataset_info.side_effect = _not_found()

    with pytest.raises(ValueError, match="not found on the Hub"):
        handle_download_dataset("alice/missing")
    assert not (tmp_lerobot_home / "alice").exists()


def test_download_explains_how_to_convert_an_old_format(
    tmp_lerobot_home: Path, fake_hub: MagicMock, monkeypatch: pytest.MonkeyPatch
) -> None:
    import packaging.version

    from lelab import hub_download
    from lerobot.datasets.utils import BackwardCompatibilityError

    def only_v21(repo_id, version):
        raise BackwardCompatibilityError(repo_id, packaging.version.parse("v2.1"))

    monkeypatch.setattr(hub_download, "get_safe_version", only_v21)

    with pytest.raises(ValueError, match="convert_dataset_v21_to_v30 --repo-id=alice/old"):
        hub_download.handle_download_dataset("alice/old")
    fake_hub.snapshot_download.assert_not_called()


def test_download_of_an_untagged_old_dataset_fails_and_cleans_up(
    tmp_lerobot_home: Path, fake_hub: MagicMock, monkeypatch: pytest.MonkeyPatch
) -> None:
    import json

    from lelab import hub_download
    from lerobot.datasets.utils import MissingVersionTagError

    def untagged(repo_id, version):
        raise MissingVersionTagError(repo_id)

    monkeypatch.setattr(hub_download, "get_safe_version", untagged)
    copy = fake_hub.snapshot_download.side_effect

    def old_format(*args, **kwargs):
        path = copy(*args, **kwargs)
        info_path = Path(path) / "meta" / "info.json"
        info = json.loads(info_path.read_text())
        info_path.write_text(json.dumps({**info, "codebase_version": "v2.1"}))
        return path

    fake_hub.snapshot_download.side_effect = old_format

    hub_download.handle_download_dataset("alice/demo")
    outcome = _wait_for_outcome("alice/demo")

    assert fake_hub.snapshot_download.call_args.kwargs["revision"] == "main"
    assert outcome["state"] == "failed"
    assert "convert_dataset_v21_to_v30" in outcome["error"]
    assert list((tmp_lerobot_home / "alice").iterdir()) == []


def test_download_failure_is_reported_and_leaves_nothing(tmp_lerobot_home: Path, fake_hub: MagicMock) -> None:
    from lelab.hub_download import handle_download_dataset

    fake_hub.snapshot_download.side_effect = OSError("connection reset")

    handle_download_dataset("alice/demo")

    assert _wait_for_outcome("alice/demo") == {
        "success": True,
        "state": "failed",
        "error": "connection reset",
    }
    assert list((tmp_lerobot_home / "alice").iterdir()) == []


def test_download_endpoints(client: TestClient, tmp_lerobot_home: Path, fake_hub: MagicMock) -> None:
    assert client.get("/datasets/download-status", params={"repo_id": "alice/demo"}).json() == {
        "success": True,
        "state": "idle",
    }

    response = client.post("/datasets/download", json={"repo_id": "alice/demo"})
    assert response.status_code == 200
    assert _wait_for_outcome("alice/demo")["state"] == "done"

    response = client.post("/datasets/download", json={"repo_id": "alice/demo"})
    assert response.status_code == 400
    assert "already in the local cache" in response.json()["detail"]
