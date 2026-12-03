// NORI: Additive file. The robot's saved map: where it is, the places it knows, and
// "drive here". Talks to the robot only through RemoteTeleop (capabilities
// navigation_map and navigation_goal_pose), so it runs unchanged against the mock.
//
// The robot decides what a point is worth. It may move a point a short way to keep
// clear of obstacles (the reply says so) or refuse it; this view reports what the
// robot answered and never guesses.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  MAP_FREE, MAP_OCCUPIED, supportsCapability,
  type MapPose, type NavigationMap, type NavigationStatus, type RemoteTeleop,
  type WaypointSummary,
} from "@nori/sdk";
import { cn } from "@/lib/utils";
import {
  fitRegion, fitViewport, formatDistance, headingOnScreen, mapToScreen, nearest, rotateAt, screenToMap,
  viewCentre, wrapYaw, zoomAt, type MapViewport, type PixelRegion,
} from "./mapViewMath";

const EYEBROW = "font-mono text-[11px] uppercase tracking-[0.18em] text-nori-hb06a1c";
const CARD = "rounded-md border border-nori-h14131a/10 bg-nori-hfffdf7 p-3";
const BUTTON =
  "rounded-md border border-nori-h14131a/15 bg-nori-hfffdf7 px-2.5 py-1 font-mono text-[11px] " +
  "text-nori-h14131a hover:bg-nori-hebe8db disabled:cursor-not-allowed disabled:opacity-40";
const PRIMARY =
  "rounded-md border border-nori-hb06a1c bg-nori-hb06a1c px-2.5 py-1 font-mono text-[11px] " +
  "text-nori-hfffdf7 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40";
const INPUT =
  "w-full rounded-md border border-nori-h14131a/15 bg-nori-hfffdf7 px-2 py-1 text-[13px] " +
  "text-nori-h14131a outline-none focus:border-nori-hd98b3d";

const HIT_RADIUS_PX = 14;
const DRAG_THRESHOLD_PX = 4;
const POSE_STALE_MS = 3000;
const HEADING_STEP = Math.PI / 12;             // 15 degrees

type Notice = { kind: "info" | "error"; text: string } | null;
type Pin = { x: number; y: number; yaw: number | null };
type Confirm = { kind: "point" } | { kind: "place"; name: string } | { kind: "delete"; name: string };

const TRIP_WORDS: Record<string, string> = {
  preparing: "Getting ready",
  starting: "Starting",
  navigating: "Driving",
  canceling: "Stopping",
  succeeded: "Arrived",
  canceled: "Stopped",
  aborted: "Could not get there",
  failed: "Did not start",
  unavailable: "Navigation unavailable",
};

// The robot's reasons arrive as lower-case clauses; show them as sentences.
function sentence(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return trimmed;
  const capitalised = trimmed[0].toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(capitalised) ? capitalised : `${capitalised}.`;
}

function cssColor(element: HTMLElement, name: string, alpha = 1): string {
  const value = getComputedStyle(element).getPropertyValue(name).trim();
  return value ? `hsl(${value} / ${alpha})` : `rgba(20, 19, 26, ${alpha})`;
}

interface PaintedMap {
  canvas: HTMLCanvasElement;
  /** Canvas pixels per map cell. */
  detail: number;
  /** The part of the image the robot has mapped (image pixels). */
  region: PixelRegion;
  mapSha256: string;
}

