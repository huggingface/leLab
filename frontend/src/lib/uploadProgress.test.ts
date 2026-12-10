import { expect, test, vi } from "vitest";
import { readUploadResponse } from "./uploadProgress";

function streamed(chunks: Uint8Array[]) {
  return new Response(new ReadableStream({
    start(controller) {
      chunks.forEach((chunk) => controller.enqueue(chunk));
      controller.close();
    },
  }), { headers: { "Content-Type": "application/x-ndjson" } });
}

test("reads split events and UTF-8, heartbeats, and a final line without a newline", async () => {
  const bytes = new TextEncoder().encode([
    JSON.stringify({ type: "progress", stage: "uploading" }),
    JSON.stringify({ type: "heartbeat" }),
    JSON.stringify({ type: "result", success: false, message: "Échec de l’envoi" }),
  ].join("\n"));
  const progress = vi.fn();
  const result = await readUploadResponse(streamed([...bytes].map((byte) => new Uint8Array([byte]))), progress);
  expect(result).toMatchObject({ success: false, message: "Échec de l’envoi" });
  expect(progress.mock.calls).toEqual([["uploading"], []]);
});

test("does not report success when the connection ends without a result", async () => {
  const bytes = new TextEncoder().encode('{"type":"progress","stage":"uploading"}\n');
  await expect(readUploadResponse(streamed([bytes]), vi.fn())).rejects.toThrow("before the result");
});
