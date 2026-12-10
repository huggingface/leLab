// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { expect, test, vi } from "vitest";

import Upload from "./Upload";

const { fetchWithHeaders, toast } = vi.hoisted(() => ({
  fetchWithHeaders: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("@/contexts/ApiContext", () => ({
  useApi: () => ({ baseUrl: "http://api", fetchWithHeaders }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));

test.each(["success", "disconnect", "failure"])("shows live upload stages and handles %s", async (ending) => {
  vi.useFakeTimers();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const datasetInfo = { dataset_repo_id: "local/demo", single_task: "pick", num_episodes: 1 };
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({ start(value) { controller = value; } });
  const send = (event: object) => controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n"));
  fetchWithHeaders.mockReset().mockImplementation(async (url: string) => {
    if (url.endsWith("/dataset-info")) return Response.json({ ...datasetInfo, success: true });
    return new Response(stream, { headers: { "Content-Type": "application/x-ndjson" } });
  });
  toast.mockReset();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const button = (text: string) => [...host.querySelectorAll("button")].find((item) => item.textContent?.trim() === text);
  try {
    await act(async () => root.render(
      <MemoryRouter initialEntries={[{ pathname: "/upload", state: { datasetInfo } }]}><Upload /></MemoryRouter>,
    ));
    await act(async () => button("Upload to HuggingFace Hub")?.click());
    await act(async () => send({ type: "progress", stage: "preparing" }));
    expect(host.textContent).toContain("Preparing your dataset");
    expect(button("Back to Home")?.disabled).toBe(true);
    expect(host.querySelector<HTMLButtonElement>("#private")?.disabled).toBe(true);
    await act(async () => send({ type: "progress", stage: "uploading" }));
    await act(async () => vi.advanceTimersByTimeAsync(12000));
    expect(host.textContent).toContain("12s elapsed");
    expect(host.textContent).toContain("Waiting for a server update");
    await act(async () => send({ type: "heartbeat" }));
    expect(host.textContent).toContain("Connected to the upload server");
    expect(host.textContent).toContain("Uploading and finalizing on the Hub");
    expect(host.textContent).not.toContain("Upload Complete");
    await act(async () => {
      if (ending !== "disconnect") send({ type: "result", success: ending === "success", hub_repo_id: "alice/demo", message: "Destination is not private" });
      controller.close();
    });
    expect(host.querySelector('[aria-label="Upload progress"]')).toBeNull();
    expect(button("Back to Home")?.disabled).toBe(false);
    if (ending === "success") {
      expect(host.textContent).toContain("Upload Complete");
    } else {
      expect(host.textContent).not.toContain("Upload Complete");
      expect(button("Upload to HuggingFace Hub")?.disabled).toBe(false);
      if (ending === "disconnect") expect(host.textContent).toContain("Check your datasets on the Hub before retrying");
      else expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Upload Failed", description: "Destination is not private" }));
    }
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  }
});