// The robot sends three grey levels, one per 5 cm cell. Draw the mapped cells as dots in the
// page's own colours: floor dots overlap into one soft shape, wall dots stay distinct. Cells
// the robot never saw are left clear, so the room is shown without the empty image around it.
async function paintMap(map: NavigationMap, host: HTMLElement): Promise<PaintedMap> {
  const bytes = new Uint8Array(map.png);          // a copy with a plain ArrayBuffer
  const bitmap = await createImageBitmap(new Blob([bytes.buffer], { type: "image/png" }));
  const source = document.createElement("canvas");
  source.width = map.width;
  source.height = map.height;
  const reader = source.getContext("2d", { willReadFrequently: true })!;
  reader.drawImage(bitmap, 0, 0);
  const cells = reader.getImageData(0, 0, map.width, map.height).data;

  const detail = Math.max(2, Math.min(8, Math.floor(4096 / Math.max(map.width, map.height))));
  const canvas = document.createElement("canvas");
  canvas.width = map.width * detail;
  canvas.height = map.height * detail;
  const g = canvas.getContext("2d")!;
  const style = getComputedStyle(host);
  const colour = (name: string, fallback: string) =>
    `hsl(${style.getPropertyValue(name).trim() || fallback})`;

  const region = { x0: map.width, y0: map.height, x1: 0, y1: 0 };
  const dots = (value: number, radius: number, fill: string) => {
    g.fillStyle = fill;
    g.beginPath();
    for (let row = 0; row < map.height; row += 1) {
      for (let column = 0; column < map.width; column += 1) {
        if (cells[(row * map.width + column) * 4] !== value) continue;
        const x = (column + 0.5) * detail;
        const y = (row + 0.5) * detail;
        g.moveTo(x + radius, y);
        g.arc(x, y, radius, 0, 2 * Math.PI);
        if (column < region.x0) region.x0 = column;
        if (row < region.y0) region.y0 = row;
        if (column + 1 > region.x1) region.x1 = column + 1;
        if (row + 1 > region.y1) region.y1 = row + 1;
      }
    }
    g.fill();
  };
  // 0.75 of a cell covers the gap between four neighbours, so the floor has no holes.
  dots(MAP_FREE, 0.75 * detail, colour("--nori-hfffdf7", "45 100% 98%"));
  // A soft tan grey: walls should read as structure, not shout over the places and the robot.
  dots(MAP_OCCUPIED, 0.5 * detail, colour("--nori-ha39887", "36 13% 58%"));
  if (region.x1 <= region.x0 || region.y1 <= region.y0) {
    Object.assign(region, { x0: 0, y0: 0, x1: map.width, y1: map.height });   // nothing mapped
  }
  return { canvas, detail, region, mapSha256: map.mapSha256 };
}

// The green of the Nori logo (public/nori-logo.png), for the robot marker.
const LOGO_GREEN = "rgb(150, 189, 60)";
const LOGO_GREEN_SOFT = "rgba(150, 189, 60, 0.22)";
const ROTATION_KEY = "nori.map.rotation.";

function loadRotation(mapSha256: string): number {
  try {
    const value = Number(window.localStorage.getItem(ROTATION_KEY + mapSha256));
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;   // storage blocked: the view just starts unturned
  }
}

function saveRotation(mapSha256: string, rotation: number): void {
  try {
    if (rotation) window.localStorage.setItem(ROTATION_KEY + mapSha256, String(rotation));
    else window.localStorage.removeItem(ROTATION_KEY + mapSha256);
  } catch { /* storage blocked: the turn lasts for this visit */ }
}

export interface NavigationMapViewProps {
  teleop: RemoteTeleop | null;
  /** The control channel is open. */
  connected: boolean;
  /** The latest navigation status (RemoteTeleop's onNavigationStatus). */
  navigation: NavigationStatus | null;
  /** The latest map pose (RemoteTeleop's onMapPose). */
  pose: MapPose | null;
  className?: string;
}

