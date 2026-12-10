"""Stream upload stages without changing the existing synchronous upload API."""

import json
import logging
import queue
import threading
from collections.abc import Callable, Iterator
from typing import Any

logger = logging.getLogger(__name__)


def stream_upload(run: Callable[[Callable[[str], None]], dict[str, Any]]) -> Iterator[str]:
    events: queue.Queue[dict[str, Any]] = queue.Queue()

    def report(stage: str) -> None:
        events.put({"type": "progress", "stage": stage})

    def upload() -> None:
        try:
            result = run(report)
        except Exception:
            logger.exception("Upload worker failed")
            result = {"success": False, "message": "Upload failed. Check the server logs for details."}
        events.put({"type": "result", **result})

    # Finish an accepted upload even if its browser connection closes. Retrying
    # automatically could start a second upload while the first is still running.
    threading.Thread(target=upload, name="dataset-upload", daemon=True).start()
    while True:
        try:
            event = events.get(timeout=2)
        except queue.Empty:
            event = {"type": "heartbeat"}
        yield json.dumps(event) + "\n"
        if event["type"] == "result":
            return
