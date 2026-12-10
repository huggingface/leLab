import json
import threading

import pytest

from lelab.upload_progress import stream_upload


def test_stages_and_heartbeats_arrive_before_upload_finishes():
    finish = threading.Event()

    def run(report):
        report("preparing")
        report("uploading")
        assert finish.wait(timeout=10)
        return {"success": True, "hub_repo_id": "alice/demo"}

    stream = stream_upload(run)
    try:
        assert json.loads(next(stream)) == {"type": "progress", "stage": "preparing"}
        assert json.loads(next(stream)) == {"type": "progress", "stage": "uploading"}
        assert json.loads(next(stream)) == {"type": "heartbeat"}
    finally:
        finish.set()
    assert json.loads(next(stream)) == {"type": "result", "success": True, "hub_repo_id": "alice/demo"}
    assert list(stream) == []


def test_unexpected_worker_failure_ends_stream():
    def run(report):
        raise RuntimeError("internal details")

    events = [json.loads(line) for line in stream_upload(run)]
    assert len(events) == 1
    assert events[0]["type"] == "result"
    assert events[0]["success"] is False
    assert "internal details" not in events[0]["message"]


@pytest.mark.parametrize("success", [False, True])
def test_upload_endpoint_streams_result_and_preserves_json_clients(client, monkeypatch, success):
    from lelab import server

    result = {"success": success, "message": "Upload result", "hub_repo_id": "alice/demo"}

    def run(request, report_progress=None):
        assert request.dataset_repo_id == "local/demo"
        if report_progress:
            report_progress("preparing")
            report_progress("uploading")
        return result

    monkeypatch.setattr(server, "handle_upload_dataset", run)
    payload = {"dataset_repo_id": "local/demo"}
    response = client.post("/upload-dataset", json=payload, headers={"Accept": "application/x-ndjson"})
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("application/x-ndjson")
    assert [json.loads(line) for line in response.text.splitlines()] == [
        {"type": "progress", "stage": "preparing"},
        {"type": "progress", "stage": "uploading"},
        {"type": "result", **result},
    ]
    assert client.post("/upload-dataset", json=payload).json() == result
