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
"""Download a Hub dataset into the local LeRobot cache.

Everything LeLab does with a dataset beyond listing it (browsing episodes,
replaying one on the arm, recording more, editing tasks, merging) reads the
local copy, so a dataset recorded on another computer, or someone else's, has
to come down first. It lands where a local recording would,
``<cache>/<owner>/<name>``, at the revision LeRobot itself would load.

The files go to a hidden staging directory next to the destination and are
moved into place only once all of them are there, so the dataset listing never
shows a half-downloaded dataset.
"""

import json
import logging
import os
import shutil
import tempfile
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from huggingface_hub.errors import GatedRepoError, HFValidationError, RepositoryNotFoundError
from huggingface_hub.utils import validate_repo_id

from lerobot.datasets.dataset_metadata import CODEBASE_VERSION
from lerobot.datasets.utils import (
    BackwardCompatibilityError,
    ForwardCompatibilityError,
    MissingVersionTagError,
    get_safe_version,
)

from . import episode_media
from .datasets import LOCAL_DATASET_NAMESPACE
from .utils.hf_auth import shared_hf_api

logger = logging.getLogger(__name__)

# The branch LeRobot falls back to for a dataset with no version tag.
_UNTAGGED_REVISION = "main"
_STAGING_MARKER = ".download-"

DownloadState = Literal["downloading", "done", "failed"]


@dataclass
class _Download:
    staging: Path
    total_bytes: int
    state: DownloadState = "downloading"
    error: str | None = None


_downloads: dict[str, _Download] = {}
_downloads_lock = threading.Lock()


def _destination(repo_id: str) -> Path:
    """Where the dataset lives in the local cache, after validating ``repo_id``."""
    try:
        validate_repo_id(repo_id)
    except HFValidationError as exc:
        raise ValueError(f"Invalid dataset id: {repo_id}") from exc
    owner, sep, _name = repo_id.partition("/")
    if not sep:
        raise ValueError("Use the dataset's full Hub id, as in owner/name")
    if owner == LOCAL_DATASET_NAMESPACE:
        raise ValueError(f"{repo_id} is a local-only dataset; it has no Hub copy")
    root = episode_media.lerobot_cache_root()
    destination = (root / repo_id).resolve()
    if root not in destination.parents:
        raise ValueError(f"Invalid dataset id: {repo_id}")
    return destination


def _old_format_message(repo_id: str) -> str:
    return (
        f"{repo_id} is in an older LeRobot dataset format. Convert it with "
        f"`python -m lerobot.scripts.convert_dataset_v21_to_v30 --repo-id={repo_id}`, then download it again"
    )


def _hub_error(exc: Exception, repo_id: str) -> str:
    if isinstance(exc, GatedRepoError):
        return f"{repo_id} is gated: accept its conditions on huggingface.co first"
    if isinstance(exc, RepositoryNotFoundError):
        return (
            f"{repo_id} was not found on the Hub (if it is private, log in with an account that can read it)"
        )
    if isinstance(exc, BackwardCompatibilityError):
        return _old_format_message(repo_id)
    if isinstance(exc, ForwardCompatibilityError):
        return f"{repo_id} is in a newer LeRobot dataset format than this LeLab reads: update LeLab"
    return str(exc) or type(exc).__name__


def _resolve_revision(repo_id: str) -> str:
    """The revision LeRobot loads: the newest tag compatible with its codebase version."""
    try:
        return get_safe_version(repo_id, CODEBASE_VERSION)
    except MissingVersionTagError:
        return _UNTAGGED_REVISION
    except NotImplementedError as exc:  # LeRobot raises it for formats older than v2.1
        raise ValueError(_old_format_message(repo_id)) from exc


def _check_codebase_version(dataset_dir: Path, repo_id: str) -> None:
    """An untagged dataset is downloaded from its main branch, so check the format it is in."""
    try:
        info = json.loads((dataset_dir / "meta" / "info.json").read_text())
    except (OSError, ValueError) as exc:
        raise ValueError(f"{repo_id} is not a LeRobot dataset: it has no readable meta/info.json") from exc
    version = str(info.get("codebase_version", ""))
    if version.split(".")[0] == CODEBASE_VERSION.split(".")[0]:
        return
    if version.startswith(("v1.", "v2.")):
        raise ValueError(_old_format_message(repo_id))
    raise ValueError(
        f"{repo_id} is in LeRobot dataset format {version or 'unknown'}, LeLab reads {CODEBASE_VERSION}"
    )


