// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useDatasetDownload } from "./useDatasetDownload";
import { ApiError } from "@/lib/apiClient";
import { downloadDataset, getDatasetDownloadStatus } from "@/lib/replayApi";

vi.mock("@/contexts/ApiContext", () => ({
  useApi: () => ({ baseUrl: "http://localhost:8000", fetchWithHeaders: fetch }),
}));
vi.mock("@/lib/replayApi", () => ({ downloadDataset: vi.fn(), getDatasetDownloadStatus: vi.fn() }));

let root: Root;
let current: ReturnType<typeof useDatasetDownload>;
const onDone = vi.fn();

function Probe({ repoId }: { repoId: string | null }) {
  current = useDatasetDownload(repoId, onDone);
  return null;
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  vi.mocked(downloadDataset).mockReset();
  vi.mocked(getDatasetDownloadStatus).mockReset();
  onDone.mockReset();
  root = createRoot(document.createElement("div"));
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

const tick = () => act(async () => vi.advanceTimersByTime(1000));

test("a download is followed until it lands, then onDone reloads", async () => {
  vi.mocked(getDatasetDownloadStatus)
    .mockResolvedValueOnce({ state: "idle" })
    .mockResolvedValueOnce({ state: "downloading", downloaded_bytes: 512, total_bytes: 1024 })
    .mockResolvedValueOnce({ state: "done" });
  vi.mocked(downloadDataset).mockResolvedValue({ total_bytes: 1024 });

  await act(async () => root.render(<Probe repoId="alice/demo" />));
  expect(current.download).toEqual({ state: "idle" });

  await act(async () => current.start());
  expect(downloadDataset).toHaveBeenCalledWith("http://localhost:8000", fetch, "alice/demo");
  expect(current.download).toEqual({ state: "downloading", downloadedBytes: 0, totalBytes: 1024 });

  await tick();
  expect(current.download).toEqual({ state: "downloading", downloadedBytes: 512, totalBytes: 1024 });
  expect(onDone).not.toHaveBeenCalled();

  await tick();
  expect(current.download).toEqual({ state: "idle" });
  expect(onDone).toHaveBeenCalledOnce();
});

test("a download already running is picked up on mount", async () => {
  vi.mocked(getDatasetDownloadStatus).mockResolvedValueOnce({
    state: "downloading",
    downloaded_bytes: 10,
    total_bytes: 100,
  });

  await act(async () => root.render(<Probe repoId="alice/demo" />));

  expect(current.download).toEqual({ state: "downloading", downloadedBytes: 10, totalBytes: 100 });
  expect(downloadDataset).not.toHaveBeenCalled();
});

test("a refused start and a failed download report the backend's reason", async () => {
  vi.mocked(getDatasetDownloadStatus).mockResolvedValueOnce({ state: "idle" });
  vi.mocked(downloadDataset).mockRejectedValueOnce(
    new ApiError("Download dataset failed: alice/old is in an older format", 400, "alice/old is in an older format"),
  );
  await act(async () => root.render(<Probe repoId="alice/old" />));

  await act(async () => current.start());
  expect(current.download).toEqual({ state: "failed", error: "alice/old is in an older format" });

  vi.mocked(downloadDataset).mockResolvedValueOnce({ total_bytes: 5 });
  vi.mocked(getDatasetDownloadStatus).mockResolvedValueOnce({ state: "failed", error: "connection reset" });
  await act(async () => current.start());
  await tick();
  expect(current.download).toEqual({ state: "failed", error: "connection reset" });
  expect(onDone).not.toHaveBeenCalled();
});
