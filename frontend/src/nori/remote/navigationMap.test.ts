// The saved map, waypoints by pose and trips to a point (capabilities navigation_map and
// navigation_goal_pose), run against the mock robot's wire behaviour.
import { inflateSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAP_FREE, MAP_OCCUPIED, MAP_UNKNOWN, MapChunkAssembler, RemoteTeleop, mapContains,
  mapToCell, mapToPixel, parseAck, pixelToMap,
} from "@nori/sdk";
import type { MapPose, NavigationMap, NavigationStatus } from "@nori/sdk";
import {
  MockDaemonSim, SIM_MAP_HEIGHT, SIM_MAP_ORIGIN, SIM_MAP_PNG_BASE64, SIM_MAP_PNG_BYTES,
  SIM_MAP_RESOLUTION, SIM_MAP_WIDTH, simMapCell,
} from "@nori/sdk/mock";

type Frame = Record<string, unknown>;
type Raw = {
  ackInfo: unknown;
  dcSend: (frame: Frame) => boolean;
  handleTelemetry: (data: string) => void;
};

const SHA = "a".repeat(64);          // the sim's map fingerprint
const ALL = ["named_navigation", "sensor_streams", "navigation_map", "navigation_goal_pose"];

// A RemoteTeleop wired straight to a MockDaemonSim: every frame the client sends is
// answered at once, as on a healthy link. `link.deliver = false` models a dead one.
function session(capabilities = ALL) {
  const statuses: NavigationStatus[] = [];
  const poses: MapPose[] = [];
  const sim = new MockDaemonSim({ capabilities });
  const link = { deliver: true, clock: 0 };
  const teleop = new RemoteTeleop({
    arm: "right",
    onNavigationStatus: (status: NavigationStatus) => statuses.push(status),
    onMapPose: (pose: MapPose) => poses.push(pose),
    signaling: { sendBye: () => {}, close: async () => {} },
    onTelemetry: () => {}, onControlActive: () => {}, onConnState: () => {},
  } as never);
  const raw = teleop as unknown as Raw;
  raw.ackInfo = parseAck({ type: "ack", accepted: true, protocol_version: 1, capabilities });
  const sent: Frame[] = [];
  const receive = (frames: Frame[]) => {
    for (const frame of frames) raw.handleTelemetry(JSON.stringify(frame));
  };
  raw.dcSend = (frame) => {
    sent.push(frame);
    if (link.deliver) receive(sim.handleFrame(frame, link.clock));
    return true;
  };
  // Advance the simulated robot, keeping its watchdog fed.
  const run = (toMs: number, stepMs = 100) => {
    for (; link.clock <= toMs; link.clock += stepMs) {
      sim.handleFrame({ type: "control", seq: link.clock, jog: {} }, link.clock);
      receive(sim.tick(link.clock));
    }
  };
  return { teleop, raw, sim, sent, statuses, poses, link, run, receive };
}

