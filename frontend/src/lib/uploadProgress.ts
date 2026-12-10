export type UploadStage = "preparing" | "uploading";

export interface UploadResult {
  success: boolean;
  hub_repo_id?: string;
  message?: string;
  docs_url?: string;
}

export async function readUploadResponse(
  response: Response,
  onProgress: (stage?: UploadStage) => void,
): Promise<UploadResult> {
  // Keep compatibility with servers that only return the final JSON response.
  if (!response.headers.get("content-type")?.includes("application/x-ndjson")) {
    return response.json();
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Upload response has no body");
  const decoder = new TextDecoder();
  let pending = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      const lines = pending.split("\n");
      pending = lines.pop()!;
      if (done && pending.trim()) lines.push(pending);
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (event.type === "result") return event as UploadResult;
        if (event.type === "progress" && ["preparing", "uploading"].includes(event.stage)) {
          onProgress(event.stage);
        } else if (event.type === "heartbeat") {
          onProgress();
        }
      }
      if (done) throw new Error("Upload connection closed before the result arrived");
    }
  } finally {
    reader.releaseLock();
  }
}
