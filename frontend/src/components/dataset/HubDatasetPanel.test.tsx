// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import HubDatasetPanel from "./HubDatasetPanel";
import { DatasetDownload } from "@/hooks/useDatasetDownload";

let root: Root;
const onDownload = vi.fn();
const onOpenViewer = vi.fn();

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = "";
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  onDownload.mockReset();
  onOpenViewer.mockReset();
});

afterEach(() => act(() => root.unmount()));

const render = (download: DatasetDownload) =>
  act(() =>
    root.render(
      <HubDatasetPanel
        repoId="alice/demo"
        download={download}
        onDownload={onDownload}
        onOpenViewer={onOpenViewer}
      />,
    ),
  );

const button = (label: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(label))!;

test("offers the download and the Hub viewer", () => {
  render({ state: "idle" });

  act(() => button("Download").click());
  act(() => button("View on the Hub").click());

  expect(onDownload).toHaveBeenCalledOnce();
  expect(onOpenViewer).toHaveBeenCalledOnce();
  expect(document.querySelector('[role="progressbar"]')).toBeNull();
});

test("shows the progress and blocks a second download while one runs", () => {
  render({ state: "downloading", downloadedBytes: 3 * 1024 * 1024, totalBytes: 12 * 1024 * 1024 });

  expect(document.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("25");
  expect(document.body.textContent).toContain("3.0 MB of 12 MB");
  expect(button("Downloading").disabled).toBe(true);
});

test("shows why a download failed and offers to try again", () => {
  render({ state: "failed", error: "alice/demo is gated" });

  expect(document.body.textContent).toContain("alice/demo is gated");
  act(() => button("Try again").click());
  expect(onDownload).toHaveBeenCalledOnce();
});
