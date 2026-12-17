// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import EpisodeViewer from "./EpisodeViewer";
import { EpisodeDetail } from "@/lib/datasetApi";

vi.mock("@/contexts/ApiContext", () => ({
  useApi: () => ({ baseUrl: "http://localhost:8000" }),
}));
vi.mock("./FilmStrip", () => ({ default: () => null }));
vi.mock("./MotionTrace", () => ({ default: () => null }));
vi.mock("./ReplayButton", () => ({ default: () => null }));

test.each([0, 4])("playback loops at file end with an episode offset of %s seconds", async (offset) => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  const detail: EpisodeDetail = {
    success: true, repo_id: "owner/demo", episode_index: 1,
    length: 10, duration_s: 1, tasks: [], fps: 10, robot_type: "test",
    cameras: [{ name: "top", kind: "video", chunk: 0, file_index: 0,
      from_timestamp: offset, to_timestamp: offset + 1 }],
    prev_episode: 0, next_episode: null, total_episodes: 2,
  };
  act(() => root.render(<EpisodeViewer repoId="owner/demo" detail={detail} onNavigate={() => {}} />));
  const video = host.querySelector("video")!;
  let paused = false;
  let ended = false;
  Object.defineProperties(video, {
    paused: { get: () => paused },
    ended: { get: () => ended },
  });
  video.play = vi.fn(async () => { paused = false; });
  try {
    act(() => video.dispatchEvent(new Event("play")));
    // At natural EOF the browser is already paused when timeupdate runs,
    // then delivers pause and ended. Seeking alone does not resume playback.
    paused = true;
    ended = true;
    video.currentTime = offset + 1;
    await act(async () => {
      for (const type of ["timeupdate", "pause", "ended"]) {
        video.dispatchEvent(new Event(type));
      }
    });
    expect(video.currentTime).toBe(offset);
    expect(paused).toBe(false);
  } finally {
    act(() => root.unmount());
  }
});

const imageCamera = {
  name: "top", kind: "image", chunk: null, file_index: null, from_timestamp: null, to_timestamp: null,
} as const;

function imageDetail(cameras: EpisodeDetail["cameras"]): EpisodeDetail {
  return {
    success: true, repo_id: "owner/images", episode_index: 0,
    length: 3, duration_s: 0.3, tasks: [], fps: 10, robot_type: null,
    cameras, prev_episode: null, next_episode: null, total_episodes: 1,
  };
}

function frameOf(img: HTMLImageElement): string | null {
  return new URL(img.src).searchParams.get("frame_index");
}

test("an image camera plays its frames on a timer and loops inside the episode", () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    act(() => root.render(
      <EpisodeViewer repoId="owner/images" detail={imageDetail([imageCamera])} onNavigate={() => {}} />,
    ));
    expect(host.querySelector("video")).toBeNull();
    const img = host.querySelector("img")!;
    expect(new URL(img.src).searchParams.get("camera")).toBe("top");
    expect(frameOf(img)).toBe("0");

    act(() => host.querySelector<HTMLButtonElement>('[title="Next frame (→)"]')!.click());
    expect(frameOf(img)).toBe("1");

    act(() => host.querySelector<HTMLButtonElement>('[title="Play / pause (Space)"]')!.click());
    act(() => vi.advanceTimersByTime(100));
    expect(frameOf(img)).toBe("2");
    act(() => vi.advanceTimersByTime(100));
    expect(frameOf(img)).toBe("0");

    act(() => host.querySelector<HTMLButtonElement>('[title="Play / pause (Space)"]')!.click());
    act(() => vi.advanceTimersByTime(500));
    expect(frameOf(img)).toBe("0");
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
  }
});

test("a video beside an image camera follows its frame", () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  const wrist = {
    name: "wrist", kind: "video", chunk: 0, file_index: 0, from_timestamp: 4, to_timestamp: 4.3,
  } as const;
  try {
    act(() => root.render(
      <EpisodeViewer repoId="owner/images" detail={imageDetail([imageCamera, wrist])} onNavigate={() => {}} />,
    ));
    act(() => [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("All cameras"))!.click());
    const video = host.querySelector("video")!;
    expect(new URL(video.src).searchParams.get("camera")).toBe("wrist");

    act(() => host.querySelector<HTMLButtonElement>('[title="Next frame (→)"]')!.click());
    expect(video.currentTime).toBeCloseTo(4.15);
  } finally {
    act(() => root.unmount());
  }
});