function pngPixels(png: Uint8Array): { width: number; height: number; rows: Uint8Array[] } {
  expect([...png.slice(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let offset = 8, width = 0, height = 0;
  const data: Uint8Array[] = [];
  while (offset < png.length) {
    const length = view.getUint32(offset);
    const kind = String.fromCharCode(...png.slice(offset + 4, offset + 8));
    const body = png.slice(offset + 8, offset + 8 + length);
    if (kind === "IHDR") {
      width = view.getUint32(offset + 8); height = view.getUint32(offset + 12);
      expect([body[8], body[9]]).toEqual([8, 0]);        // 8-bit greyscale
    }
    if (kind === "IDAT") data.push(body);
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  const rows: Uint8Array[] = [];
  for (let row = 0; row < height; row += 1) {
    expect(raw[row * (width + 1)]).toBe(0);              // filter type "none"
    rows.push(raw.subarray(row * (width + 1) + 1, (row + 1) * (width + 1)));
  }
  return { width, height, rows };
}

describe("map and pixel arithmetic", () => {
  const map = { width: 80, height: 60, resolution: 0.05, origin: { x: -1, y: -0.5 } };

  it("puts the origin at the image's bottom-left and y upward", () => {
    expect(mapToPixel(map, -1, -0.5)).toEqual({ px: 0, py: 60 });
    expect(mapToPixel(map, 3, 2.5)).toEqual({ px: 80, py: 0 });     // top-right corner
    const mid = mapToPixel(map, 0, 0);
    expect(mid.px).toBeCloseTo(20); expect(mid.py).toBeCloseTo(50);
  });

  it("round-trips, and knows what is on the image", () => {
    const { px, py } = mapToPixel(map, 1.234, 0.777);
    const back = pixelToMap(map, px, py);
    expect(back.x).toBeCloseTo(1.234); expect(back.y).toBeCloseTo(0.777);
    expect(mapContains(map, 0, 0)).toBe(true);
    expect(mapContains(map, -1.01, 0)).toBe(false);
    expect(mapContains(map, 0, 2.51)).toBe(false);
  });

  it("puts a point on an edge or a grid line in the cell the robot puts it in", () => {
    // The robot floors (y - origin) / resolution, so a point on a grid line belongs to
    // the cell ABOVE it: the bottom and left edges are on the map, the top and right
    // edges are not. Flooring mapToPixel() gets every one of these wrong.
    expect(mapToCell(map, -1, -0.5)).toEqual({ column: 0, row: 59 });
    expect(mapContains(map, 0, -0.5)).toBe(true);        // the bottom edge
    expect(mapToCell(map, 0, 2.5)).toBeNull();           // the top edge
    expect(mapToCell(map, 3, 0)).toBeNull();             // the right edge
    expect(mapToCell(map, 2.999, 2.499)).toEqual({ column: 79, row: 0 });
    expect(mapToCell(map, NaN, 0)).toBeNull();
    expect(mapToCell({ ...map, resolution: 0 }, 0, 0)).toBeNull();
    // Every cell, at its corner and its centre, against the robot's own formula.
    for (let row = -1; row <= map.height; row += 1) {
      for (let column = -1; column <= map.width; column += 1) {
        for (const offset of [0, 0.025]) {
          const x = map.origin.x + column * 0.05 + offset;
          const y = map.origin.y + (map.height - 1 - row) * 0.05 + offset;
          const c = Math.floor((x - map.origin.x) / 0.05);
          const up = Math.floor((y - map.origin.y) / 0.05);
          const on = c >= 0 && up >= 0 && c < map.width && up < map.height;
          expect(mapToCell(map, x, y)).toEqual(
            on ? { column: c, row: map.height - 1 - up } : null);
        }
      }
    }
  });
});

describe("MapChunkAssembler", () => {
  const chunks = (text: string, size: number): Frame[] => {
    const n = Math.ceil(text.length / size);
    return Array.from({ length: n }, (_, i) => ({
      i, n, data: text.slice(i * size, (i + 1) * size),
      ...(i === 0 ? {
        map_sha256: SHA, format: "png", bytes: SIM_MAP_PNG_BYTES, width: SIM_MAP_WIDTH,
        height: SIM_MAP_HEIGHT, resolution: SIM_MAP_RESOLUTION, origin: SIM_MAP_ORIGIN,
      } : {}),
    }));
  };

  it("rebuilds the map from chunks in any order, tolerating repeats", () => {
    const parts = chunks(SIM_MAP_PNG_BASE64, 40);
    expect(parts.length).toBeGreaterThan(2);
    const assembler = new MapChunkAssembler();
    const order = [...parts.slice(1).reverse(), parts[1], parts[0]];
    const results = order.map((part) => assembler.add(part));
    expect(results.slice(0, -1).every((result) => result === null)).toBe(true);
    const map = results[results.length - 1] as NavigationMap;
    expect(map.png.length).toBe(SIM_MAP_PNG_BYTES);
    expect(map).toMatchObject({ mapSha256: SHA, width: SIM_MAP_WIDTH, height: SIM_MAP_HEIGHT,
      resolution: SIM_MAP_RESOLUTION, origin: SIM_MAP_ORIGIN });
  });

  it("reports chunks that cannot describe one map", () => {
    const parts = chunks(SIM_MAP_PNG_BASE64, 40);
    expect(new MapChunkAssembler().add({ i: 0, n: 0, data: "AAAA" })).toBeInstanceOf(Error);
    expect(new MapChunkAssembler().add({ i: 3, n: 2, data: "AAAA" })).toBeInstanceOf(Error);
    const changed = new MapChunkAssembler();
    changed.add(parts[1]);
    expect(changed.add({ ...parts[2], n: 99 })).toBeInstanceOf(Error);
    const bare = new MapChunkAssembler();
    expect(bare.add({ i: 0, n: 1, data: "AAAA" })).toBeInstanceOf(Error);     // no size
    const short = new MapChunkAssembler();
    const wrong = chunks(SIM_MAP_PNG_BASE64, 400).map((part) => ({ ...part, bytes: 5 }));
    expect(short.add(wrong[0])).toBeInstanceOf(Error);                        // wrong length
  });
});

describe("the saved map", () => {
  it("is fetched in chunks and rebuilt, and matches the room the robot checks against", async () => {
    const { teleop, sent } = session();
    const result = await teleop.getNavigationMap();
    expect(result.ok).toBe(true);
    const map = result.map!;
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ type: "navigation", action: "get_map" });
    expect(map).toMatchObject({ mapSha256: SHA, width: SIM_MAP_WIDTH, height: SIM_MAP_HEIGHT });
    const image = pngPixels(map.png);
    expect([image.width, image.height]).toEqual([SIM_MAP_WIDTH, SIM_MAP_HEIGHT]);
    const seen = new Set<number>();
    for (let row = 0; row < image.height; row += 1) {
      for (let column = 0; column < image.width; column += 1) {
        expect(image.rows[row][column]).toBe(simMapCell(column, row));
        seen.add(image.rows[row][column]);
      }
    }
    expect([...seen].sort((a, b) => a - b)).toEqual([MAP_OCCUPIED, MAP_UNKNOWN, MAP_FREE]);
    // The schema's rule: a wall along the bottom, free space just above it.
    const floor = mapToPixel(map, 0, SIM_MAP_ORIGIN.y + 0.01);
    expect(image.rows[Math.floor(floor.py)][Math.floor(floor.px)]).toBe(MAP_OCCUPIED);
    const open = mapToPixel(map, 0, 0);
    expect(image.rows[Math.floor(open.py)][Math.floor(open.px)]).toBe(MAP_FREE);
  });

  it("is served from the cache when the fingerprint still matches", async () => {
    const { teleop, sent } = session();
    const first = await teleop.getNavigationMap();
    const again = await teleop.getNavigationMap({ mapSha256: SHA });
    expect(again.map).toBe(first.map);
    expect(sent).toHaveLength(1);
    await teleop.getNavigationMap({ mapSha256: "b".repeat(64) });    // a different map
    expect(sent).toHaveLength(2);
    expect(teleop.latestNavigationMap()).not.toBeNull();
  });

  it("resolves a refusal instead of waiting", async () => {
    const { teleop, raw, sent, link, statuses } = session();
    link.deliver = false;
    const pending = teleop.getNavigationMap();
    raw.handleTelemetry(JSON.stringify({
      type: "navigation_status", request_id: sent[0].request_id, ok: false,
      state: "idle", active: false, error: "could not read active map",
    }));
    await expect(pending).resolves.toEqual({ ok: false, error: "could not read active map" });
    expect(statuses).toEqual([]);          // not a navigation event for listeners
  });

  it("is refused by a robot that has no map", async () => {
    const sim = new MockDaemonSim({ hasMap: false });
    const { teleop, raw } = session();
    raw.dcSend = (frame) => {
      for (const reply of sim.handleFrame(frame, 0)) raw.handleTelemetry(JSON.stringify(reply));
      return true;
    };
    await expect(teleop.getNavigationMap()).resolves
      .toEqual({ ok: false, error: "could not read active map" });
  });

  it("rejects up front on a robot without the capability", async () => {
    const { teleop } = session(["named_navigation"]);
    await expect(teleop.getNavigationMap()).rejects.toThrow(/navigation_map/);
    await expect(teleop.rememberWaypointAt("Sofa", { x: 0, y: 0, yaw: 0 }, SHA))
      .rejects.toThrow(/navigation_map/);
    await expect(teleop.navigateToPose({ x: 0, y: 0 }, SHA))
      .rejects.toThrow(/navigation_goal_pose/);
  });

  describe("on a silent link", () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it("retries the same id, asks once more under a new id, then reports unreachable", async () => {
      const { teleop, sent, link } = session();
      link.deliver = false;
      const pending = teleop.getNavigationMap({ idleTimeoutMs: 2000 });
      await vi.advanceTimersByTimeAsync(1600);
      expect(sent.length).toBe(3);                              // sent, plus two retries
      expect(new Set(sent.map((frame) => frame.request_id)).size).toBe(1);
      await vi.advanceTimersByTimeAsync(500);                   // idle: a fresh request
      expect(new Set(sent.map((frame) => frame.request_id)).size).toBe(2);
      await vi.advanceTimersByTimeAsync(2100);
      await expect(pending).resolves.toMatchObject({ ok: false, unreachable: true });
    });

    it("stops retrying once the first chunk lands and waits for the rest", async () => {
      const { teleop, raw, sim, sent, link } = session();
      link.deliver = false;
      const pending = teleop.getNavigationMap({ idleTimeoutMs: 2000 });
      const frames = sim.handleFrame(sent[0], 0);
      raw.handleTelemetry(JSON.stringify(frames[0]));
      await vi.advanceTimersByTimeAsync(1800);                  // under the idle limit
      expect(sent).toHaveLength(1);                             // no retries after a chunk
      for (const frame of frames.slice(1)) raw.handleTelemetry(JSON.stringify(frame));
      await expect(pending).resolves.toMatchObject({ ok: true });
    });

    it("a repeated chunk is not progress and cannot keep a stalled fetch alive", async () => {
      const { teleop, raw, sim, sent, link } = session();
      link.deliver = false;
      const pending = teleop.getNavigationMap({ idleTimeoutMs: 1000 });
      const first = JSON.stringify(sim.handleFrame(sent[0], 0)[0]);
      for (let elapsed = 0; elapsed < 3000; elapsed += 300) {
        raw.handleTelemetry(first);                      // the same chunk, again and again
        await vi.advanceTimersByTimeAsync(300);
      }
      await expect(pending).resolves.toMatchObject({ ok: false, unreachable: true });
    });

    it("bounds the whole fetch however slowly chunks trickle", async () => {
      const { teleop, raw, sim, sent, link } = session();
      link.deliver = false;
      const pending = teleop.getNavigationMap({ timeoutMs: 2500, idleTimeoutMs: 2000 });
      const frames = sim.handleFrame(sent[0], 0);
      raw.handleTelemetry(JSON.stringify(frames[0]));
      await vi.advanceTimersByTimeAsync(1500);
      raw.handleTelemetry(JSON.stringify(frames[1]));    // progress, but too slow overall
      await vi.advanceTimersByTimeAsync(1100);
      await expect(pending).resolves.toMatchObject({ ok: false, unreachable: true });
      await expect(pending).resolves.toMatchObject({ error: expect.stringContaining("2500ms") });
    });

    it("a first request that comes back to life still completes the fetch", async () => {
      const { teleop, raw, sim, sent, link } = session();
      link.deliver = false;
      const pending = teleop.getNavigationMap({ idleTimeoutMs: 1000 });
      const frames = sim.handleFrame(sent[0], 0);
      raw.handleTelemetry(JSON.stringify(frames[0]));
      await vi.advanceTimersByTimeAsync(1100);           // stalled: asked again, new id
      expect(new Set(sent.map((frame) => frame.request_id)).size).toBe(2);
      for (const frame of frames.slice(1)) raw.handleTelemetry(JSON.stringify(frame));
      await expect(pending).resolves.toMatchObject({ ok: true });
      const count = sent.length;
      await vi.advanceTimersByTimeAsync(5000);           // every timer was cleared
      expect(sent.length).toBe(count);
    });

    it("resolves unreachable, with no timer left behind, when the session stops mid-fetch", async () => {
      const { teleop, sent, link } = session();
      link.deliver = false;
      const pending = teleop.getNavigationMap();
      await vi.advanceTimersByTimeAsync(100);
      await teleop.stop();
      await expect(pending).resolves.toMatchObject({
        ok: false, unreachable: true, error: "navigation session closed" });
      const count = sent.length;
      await vi.advanceTimersByTimeAsync(10_000);
      expect(sent.length).toBe(count);
    });
  });

  it("shares one transfer between calls made while it is in flight", async () => {
    const { teleop, raw, sim, sent, link } = session();
    link.deliver = false;
    const first = teleop.getNavigationMap();
    const second = teleop.getNavigationMap();
    expect(sent).toHaveLength(1);
    for (const frame of sim.handleFrame(sent[0], 0)) raw.handleTelemetry(JSON.stringify(frame));
    expect((await first).map).toBe((await second).map);
  });

  it("forgets the cached map when the robot reports a different active map", async () => {
    const { teleop, raw, sent } = session();
    await teleop.getNavigationMap();
    raw.handleTelemetry(JSON.stringify({
      type: "navigation_status", ok: true, state: "idle", active: false,
      map_sha256: "b".repeat(64),
    }));
    expect(teleop.latestNavigationMap()).toBeNull();
    await teleop.getNavigationMap({ mapSha256: SHA });   // no longer cached: asks
    expect(sent.filter((frame) => frame.action === "get_map")).toHaveLength(2);
  });

  it("fails a transfer whose chunks are outside the protocol's bounds", async () => {
    const { teleop, raw, sim, sent, link } = session();
    link.deliver = false;
    const pending = teleop.getNavigationMap();
    const first = { ...sim.handleFrame(sent[0], 0)[0], width: 100_000 };
    raw.handleTelemetry(JSON.stringify(first));
    await expect(pending).resolves.toMatchObject({ ok: false });
    expect((await pending).unreachable).toBeUndefined();
  });
});

describe("waypoints by pose", () => {
  it("places, lists with poses, moves and renames", async () => {
    const { teleop } = session();
    const placed = await teleop.rememberWaypointAt("Sofa", { x: 0, y: 0, yaw: 1.5 }, SHA);
    expect(placed).toMatchObject({ ok: true, replaced: false,
      waypoint: { name: "Sofa", pose: { x: 0, y: 0, yaw: 1.5 }, source: "placed",
        verified: false } });
    expect(placed.error).toBeUndefined();
    expect(placed.adjusted).toBeUndefined();

    const listed = await teleop.listWaypoints();
    expect(listed.waypoints).toEqual([placed.waypoint]);

    const moved = await teleop.moveWaypoint("sofa", { x: 0.5, y: 0.2, yaw: 0 }, SHA,
      { expectedSavedAtUnix: placed.waypoint!.savedAtUnix });
    expect(moved).toMatchObject({ ok: true,
      waypoint: { name: "Sofa", pose: { x: 0.5, y: 0.2 } } });

    const renamed = await teleop.renameWaypoint("Sofa", "Couch", SHA);
    expect(renamed).toMatchObject({ ok: true, name: "Couch",
      waypoint: { name: "Couch", pose: { x: 0.5 } } });
    expect((await teleop.listWaypoints()).waypoints?.map((w) => w.name)).toEqual(["Couch"]);
  });

  it("moves a pose clear of a wall and says so, and refuses one it cannot place", async () => {
    const { teleop } = session();
    // 0.10 m inside the left wall's clearance: moved out, ok stays true.
    const near = await teleop.rememberWaypointAt(
      "By the wall", { x: SIM_MAP_ORIGIN.x + 0.2, y: 0, yaw: 0 }, SHA);
    // Accepted, moved, and said so in fields: `error` is for failures only.
    expect(near.ok).toBe(true);
    expect(near.adjusted).toBe(true);
    expect(near.note).toMatch(/^moved 0\.\d\d m to keep clear of obstacles$/);
    expect(near.error).toBeUndefined();
    expect(near.waypoint!.pose!.x).toBeGreaterThan(SIM_MAP_ORIGIN.x + 0.3);
    // The middle of the cabinet: no clear cell within reach.
    const inside = await teleop.rememberWaypointAt("Cabinet", { x: 1.05, y: 1.0, yaw: 0 }, SHA);
    expect(inside).toMatchObject({ ok: false });
    expect(inside.error).toMatch(/too close to an obstacle/);
    expect(inside.adjusted).toBeUndefined();
    const off = await teleop.rememberWaypointAt("Outside", { x: 9, y: 9, yaw: 0 }, SHA);
    expect(off.error).toMatch(/outside the map/);
    expect((await teleop.listWaypoints()).waypoints?.map((w) => w.name)).toEqual(["By the wall"]);
  });

  it("refuses edits from a stale view", async () => {
    const { teleop } = session();
    const placed = await teleop.rememberWaypointAt("Sofa", { x: 0, y: 0, yaw: 0 }, SHA);
    const oldMap = await teleop.moveWaypoint("Sofa", { x: 0.5, y: 0, yaw: 0 }, "b".repeat(64));
    expect(oldMap.error).toMatch(/map has changed/);
    const stale = await teleop.moveWaypoint("Sofa", { x: 0.5, y: 0, yaw: 0 }, SHA,
      { expectedSavedAtUnix: placed.waypoint!.savedAtUnix + 1 });
    expect(stale.error).toMatch(/changed by someone else/);
    const staleDelete = await teleop.deleteWaypoint("Sofa",
      { expectedSavedAtUnix: placed.waypoint!.savedAtUnix + 1 });
    expect(staleDelete).toMatchObject({ ok: false, deleted: false });
    await teleop.rememberWaypointAt("Desk", { x: 0.5, y: 0.5, yaw: 0 }, SHA);
    expect((await teleop.renameWaypoint("Sofa", "DESK", SHA)).error).toMatch(/already exists/);
    expect((await teleop.renameWaypoint("Nope", "X", SHA)).error).toMatch(/no place named/);
    expect(staleDelete.error).toBe(
      "waypoint changed after deletion was prepared; prepare it again");
  });

  it("refuses a non-finite pose before sending anything", async () => {
    const { teleop, sent } = session();
    await expect(teleop.rememberWaypointAt("Sofa", { x: NaN, y: 0, yaw: 0 }, SHA))
      .rejects.toThrow(/finite/);
    await expect(teleop.navigateToPose({ x: 0, y: Infinity }, SHA)).rejects.toThrow(/finite/);
    expect(sent).toEqual([]);
  });

  it("refuses what the robot would refuse before it is sent, and wraps headings", async () => {
    const { teleop, sent } = session();
    await expect(teleop.navigateToPose({ x: 0, y: 0 }, "abc")).rejects.toThrow(/mapSha256/);
    await expect(teleop.renameWaypoint("a", "b", "")).rejects.toThrow(/mapSha256/);
    await expect(teleop.navigateToPose({ x: 20_000, y: 0 }, SHA)).rejects.toThrow(/beyond/);
    expect(sent).toEqual([]);
    await teleop.navigateToPose({ x: 1.5, y: 0, yaw: 7 }, SHA);
    expect(sent[0].yaw).toBeCloseTo(7 - 2 * Math.PI);
  });
});

describe("a trip to a point", () => {
  it("sends the point and the map it was placed on, and reports the goal pose", async () => {
    const { teleop, sent } = session();
    const started = await teleop.navigateToPose({ x: 1.5, y: 0 }, SHA);
    expect(sent[0]).toMatchObject({ type: "navigation", action: "start_pose",
      x: 1.5, y: 0, map_sha256: SHA });
    expect(sent[0]).not.toHaveProperty("yaw");
    expect(String(sent[0].goal_id)).toMatch(/^[0-9a-f-]{36}$/);
    // Acknowledged, not yet moving: the robot says "starting" (or "preparing").
    expect(started).toMatchObject({ ok: true, state: "starting", active: true,
      goalId: sent[0].goal_id });
    expect(started.name).toBeUndefined();
    expect(started.goalPose).toMatchObject({ x: 1.5, y: 0 });
  });

  it("without a heading, the goal's yaw is a placeholder until the trip is under way", async () => {
    const { teleop, statuses, run } = session();
    await teleop.rememberWaypoint("Start");              // the robot is at (0, 0)
    const started = await teleop.navigateToPose({ x: 0, y: 1.0 }, SHA);
    expect(started.goalPose!.yaw).toBe(0);
    run(200);
    const moving = statuses[statuses.length - 1];
    expect(moving.state).toBe("navigating");
    expect(moving.goalPose!.yaw).toBeCloseTo(Math.PI / 2);   // facing the way it travels
  });

  it("can spend a long time getting ready before it moves", async () => {
    const statuses: NavigationStatus[] = [];
    const sim = new MockDaemonSim({ navigationPrepareS: 90 });
    const teleop = new RemoteTeleop({
      arm: "right", onNavigationStatus: (s: NavigationStatus) => statuses.push(s),
      signaling: { sendBye: () => {}, close: async () => {} },
      onTelemetry: () => {}, onControlActive: () => {}, onConnState: () => {},
    } as never);
    const raw = teleop as unknown as Raw;
    raw.ackInfo = parseAck({ type: "ack", accepted: true, protocol_version: 1, capabilities: ALL });
    let clock = 0;
    const receive = (frames: Frame[]) => frames.forEach((f) => raw.handleTelemetry(JSON.stringify(f)));
    raw.dcSend = (frame) => { receive(sim.handleFrame(frame, clock)); return true; };
    const started = await teleop.navigateToPose({ x: 1.5, y: 0 }, SHA);
    expect(started).toMatchObject({ ok: true, state: "preparing", active: true });
    for (; clock <= 60_000; clock += 1000) {
      sim.handleFrame({ type: "control", seq: clock, jog: {} }, clock);
      receive(sim.tick(clock));
    }
    expect(statuses[statuses.length - 1]).toMatchObject({ state: "preparing", active: true });
    // A new point while it is still getting ready swaps the goal and keeps the wait.
    const redirected = await teleop.navigateToPose({ x: 0.5, y: 0.5 }, SHA);
    expect(redirected).toMatchObject({ ok: true, state: "preparing" });
    for (; clock <= 95_000; clock += 500) {
      sim.handleFrame({ type: "control", seq: clock, jog: {} }, clock);
      receive(sim.tick(clock));
    }
    expect(statuses[statuses.length - 1]).toMatchObject({
      state: "succeeded", goalId: redirected.goalId });
  });

  it("arrives, and the robot's pose follows it on the map", async () => {
    const { teleop, poses, run } = session();
    // The reply that turns the stream on cannot have seen a pose yet.
    expect((await teleop.configureSensorStreams({ poseHz: 5 }))).toMatchObject(
      { ok: true, poseHz: 5, poseAvailable: false });
    const started = await teleop.navigateToPose({ x: 1.5, y: 0, yaw: 1.0 }, SHA);
    const arrived = teleop.awaitNavigation(started.goalId!);
    run(2000);
    await expect(arrived).resolves.toMatchObject({ state: "succeeded", active: false,
      goalPose: { x: 1.5, y: 0, yaw: 1.0 } });
    expect(poses.length).toBeGreaterThan(5);
    expect(poses[0].mapSha256).toBe(SHA);
    expect(Math.abs(poses[0].receivedAtMs - Date.now())).toBeLessThan(5000);
    expect(poses[0].x).toBeLessThan(0.3);
    expect(poses[poses.length - 1]).toMatchObject({ x: 1.5, y: 0, yaw: 1.0 });
    expect(teleop.latestMapPose()).toMatchObject({ x: 1.5 });
  });

  it("a new point replaces the running trip, which ends canceled", async () => {
    const { teleop, statuses, run } = session();
    const first = await teleop.navigateToPose({ x: 1.5, y: 0 }, SHA);
    const firstDone = teleop.awaitNavigation(first.goalId!);
    run(500);
    const second = await teleop.navigateToPose({ x: 0.2, y: 1.0 }, SHA);
    expect(second).toMatchObject({ ok: true, state: "starting" });
    expect(second.goalId).not.toBe(first.goalId);
    await expect(firstDone).resolves.toMatchObject({
      state: "canceled", active: false, error: "replaced by a new goal" });
    run(2500);
    expect(statuses[statuses.length - 1]).toMatchObject({
      state: "succeeded", goalId: second.goalId, goalPose: { x: 0.2, y: 1.0 } });
  });

  it("a goal replaced before anyone waited on it still answers", async () => {
    const { teleop, run } = session();
    const first = await teleop.navigateToPose({ x: 1.5, y: 0 }, SHA);
    run(200);                                            // the first trip is under way
    const second = await teleop.navigateToPose({ x: 0.2, y: 1.0 }, SHA);
    // Asked only now, after the new trip's reply overwrote the one-slot cache.
    await expect(teleop.awaitNavigation(first.goalId!, { timeoutMs: 50 })).resolves
      .toMatchObject({ state: "canceled", error: "replaced by a new goal" });
    run(3000);
    await expect(teleop.awaitNavigation(second.goalId!)).resolves
      .toMatchObject({ state: "succeeded" });
    await expect(teleop.awaitNavigation(first.goalId!)).resolves
      .toMatchObject({ state: "canceled" });
  });

  it("refuses a point it cannot place, without moving, and records the trip as failed", async () => {
    const { teleop, sent } = session();
    const refused = await teleop.navigateToPose({ x: 1.05, y: 1.0 }, SHA);
    // From idle the robot records the trip as failed under its goal id: never active.
    expect(refused).toMatchObject({ ok: false, active: false, state: "failed",
      goalId: sent[0].goal_id });
    expect(refused.error).toMatch(/too close to an obstacle/);
    await expect(teleop.awaitNavigation(refused.goalId!)).resolves
      .toMatchObject({ state: "failed" });
    const stale = await teleop.navigateToPose({ x: 0, y: 0 }, "b".repeat(64));
    expect(stale).toMatchObject({ ok: false, state: "failed" });
    expect(stale.error).toMatch(/map has changed/);
    const unknown = await teleop.navigateToWaypoint("Nowhere");
    expect(unknown).toMatchObject({ ok: false, state: "failed" });
    expect(unknown.error).toBe("no place named 'Nowhere' exists on the active map");
  });

  it("a redirect sent before the trip is under way is refused: try again", async () => {
    const { teleop, run } = session();
    const first = await teleop.navigateToPose({ x: 1.5, y: 0 }, SHA);
    // No tick yet: the first goal is still on its way to Nav2.
    const tooSoon = await teleop.navigateToPose({ x: 0.2, y: 1.0 }, SHA);
    expect(tooSoon.ok).toBe(false);
    expect(tooSoon.error).toMatch(/just starting; try again/);
    // The reply describes the EARLIER trip, which carries on.
    expect(tooSoon).toMatchObject({ active: true, goalId: first.goalId });
    run(200);
    expect((await teleop.navigateToPose({ x: 0.2, y: 1.0 }, SHA)).ok).toBe(true);
  });

  it("a bad redirect leaves the running trip alone", async () => {
    const { teleop, run } = session();
    const first = await teleop.navigateToPose({ x: 1.5, y: 0 }, SHA);
    run(200);
    const refused = await teleop.navigateToPose({ x: 1.05, y: 1.0 }, SHA);
    expect(refused).toMatchObject({ ok: false, active: true, state: "navigating",
      goalId: first.goalId });
    run(2500);
    await expect(teleop.awaitNavigation(first.goalId!)).resolves
      .toMatchObject({ state: "succeeded" });
  });

  it("is refused while E-stopped, and an E-stop mid-trip cancels it", async () => {
    const { teleop, sim, run, link } = session();
    const started = await teleop.navigateToPose({ x: 1.5, y: 0 }, SHA);
    run(200);
    sim.handleFrame({ type: "command", name: "estop" }, link.clock);
    run(link.clock + 200);
    await expect(teleop.awaitNavigation(started.goalId!)).resolves.toMatchObject({
      state: "canceled", error: "software E-stop activated" });
    const refused = await teleop.navigateToPose({ x: 0.5, y: 0 }, SHA);
    expect(refused).toMatchObject({ ok: false, state: "unavailable",
      error: "software E-stop is active" });
  });

  it("reaching a placed waypoint verifies it", async () => {
    const { teleop, run } = session();
    await teleop.rememberWaypointAt("Sofa", { x: 0.5, y: 0.5, yaw: 0 }, SHA);
    const started = await teleop.navigateToWaypoint("Sofa");
    expect(started.goalPose).toEqual({ x: 0.5, y: 0.5, yaw: 0 });
    run(2000);
    expect((await teleop.listWaypoints()).waypoints![0]).toMatchObject(
      { name: "Sofa", verified: true });
  });
});

describe("the map-pose stream", () => {
  it("validates the rate and needs the map capability", async () => {
    const { teleop } = session();
    await expect(teleop.configureSensorStreams({ poseHz: 6 })).rejects.toThrow(/poseHz/);
    const old = session(["named_navigation", "sensor_streams"]);
    await expect(old.teleop.configureSensorStreams({ poseHz: 1 }))
      .rejects.toThrow(/navigation_map/);
    // LiDAR-only configuration on an older robot is untouched.
    await expect(old.teleop.configureSensorStreams({ lidarHz: 1 }))
      .resolves.toMatchObject({ ok: true });
  });

  it("goes quiet while the robot is not localized, and says so in status", async () => {
    const { teleop, sim, poses, run, link } = session();
    await teleop.configureSensorStreams({ poseHz: 5 });
    run(500);
    expect((await teleop.getSensorStreamStatus()).poseAvailable).toBe(true);
    const count = poses.length;
    sim.localized = false;                               // navigation stopped
    run(link.clock + 1000);
    expect(poses.length).toBe(count);
    expect((await teleop.getSensorStreamStatus()).poseAvailable).toBe(false);
  });

  it("is off until asked for, and stops when set to zero", async () => {
    const { teleop, poses, run } = session();
    run(500);
    expect(poses).toEqual([]);
    await teleop.configureSensorStreams({ poseHz: 2 });
    run(1500);
    const count = poses.length;
    expect(count).toBeGreaterThan(0);
    await teleop.configureSensorStreams({ poseHz: 0 });
    run(2500);
    expect(poses.length).toBe(count);
  });
});