def _dir_size(path: Path) -> int:
    """Bytes under ``path``, counting files still being written (huggingface_hub's .incomplete)."""
    total = 0
    for dirpath, _dirnames, filenames in os.walk(path):
        for filename in filenames:
            try:
                total += os.stat(os.path.join(dirpath, filename)).st_size
            except OSError:  # finished and renamed between the listing and the stat
                continue
    return total


def _remove_stale_staging(destination: Path) -> None:
    """Drop what an interrupted download of the same dataset (e.g. a server restart) left behind."""
    try:
        leftovers = list(destination.parent.glob(f".{destination.name}{_STAGING_MARKER}*"))
    except OSError:
        return
    for leftover in leftovers:
        shutil.rmtree(leftover, ignore_errors=True)


def _download_worker(repo_id: str, revision: str, destination: Path, job: _Download) -> None:
    downloaded = job.staging / "dataset"
    try:
        shared_hf_api().snapshot_download(
            repo_id, repo_type="dataset", revision=revision, local_dir=downloaded
        )
        # The download bookkeeping makes LeRobot take the folder for a stale Hub
        # mirror and fetch the dataset again; a local recording has none either.
        shutil.rmtree(downloaded / ".cache", ignore_errors=True)
        _check_codebase_version(downloaded, repo_id)
        if destination.exists():
            raise ValueError(f"A local dataset appeared at {repo_id} during the download")
        downloaded.rename(destination)
        logger.info("Downloaded dataset %s (%s) to %s", repo_id, revision, destination)
    except Exception as exc:
        logger.exception("Download of dataset %s failed", repo_id)
        job.error = _hub_error(exc, repo_id)
    # Clean up before reporting the outcome, so nothing is left once it is read.
    shutil.rmtree(job.staging, ignore_errors=True)
    job.state = "failed" if job.error else "done"


def handle_download_dataset(repo_id: str) -> dict[str, Any]:
    """Start downloading a Hub dataset into the local cache; poll `handle_download_status`.

    The checks that can fail fast (id, existence, access, format) run before this
    returns, so the caller gets those errors right away.
    """
    repo_id = repo_id.strip()
    destination = _destination(repo_id)
    with _downloads_lock:
        running = _downloads.get(repo_id)
        if running is not None and running.state == "downloading":
            return {"success": True, "repo_id": repo_id, "total_bytes": running.total_bytes}
    if destination.exists():
        raise ValueError(f"{repo_id} is already in the local cache")

    try:
        revision = _resolve_revision(repo_id)
        info = shared_hf_api().dataset_info(repo_id, revision=revision, files_metadata=True)
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError(_hub_error(exc, repo_id)) from exc
    total_bytes = sum(sibling.size or 0 for sibling in info.siblings or [])

    with _downloads_lock:
        running = _downloads.get(repo_id)
        if running is not None and running.state == "downloading":
            return {"success": True, "repo_id": repo_id, "total_bytes": running.total_bytes}
        destination.parent.mkdir(parents=True, exist_ok=True)
        _remove_stale_staging(destination)
        staging = Path(
            tempfile.mkdtemp(prefix=f".{destination.name}{_STAGING_MARKER}", dir=destination.parent)
        )
        job = _Download(staging=staging, total_bytes=total_bytes)
        _downloads[repo_id] = job
        threading.Thread(
            target=_download_worker,
            args=(repo_id, revision, destination, job),
            name="dataset-download",
            daemon=True,
        ).start()
    logger.info("Downloading dataset %s at %s (%d bytes)", repo_id, revision, total_bytes)
    return {"success": True, "repo_id": repo_id, "total_bytes": total_bytes}


def handle_download_status(repo_id: str) -> dict[str, Any]:
    """Progress of a dataset download; a finished one reports its outcome once."""
    with _downloads_lock:
        job = _downloads.get(repo_id)
        if job is None:
            return {"success": True, "state": "idle"}
        if job.state != "downloading":
            del _downloads[repo_id]
            return {"success": True, "state": job.state, "error": job.error}
    return {
        "success": True,
        "state": "downloading",
        "downloaded_bytes": min(_dir_size(job.staging), job.total_bytes),
        "total_bytes": job.total_bytes,
    }
