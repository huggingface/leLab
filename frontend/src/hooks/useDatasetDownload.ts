import { useCallback, useEffect, useRef, useState } from "react";
import { useApi } from "@/contexts/ApiContext";
import { ApiError } from "@/lib/apiClient";
import { downloadDataset, getDatasetDownloadStatus } from "@/lib/replayApi";

export type DatasetDownload =
  | { state: "idle" }
  | { state: "starting" }
  | { state: "downloading"; downloadedBytes: number; totalBytes: number }
  | { state: "failed"; error: string };

const POLL_MS = 700;
const IDLE: DatasetDownload = { state: "idle" };

const errorMessage = (e: unknown) =>
  e instanceof ApiError && e.detail ? e.detail : e instanceof Error ? e.message : "The download failed.";

/**
 * Download a Hub dataset into the local cache and follow its progress.
 * `onDone` runs once the dataset is on disk. A download already running for
 * `repoId` (started before a reload, or in another tab) is picked up on mount.
 */
export const useDatasetDownload = (repoId: string | null, onDone: () => void) => {
  const { baseUrl, fetchWithHeaders } = useApi();
  const [download, setDownload] = useState<DatasetDownload>(IDLE);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  const poll = useCallback(async () => {
    if (!repoId) return;
    const status = await getDatasetDownloadStatus(baseUrl, fetchWithHeaders, repoId);
    if (status.state === "downloading") {
      setDownload({
        state: "downloading",
        downloadedBytes: status.downloaded_bytes,
        totalBytes: status.total_bytes,
      });
    } else if (status.state === "failed") {
      setDownload({ state: "failed", error: status.error ?? "The download failed." });
    } else {
      // "idle" means another tab took the outcome first: reload either way.
      setDownload(IDLE);
      onDoneRef.current();
    }
  }, [repoId, baseUrl, fetchWithHeaders]);

  // Pick up a download that is already running.
  useEffect(() => {
    setDownload(IDLE);
    if (!repoId) return;
    let current = true;
    getDatasetDownloadStatus(baseUrl, fetchWithHeaders, repoId)
      .then((status) => {
        if (current && status.state === "downloading") {
          setDownload({
            state: "downloading",
            downloadedBytes: status.downloaded_bytes,
            totalBytes: status.total_bytes,
          });
        }
      })
      // Nothing to pick up when the check fails; starting a download reports the error.
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [repoId, baseUrl, fetchWithHeaders]);

  useEffect(() => {
    if (download.state !== "downloading") return;
    const timer = window.setTimeout(() => {
      poll().catch((e) => setDownload({ state: "failed", error: errorMessage(e) }));
    }, POLL_MS);
    return () => window.clearTimeout(timer);
  }, [download, poll]);

  const start = useCallback(async () => {
    if (!repoId) return;
    setDownload({ state: "starting" });
    try {
      const { total_bytes } = await downloadDataset(baseUrl, fetchWithHeaders, repoId);
      setDownload({ state: "downloading", downloadedBytes: 0, totalBytes: total_bytes });
    } catch (e) {
      setDownload({ state: "failed", error: errorMessage(e) });
    }
  }, [repoId, baseUrl, fetchWithHeaders]);

  return { download, start };
};