export function NavigationMapView({
  teleop, connected, navigation, pose, className,
}: NavigationMapViewProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [map, setMap] = useState<NavigationMap | null>(null);
  const [painted, setPainted] = useState<PaintedMap | null>(null);
  const [mapProblem, setMapProblem] = useState("");
  const [places, setPlaces] = useState<WaypointSummary[]>([]);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [view, setView] = useState<MapViewport | null>(null);
  const [pin, setPin] = useState<Pin | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [dragging, setDragging] = useState<{ name: string; x: number; y: number } | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const [newName, setNewName] = useState("");
  const [renameTo, setRenameTo] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const gesture = useRef<{
    sx: number; sy: number; moved: boolean; place: string | null;
    view: MapViewport;
    /** Turning the view (Shift or the right button), not panning. */
    turn: boolean;
  } | null>(null);
  const dialRef = useRef<HTMLDivElement>(null);
  const dialDrag = useRef<{ angle: number; view: MapViewport } | null>(null);

  // "Connected" is the media link, which is up about a second before the control channel.
  // Requests sent in that gap go nowhere, so wait for the robot's hello (it arrives on the
  // control channel) before asking for anything. It also says what the robot can do.
  const [greeted, setGreeted] = useState(false);
  useEffect(() => {
    setGreeted(false);
    if (!teleop || !connected) return;
    const check = () => {
      if (teleop.robotInfo() === null) return false;
      setGreeted(true);
      return true;
    };
    if (check()) return;
    const timer = setInterval(() => { if (check()) clearInterval(timer); }, 200);
    return () => clearInterval(timer);
  }, [teleop, connected]);

  const info = teleop?.robotInfo() ?? null;
  const hasMap = connected && supportsCapability(info, "navigation_map") !== false;
  const canDrive = supportsCapability(info, "navigation_goal_pose") !== false;
  const sha = map?.mapSha256 ?? "";
  const selectedPlace = useMemo(
    () => places.find((place) => place.name === selected) ?? null, [places, selected]);

  // ---- data ---------------------------------------------------------------------------

  const refreshPlaces = useCallback(async () => {
    if (!teleop) return;
    try {
      const listed = await teleop.listWaypoints();
      if (listed.ok && listed.waypoints) setPlaces(listed.waypoints);
    } catch { /* the robot has no named navigation */ }
  }, [teleop]);

  const loadMap = useCallback(async () => {
    if (!teleop) return;
    setMapProblem("");
    try {
      const result = await teleop.getNavigationMap();
      if (result.ok && result.map) {
        setMap(result.map);
      } else {
        setMapProblem(result.unreachable
          ? "The robot did not send its map. Check the connection and try again."
          : result.error || "The robot has no map to show.");
      }
    } catch (error) {
      setMapProblem((error as Error).message);
    }
  }, [teleop]);

  useEffect(() => {
    if (!hasMap || !greeted || !teleop) return;
    void loadMap();
    void refreshPlaces();
    // Where the robot is: twice a second is plenty for a marker on a map.
    teleop.configureSensorStreams({ poseHz: 2 }).catch(() => {});
    return () => { teleop.configureSensorStreams({ poseHz: 0 }).catch(() => {}); };
  }, [hasMap, greeted, teleop, loadMap, refreshPlaces]);

  // The robot switched maps: what is on screen is no longer what it navigates on.
  useEffect(() => {
    if (map && navigation?.mapSha256 && navigation.mapSha256 !== map.mapSha256) {
      setPin(null); setSelected(null);
      void loadMap(); void refreshPlaces();
    }
  }, [navigation?.mapSha256, map, loadMap, refreshPlaces]);

  // A trip that ends can have verified the place it went to.
  const tripState = navigation?.state;
  useEffect(() => {
    if (tripState === "succeeded") void refreshPlaces();
  }, [tripState, navigation?.goalId, refreshPlaces]);

  useEffect(() => {
    if (!map || !boxRef.current) return;
    let alive = true;
    void paintMap(map, boxRef.current).then((done) => { if (alive) setPainted(done); });
    return () => { alive = false; };
  }, [map]);

  // ---- layout -------------------------------------------------------------------------

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const observer = new ResizeObserver(() => {
      setSize({ width: box.clientWidth, height: box.clientHeight });
    });
    observer.observe(box);
    setSize({ width: box.clientWidth, height: box.clientHeight });
    return () => observer.disconnect();
  }, []);

  // Fit the mapped room, not the whole image: most of the image is unexplored space.
  const fitted = (rotation: number): MapViewport => (
    painted && map && painted.mapSha256 === map.mapSha256
      ? fitRegion(map, painted.region, size.width, size.height, undefined, rotation)
      : fitViewport(map!, size.width, size.height, undefined, rotation));

  const fit = useCallback(() => {
    if (map && size.width && size.height) setView((v) => fitted(v?.rotation ?? 0));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, painted, size.width, size.height]);

  // Turning the picture is for the viewer only (the robot never hears of it), and is kept
  // per map in this browser: a new map has new axes, so an old turn would mean nothing.
  const dialAngle = (event: React.PointerEvent) => {
    const rect = dialRef.current!.getBoundingClientRect();
    return Math.atan2(
      event.clientY - (rect.top + rect.height / 2), event.clientX - (rect.left + rect.width / 2));
  };
  const onDialDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!view) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dialDrag.current = { angle: dialAngle(event), view };
  };
  const onDialMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = dialDrag.current;
    if (!start || !map) return;
    setView(rotateAt(
      map, start.view, size.width / 2, size.height / 2, dialAngle(event) - start.angle));
  };
  const onDialUp = () => {
    if (dialDrag.current && map && view) saveRotation(map.mapSha256, view.rotation ?? 0);
    dialDrag.current = null;
  };

  const resetTurn = useCallback(() => {
    if (!map) return;
    saveRotation(map.mapSha256, 0);
    setView(fitted(0));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, painted, size.width, size.height]);

  // Show the whole map once per map, as soon as the box has a size. After that the view
  // is the user's: a resize or a refresh of the places must not undo their pan and zoom.
  const fittedFor = useRef("");
  useEffect(() => {
    if (!map || !size.width || !size.height || fittedFor.current === map.mapSha256) return;
    if (painted?.mapSha256 !== map.mapSha256) return;       // wait to know where the room is
    fittedFor.current = map.mapSha256;
    setView(fitted(loadRotation(map.mapSha256)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, painted, size.width, size.height]);

  // The robot marker greys out when its pose is old: tick so that happens without a new pose.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const poseOnThisMap = pose && pose.mapSha256 === sha ? pose : null;
  const poseStale = poseOnThisMap ? now - poseOnThisMap.receivedAtMs > POSE_STALE_MS : false;
  const tripActive = Boolean(navigation?.active);
  const goal = navigation?.goalPose && (tripActive || tripState === "succeeded")
    ? navigation.goalPose : null;

  // ---- drawing ------------------------------------------------------------------------

  useEffect(() => {
    const canvas = canvasRef.current;
    const box = boxRef.current;
    if (!canvas || !box || !size.width || !size.height) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(size.width * ratio);
    canvas.height = Math.round(size.height * ratio);
    const g = canvas.getContext("2d")!;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, size.width, size.height);
    if (!map || !view || !painted) return;

    const ink = cssColor(box, "--nori-h14131a");
    const accent = cssColor(box, "--nori-hb06a1c");
    const paper = cssColor(box, "--nori-hfffdf7");
    const green = LOGO_GREEN;
    const muted = cssColor(box, "--nori-h857b6b");
    const at = (x: number, y: number) => mapToScreen(map, view, x, y);

    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = "high";
    const turn = view.rotation ?? 0;
    const centre = viewCentre(map, view);
    const wide = map.width * view.scale;
    const tall = map.height * view.scale;
    g.save();
    g.translate(centre.sx, centre.sy);
    g.rotate(turn);
    g.drawImage(painted.canvas, -wide / 2, -tall / 2, wide, tall);
    g.restore();

    // A one-metre scale bar.
    const metre = view.scale / map.resolution;
    g.fillStyle = ink;
    g.fillRect(12, size.height - 14, metre, 2);
    g.font = "11px ui-monospace, SFMono-Regular, Menlo, monospace";
    g.textBaseline = "bottom";
    g.fillText("1 m", 12, size.height - 18);

    const arrow = (sx: number, sy: number, yaw: number, length: number, colour: string) => {
      const { dx, dy } = headingOnScreen(yaw, turn);
      g.strokeStyle = colour; g.lineWidth = 2; g.lineCap = "round";
      g.beginPath(); g.moveTo(sx, sy); g.lineTo(sx + dx * length, sy + dy * length); g.stroke();
    };

    // The trip: a dashed line from the robot to where it is headed.
    if (goal) {
      const target = at(goal.x, goal.y);
      if (poseOnThisMap && tripActive) {
        const from = at(poseOnThisMap.x, poseOnThisMap.y);
        g.setLineDash([6, 5]); g.strokeStyle = accent; g.lineWidth = 1.5;
        g.beginPath(); g.moveTo(from.sx, from.sy); g.lineTo(target.sx, target.sy); g.stroke();
        g.setLineDash([]);
      }
      g.strokeStyle = accent; g.lineWidth = 2;
      g.beginPath(); g.arc(target.sx, target.sy, 9, 0, 2 * Math.PI); g.stroke();
      g.beginPath();
      g.moveTo(target.sx - 13, target.sy); g.lineTo(target.sx + 13, target.sy);
      g.moveTo(target.sx, target.sy - 13); g.lineTo(target.sx, target.sy + 13);
      g.stroke();
    }

    // Places. A place the robot has reached is filled; one only set on the map is hollow.
    for (const place of places) {
      if (!place.pose) continue;
      const moving = dragging?.name === place.name ? dragging : null;
      const { sx, sy } = at(moving?.x ?? place.pose.x, moving?.y ?? place.pose.y);
      const chosen = place.name === selected;
      arrow(sx, sy, place.pose.yaw, 15, chosen ? accent : ink);
      g.beginPath(); g.arc(sx, sy, chosen ? 7 : 5.5, 0, 2 * Math.PI);
      g.fillStyle = place.verified ? (chosen ? accent : ink) : paper;
      g.fill();
      g.strokeStyle = chosen ? accent : ink; g.lineWidth = 2; g.stroke();
      g.fillStyle = ink; g.textBaseline = "middle";
      g.font = `${chosen ? "600 " : ""}12px ui-sans-serif, system-ui, sans-serif`;
      g.fillText(place.name, sx + 11, sy - 11);
    }

    // The point the user clicked.
    if (pin) {
      const { sx, sy } = at(pin.x, pin.y);
      if (pin.yaw !== null) arrow(sx, sy, pin.yaw, 18, accent);
      g.fillStyle = accent;
      g.beginPath(); g.arc(sx, sy, 5, 0, 2 * Math.PI); g.fill();
      g.strokeStyle = paper; g.lineWidth = 2; g.stroke();
    }

    // The robot: a wedge pointing the way it faces. Grey when its pose is old.
    if (poseOnThisMap) {
      const { sx, sy } = at(poseOnThisMap.x, poseOnThisMap.y);
      const { dx, dy } = headingOnScreen(poseOnThisMap.yaw, turn);
      const colour = poseStale ? muted : green;
      // A soft disc the size of the robot, so it reads at any zoom and over a marker.
      const body = Math.max(14, (0.28 / map.resolution) * view.scale);
      g.fillStyle = poseStale ? cssColor(box, "--nori-h857b6b", 0.18) : LOGO_GREEN_SOFT;
      g.beginPath(); g.arc(sx, sy, body, 0, 2 * Math.PI); g.fill();
      g.fillStyle = colour; g.strokeStyle = paper; g.lineWidth = 2;
      g.beginPath();
      g.moveTo(sx + dx * 15, sy + dy * 15);
      g.lineTo(sx - dx * 10 - dy * 10, sy - dy * 10 + dx * 10);
      g.lineTo(sx - dx * 4, sy - dy * 4);
      g.lineTo(sx - dx * 10 + dy * 10, sy - dy * 10 - dx * 10);
      g.closePath(); g.fill(); g.stroke();
    }
  }, [map, view, painted, size, places, pin, selected, dragging, poseOnThisMap, poseStale,
    goal, tripActive]);

  // ---- pointer ------------------------------------------------------------------------

  const local = (event: { clientX: number; clientY: number }) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { sx: event.clientX - rect.left, sy: event.clientY - rect.top };
  };

  const placeUnder = (sx: number, sy: number) => {
    if (!map || !view) return null;
    return nearest(
      places.filter((place) => place.pose),
      (place) => mapToScreen(map, view, place.pose!.x, place.pose!.y),
      sx, sy, HIT_RADIUS_PX,
    );
  };

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!map || !view || (event.button !== 0 && event.button !== 2)) return;
    const { sx, sy } = local(event);
    event.currentTarget.setPointerCapture(event.pointerId);
    const turn = event.shiftKey || event.button === 2;
    gesture.current = {
      sx, sy, moved: false, view, turn,
      place: turn ? null : placeUnder(sx, sy)?.name ?? null,
    };
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const start = gesture.current;
    if (!start || !map) return;
    const { sx, sy } = local(event);
    if (!start.moved && Math.hypot(sx - start.sx, sy - start.sy) < DRAG_THRESHOLD_PX) return;
    start.moved = true;
    if (start.turn) {
      // Turn about the middle of the view by the angle the pointer has swept around it.
      const cx = size.width / 2;
      const cy = size.height / 2;
      const swept = Math.atan2(sy - cy, sx - cx) - Math.atan2(start.sy - cy, start.sx - cx);
      setView(rotateAt(map, start.view, cx, cy, swept));
    } else if (start.place) {
      const point = screenToMap(map, start.view, sx, sy);
      setDragging({ name: start.place, x: point.x, y: point.y });
    } else {
      setView({ ...start.view, ox: start.view.ox + sx - start.sx, oy: start.view.oy + sy - start.sy });
    }
  };

  const onPointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const start = gesture.current;
    gesture.current = null;
    if (!start || !map || !view) return;
    const { sx, sy } = local(event);
    if (start.turn) {
      if (start.moved) saveRotation(map.mapSha256, view.rotation ?? 0);
      return;
    }
    if (start.moved) {
      if (start.place && dragging) void movePlace(dragging.name, dragging.x, dragging.y);
      setDragging(null);
      return;
    }
    setConfirm(null); setRenameTo(null);
    if (start.place) {
      setSelected(start.place); setPin(null);
      return;
    }
    const point = screenToMap(map, view, sx, sy);
    setSelected(null);
    setPin({ x: point.x, y: point.y, yaw: null });
    setNewName("");
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      setView((current) => current && zoomAt(
        current, event.clientX - rect.left, event.clientY - rect.top,
        Math.exp(-event.deltaY * 0.0015)));
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, []);

  // ---- talking to the robot -----------------------------------------------------------

  // What the robot answered, in the user's terms. A pose the robot moved is not an error.
  const report = (reply: NavigationStatus, done: string) => {
    if (reply.unreachable) {
      setNotice({ kind: "error",
        text: "No answer from the robot. It may still have acted on this." });
    } else if (!reply.ok) {
      setNotice({ kind: "error", text: sentence(reply.error || "The robot refused") });
    } else if (reply.adjusted) {
      setNotice({ kind: "info", text: `${done} The robot ${reply.note}.` });
    } else {
      setNotice({ kind: "info", text: done });
    }
    return reply.ok && !reply.unreachable;
  };

  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try { await work(); }
    catch (error) { setNotice({ kind: "error", text: (error as Error).message }); }
    finally { setBusy(false); }
  };

  const drive = (target: Confirm) => run(async () => {
    if (!teleop) return;
    const reply = target.kind === "place"
      ? await teleop.navigateToWaypoint(target.name)
      : await teleop.navigateToPose(
        { x: pin!.x, y: pin!.y, ...(pin!.yaw !== null ? { yaw: pin!.yaw } : {}) }, sha);
    setConfirm(null);
    const started = report(reply, reply.state === "preparing"
      ? "Getting ready. This can take a few minutes before the robot moves."
      : "On its way.");
    if (started && target.kind === "point") setPin(null);
  });

  const cancelTrip = () => run(async () => {
    if (!teleop) return;
    report(await teleop.cancelNavigation(), "Stopping.");
  });

  const savePin = () => run(async () => {
    if (!teleop || !pin) return;
    const name = newName.trim();
    const reply = await teleop.rememberWaypointAt(
      name, { x: pin.x, y: pin.y, yaw: pin.yaw ?? 0 }, sha);
    if (report(reply, reply.replaced ? `Replaced "${name}".` : `Saved "${name}".`)) {
      setPin(null); setSelected(reply.waypoint?.name ?? name);
      await refreshPlaces();
    }
  });

  const movePlace = (name: string, x: number, y: number, yaw?: number) => run(async () => {
    const place = places.find((item) => item.name === name);
    if (!teleop || !place?.pose) return;
    const reply = await teleop.moveWaypoint(
      name, { x, y, yaw: yaw ?? place.pose.yaw }, sha,
      { expectedSavedAtUnix: place.savedAtUnix });
    report(reply, yaw === undefined ? `Moved "${name}".` : `Turned "${name}".`);
    await refreshPlaces();
  });

  const renamePlace = () => run(async () => {
    if (!teleop || !selectedPlace || renameTo === null) return;
    const reply = await teleop.renameWaypoint(selectedPlace.name, renameTo.trim(), sha,
      { expectedSavedAtUnix: selectedPlace.savedAtUnix });
    if (report(reply, `Renamed to "${renameTo.trim()}".`)) {
      setSelected(reply.waypoint?.name ?? renameTo.trim());
      setRenameTo(null);
    }
    await refreshPlaces();
  });

  const deletePlace = (name: string) => run(async () => {
    const place = places.find((item) => item.name === name);
    if (!teleop || !place) return;
    const reply = await teleop.deleteWaypoint(name, { expectedSavedAtUnix: place.savedAtUnix });
    setConfirm(null);
    if (report(reply, `Deleted "${name}".`)) setSelected(null);
    await refreshPlaces();
  });

  // ---- render -------------------------------------------------------------------------

  const tripLine = () => {
    if (!navigation || navigation.state === "idle") return "No trip";
    const words = TRIP_WORDS[navigation.state] ?? navigation.state;
    const where = navigation.name ? ` to ${navigation.name}` : tripActive ? " to a point" : "";
    const far = tripActive && navigation.distanceRemainingM !== undefined
      && navigation.state === "navigating"
      ? `, ${formatDistance(navigation.distanceRemainingM)} to go` : "";
    return `${words}${where}${far}`;
  };

  const headingButtons = (yaw: number, set: (next: number) => void) => (
    <div className="flex items-center gap-1.5">
      <span className="text-[12px] text-nori-h857b6b">Facing</span>
      <button className={BUTTON} disabled={busy} title="Turn left 15 degrees"
        onClick={() => set(wrapYaw(yaw + HEADING_STEP))}>↺</button>
      <button className={BUTTON} disabled={busy} title="Turn right 15 degrees"
        onClick={() => set(wrapYaw(yaw - HEADING_STEP))}>↻</button>
      <span className="font-mono text-[11px] text-nori-h857b6b">
        {Math.round((yaw * 180) / Math.PI)}°
      </span>
    </div>
  );

  if (!connected) {
    return (
      <div className={cn(CARD, "text-[13px] text-nori-h857b6b", className)}>
        Connect to a robot to see its map.
      </div>
    );
  }
  if (!hasMap) {
    return (
      <div className={cn(CARD, "text-[13px] text-nori-h857b6b", className)}>
        This robot's software does not share its map yet.
      </div>
    );
  }

  return (
    <div className={cn("flex min-h-0 flex-col gap-3 lg:flex-row", className)}>
      <div ref={boxRef}
        className="relative min-h-[320px] min-w-0 flex-1 overflow-hidden rounded-md border border-nori-h14131a/10 bg-nori-hf3f1e8">
        <canvas ref={canvasRef}
          className="absolute inset-0 h-full w-full touch-none cursor-crosshair"
          onPointerDown={onPointerDown} onPointerMove={onPointerMove}
          onPointerUp={onPointerUp} onPointerCancel={() => { gesture.current = null; setDragging(null); }}
          onContextMenu={(event) => event.preventDefault()} />
        {!map && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-[13px] text-nori-h857b6b">
            <span>{mapProblem || "Loading the map…"}</span>
            {mapProblem && <button className={BUTTON} onClick={() => void loadMap()}>Try again</button>}
          </div>
        )}
        {map && (
          <div className="absolute right-2 top-2 flex gap-1">
            <button className={BUTTON} title="Zoom in"
              onClick={() => setView((v) => v && zoomAt(v, size.width / 2, size.height / 2, 1.4))}>+</button>
            <button className={BUTTON} title="Zoom out"
              onClick={() => setView((v) => v && zoomAt(v, size.width / 2, size.height / 2, 1 / 1.4))}>−</button>
            <button className={BUTTON} title="Show the whole map" onClick={fit}>Fit</button>
            {Boolean(view?.rotation) && (
              <button className={BUTTON} title="Put the view back the way the map was made"
                onClick={resetTurn}>Unturn</button>
            )}
          </div>
        )}
        {map && view && (
          <div ref={dialRef}
            title="Drag around this dial to turn the view. Double-click to put it back. The robot is not affected."
            className="absolute bottom-2 right-2 h-12 w-12 cursor-grab touch-none select-none rounded-full border border-nori-h14131a/20 bg-nori-hfffdf7/90 active:cursor-grabbing"
            onPointerDown={onDialDown} onPointerMove={onDialMove}
            onPointerUp={onDialUp} onPointerCancel={onDialUp}
            onDoubleClick={resetTurn}>
            {/* The needle points the way the map's own "up" now faces. */}
            <div className="absolute inset-0"
              style={{ transform: `rotate(${view.rotation ?? 0}rad)` }}>
              <div className="absolute left-1/2 top-1 h-4 w-0.5 -translate-x-1/2 rounded bg-nori-hb06a1c" />
              <div className="absolute left-1/2 top-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-nori-h14131a/60" />
            </div>
          </div>
        )}
        {map && !poseOnThisMap && (
          <div className="absolute left-2 top-2 rounded-md bg-nori-hfffdf7/90 px-2 py-1 text-[12px] text-nori-h857b6b">
            The robot is not on the map yet. It appears once navigation is running.
          </div>
        )}
        {map && poseOnThisMap && poseStale && (
          <div className="absolute left-2 top-2 rounded-md bg-nori-hfffdf7/90 px-2 py-1 text-[12px] text-nori-h857b6b">
            Last known position. The robot is not reporting where it is.
          </div>
        )}
      </div>

      <div className="flex w-full shrink-0 flex-col gap-3 overflow-y-auto lg:w-72">
        <div className={CARD}>
          <p className={EYEBROW}>// trip</p>
          <p className="mt-1 text-[14px] font-medium">{tripLine()}</p>
          {navigation?.state === "preparing" && (
            <p className="mt-1 text-[12px] text-nori-h857b6b">
              The robot is starting navigation and finding itself on the map. This can take a
              few minutes.
            </p>
          )}
          {!tripActive && navigation?.error && navigation.state !== "idle"
            && sentence(navigation.error) !== notice?.text && (
            <p className="mt-1 text-[12px] text-nori-h857b6b">{sentence(navigation.error)}</p>
          )}
          {tripActive && (
            <button className={cn(BUTTON, "mt-2")} disabled={busy} onClick={cancelTrip}>
              Stop
            </button>
          )}
        </div>

        {notice && (
          <div role="status" className={cn(CARD, "text-[13px]",
            notice.kind === "error" && "border-nori-hb06a1c/60")}>
            <div className="flex items-start justify-between gap-2">
              <span>{notice.text}</span>
              <button className="text-nori-h857b6b" aria-label="Dismiss"
                onClick={() => setNotice(null)}>×</button>
            </div>
          </div>
        )}

        {pin && (
          <div className={CARD}>
            <p className={EYEBROW}>// this point</p>
            <p className="mt-1 font-mono text-[11px] text-nori-h857b6b">
              {pin.x.toFixed(2)}, {pin.y.toFixed(2)} m
            </p>
            {confirm?.kind === "point" ? (
              <div className="mt-2">
                <p className="text-[13px]">Drive the robot to this point?</p>
                <div className="mt-2 flex gap-1.5">
                  <button className={PRIMARY} disabled={busy} onClick={() => drive(confirm)}>
                    {tripActive ? "Redirect" : "Drive"}
                  </button>
                  <button className={BUTTON} onClick={() => setConfirm(null)}>Cancel</button>
                </div>
              </div>
            ) : (
              <>
                {canDrive && (
                  <button className={cn(PRIMARY, "mt-2")} disabled={busy}
                    onClick={() => setConfirm({ kind: "point" })}>Drive here</button>
                )}
                <div className="mt-3 border-t border-nori-h14131a/10 pt-3">
                  <p className="text-[12px] text-nori-h857b6b">Or save it as a place</p>
                  <input className={cn(INPUT, "mt-1.5")} placeholder="Name, for example Sofa"
                    value={newName} maxLength={100} onChange={(e) => setNewName(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter" && newName.trim()) savePin(); }} />
                  <div className="mt-2">
                    {headingButtons(pin.yaw ?? 0, (yaw) => setPin({ ...pin, yaw }))}
                  </div>
                  <button className={cn(BUTTON, "mt-2")} disabled={busy || !newName.trim()}
                    onClick={savePin}>Save place</button>
                </div>
              </>
            )}
          </div>
        )}

        {selectedPlace && (
          <div className={CARD}>
            <p className={EYEBROW}>// place</p>
            {renameTo === null ? (
              <p className="mt-1 text-[14px] font-medium">{selectedPlace.name}</p>
            ) : (
              <input className={cn(INPUT, "mt-1")} autoFocus value={renameTo} maxLength={100}
                onChange={(e) => setRenameTo(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && renameTo.trim()) renamePlace();
                  if (e.key === "Escape") setRenameTo(null);
                }} />
            )}
            <p className="mt-0.5 text-[12px] text-nori-h857b6b">
              {selectedPlace.verified
                ? "The robot has been here."
                : "Set on the map. The robot has not been here yet."}
            </p>
            {confirm?.kind === "place" ? (
              <div className="mt-2">
                <p className="text-[13px]">Drive the robot to {selectedPlace.name}?</p>
                <div className="mt-2 flex gap-1.5">
                  <button className={PRIMARY} disabled={busy} onClick={() => drive(confirm)}>
                    {tripActive ? "Redirect" : "Drive"}
                  </button>
                  <button className={BUTTON} onClick={() => setConfirm(null)}>Cancel</button>
                </div>
              </div>
            ) : confirm?.kind === "delete" ? (
              <div className="mt-2">
                <p className="text-[13px]">Delete {selectedPlace.name}? This cannot be undone.</p>
                <div className="mt-2 flex gap-1.5">
                  <button className={PRIMARY} disabled={busy}
                    onClick={() => deletePlace(selectedPlace.name)}>Delete</button>
                  <button className={BUTTON} onClick={() => setConfirm(null)}>Cancel</button>
                </div>
              </div>
            ) : renameTo !== null ? (
              <div className="mt-2 flex gap-1.5">
                <button className={PRIMARY} disabled={busy || !renameTo.trim()}
                  onClick={renamePlace}>Save name</button>
                <button className={BUTTON} onClick={() => setRenameTo(null)}>Cancel</button>
              </div>
            ) : (
              <>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <button className={PRIMARY} disabled={busy}
                    onClick={() => setConfirm({ kind: "place", name: selectedPlace.name })}>
                    Drive here
                  </button>
                  <button className={BUTTON} disabled={busy}
                    onClick={() => setRenameTo(selectedPlace.name)}>Rename</button>
                  <button className={BUTTON} disabled={busy}
                    onClick={() => setConfirm({ kind: "delete", name: selectedPlace.name })}>
                    Delete
                  </button>
                </div>
                {selectedPlace.pose && (
                  <div className="mt-2">
                    {headingButtons(selectedPlace.pose.yaw, (yaw) =>
                      movePlace(selectedPlace.name, selectedPlace.pose!.x,
                        selectedPlace.pose!.y, yaw))}
                  </div>
                )}
                <p className="mt-2 text-[12px] text-nori-h857b6b">
                  Drag its marker on the map to move it.
                </p>
              </>
            )}
          </div>
        )}

        <div className={CARD}>
          <p className={EYEBROW}>// places</p>
          {places.length === 0 ? (
            <p className="mt-1 text-[13px] text-nori-h857b6b">
              No places yet. Click the map to add one.
            </p>
          ) : (
            <ul className="mt-1.5 flex flex-col">
              {places.map((place) => (
                <li key={place.name}>
                  <button
                    className={cn(
                      "flex w-full items-center justify-between rounded px-1.5 py-1 text-left text-[13px] hover:bg-nori-hebe8db",
                      place.name === selected && "bg-nori-hebe8db font-medium")}
                    onClick={() => { setSelected(place.name); setPin(null); setConfirm(null); setRenameTo(null); }}>
                    <span className="truncate">{place.name}</span>
                    <span className="ml-2 shrink-0 font-mono text-[10px] text-nori-h857b6b">
                      {place.verified ? "visited" : "new"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {!pin && !selectedPlace && map && (
          <p className="px-1 text-[12px] text-nori-h857b6b">
            Click the map to pick a point. Drag to pan, scroll to zoom. To turn the view, drag
            the dial or hold Shift and drag.
          </p>
        )}
      </div>
    </div>
  );
}

export default NavigationMapView;
