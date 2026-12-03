// Pure arithmetic for the map view: where the map image sits on the screen (pan and zoom),
// and conversions between screen pixels and map metres. No DOM, so it is unit-tested.

import { mapToPixel, pixelToMap, type NavigationMap } from "@nori/sdk";

type MapGeometry = Pick<NavigationMap, "width" | "height" | "resolution" | "origin">;

/**
 * `scale` screen pixels per image pixel; (`ox`, `oy`) is where the image's top-left would be
 * on screen with no rotation. `rotation` turns the picture about the image's centre, in
 * radians, clockwise on screen. It is a viewing aid only: map coordinates are unaffected.
 */
export interface MapViewport {
  scale: number;
  ox: number;
  oy: number;
  rotation?: number;
}

export const MIN_SCALE = 0.5;
export const MAX_SCALE = 40;

/** The viewport that shows the whole map, centred, with a margin. */
export function fitViewport(
  map: Pick<MapGeometry, "width" | "height">, width: number, height: number, margin = 24,
  rotation = 0,
): MapViewport {
  // The box the turned image occupies.
  const cos = Math.abs(Math.cos(rotation));
  const sin = Math.abs(Math.sin(rotation));
  const across = map.width * cos + map.height * sin;
  const down = map.width * sin + map.height * cos;
  const scale = Math.max(MIN_SCALE, Math.min(
    MAX_SCALE,
    (width - 2 * margin) / across,
    (height - 2 * margin) / down,
  ));
  const view: MapViewport = {
    scale,
    ox: (width - map.width * scale) / 2,
    oy: (height - map.height * scale) / 2,
  };
  if (rotation) view.rotation = rotation;
  return view;
}

/** Where the image's centre is on screen: the point the picture turns about. */
export function viewCentre(
  map: Pick<MapGeometry, "width" | "height">, view: MapViewport,
): { sx: number; sy: number } {
  return {
    sx: view.ox + (map.width * view.scale) / 2,
    sy: view.oy + (map.height * view.scale) / 2,
  };
}

/** A box in image pixels: the part of the image that holds the mapped room. */
export interface PixelRegion { x0: number; y0: number; x1: number; y1: number }

/**
 * The viewport that shows `region` of the image, centred, with a margin. A robot's map image
 * is mostly unexplored space around the room, and the room is rarely in its middle.
 */
export function fitRegion(
  map: Pick<MapGeometry, "width" | "height">, region: PixelRegion,
  width: number, height: number, margin = 24, rotation = 0,
): MapViewport {
  const cos = Math.abs(Math.cos(rotation));
  const sin = Math.abs(Math.sin(rotation));
  const w = Math.max(1, region.x1 - region.x0);
  const h = Math.max(1, region.y1 - region.y0);
  const scale = Math.max(MIN_SCALE, Math.min(
    MAX_SCALE,
    (width - 2 * margin) / (w * cos + h * sin),
    (height - 2 * margin) / (w * sin + h * cos),
  ));
  const view: MapViewport = { scale, ox: 0, oy: 0 };
  if (rotation) view.rotation = rotation;
  const middle = pixelToScreen(map, view, (region.x0 + region.x1) / 2, (region.y0 + region.y1) / 2);
  view.ox = width / 2 - middle.sx;
  view.oy = height / 2 - middle.sy;
  return view;
}

function pixelToScreen(
  map: Pick<MapGeometry, "width" | "height">, view: MapViewport, px: number, py: number,
): { sx: number; sy: number } {
  const rotation = view.rotation ?? 0;
  if (!rotation) return { sx: view.ox + px * view.scale, sy: view.oy + py * view.scale };
  const centre = viewCentre(map, view);
  const dx = (px - map.width / 2) * view.scale;
  const dy = (py - map.height / 2) * view.scale;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  return { sx: centre.sx + dx * cos - dy * sin, sy: centre.sy + dx * sin + dy * cos };
}

function screenToPixel(
  map: Pick<MapGeometry, "width" | "height">, view: MapViewport, sx: number, sy: number,
): { px: number; py: number } {
  const rotation = view.rotation ?? 0;
  if (!rotation) return { px: (sx - view.ox) / view.scale, py: (sy - view.oy) / view.scale };
  const centre = viewCentre(map, view);
  const dx = sx - centre.sx;
  const dy = sy - centre.sy;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  return {
    px: map.width / 2 + (dx * cos + dy * sin) / view.scale,
    py: map.height / 2 + (-dx * sin + dy * cos) / view.scale,
  };
}

/** Turn the picture by `delta` radians, keeping what is under (`sx`, `sy`) where it is. */
export function rotateAt(
  map: Pick<MapGeometry, "width" | "height">, view: MapViewport,
  sx: number, sy: number, delta: number,
): MapViewport {
  const { px, py } = screenToPixel(map, view, sx, sy);
  const rotation = wrapYaw((view.rotation ?? 0) + delta);
  const turned: MapViewport = { ...view, rotation };
  const now = pixelToScreen(map, turned, px, py);
  return { ...turned, ox: view.ox + sx - now.sx, oy: view.oy + sy - now.sy };
}

export function mapToScreen(
  map: MapGeometry, view: MapViewport, x: number, y: number,
): { sx: number; sy: number } {
  const { px, py } = mapToPixel(map, x, y);
  return pixelToScreen(map, view, px, py);
}

export function screenToMap(
  map: MapGeometry, view: MapViewport, sx: number, sy: number,
): { x: number; y: number } {
  const { px, py } = screenToPixel(map, view, sx, sy);
  return pixelToMap(map, px, py);
}

/** Zoom by `factor`, keeping the point under (`sx`, `sy`) where it is. */
export function zoomAt(view: MapViewport, sx: number, sy: number, factor: number): MapViewport {
  const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, view.scale * factor));
  const applied = scale / view.scale;
  return { ...view, scale, ox: sx - (sx - view.ox) * applied, oy: sy - (sy - view.oy) * applied };
}

/**
 * On screen, +y is down but a map heading turns counter-clockwise from +x with y up.
 * Returns the screen-space unit vector for a map yaw, in a view turned by `rotation`.
 */
export function headingOnScreen(yaw: number, rotation = 0): { dx: number; dy: number } {
  if (!rotation) return { dx: Math.cos(yaw), dy: -Math.sin(yaw) };
  return { dx: Math.cos(rotation - yaw), dy: Math.sin(rotation - yaw) };
}

/** The nearest item within `radiusPx` of a screen point, or null. */
export function nearest<T>(
  items: T[], at: (item: T) => { sx: number; sy: number },
  sx: number, sy: number, radiusPx: number,
): T | null {
  let best: T | null = null;
  let bestDistance = radiusPx;
  for (const item of items) {
    const point = at(item);
    const distance = Math.hypot(point.sx - sx, point.sy - sy);
    if (distance <= bestDistance) { best = item; bestDistance = distance; }
  }
  return best;
}

/** "3.4 m" or "45 cm": how far, for a person. */
export function formatDistance(metres: number): string {
  if (!Number.isFinite(metres)) return "";
  return metres < 1 ? `${Math.round(metres * 100)} cm` : `${metres.toFixed(1)} m`;
}

export function wrapYaw(yaw: number): number {
  return Math.atan2(Math.sin(yaw), Math.cos(yaw));
}
