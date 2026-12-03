// The robot's saved map as clients see it (nori-protocol session/navigation_map.json,
// capability `navigation_map`), plus the arithmetic between map metres and image pixels.
//
// The image is an 8-bit greyscale PNG with exactly three values: 0 occupied, 255 free,
// 128 unknown. Row 0 is the TOP of the map (largest y). `origin` is the map-frame position
// of the image's bottom-left corner. x runs right, y runs up, yaw is counter-clockwise
// from +x, all in metres and radians — the same frame every waypoint and goal pose uses.

export const MAP_OCCUPIED = 0;
export const MAP_UNKNOWN = 128;
export const MAP_FREE = 255;

/** A pose on the saved map: metres and radians in the map's frame. */
export interface MapPoint {
  x: number;
  y: number;
  yaw: number;
}

export interface NavigationMap {
  /** Fingerprint of this map; every NavigationStatus carries the active one. */
  mapSha256: string;
  width: number;
  height: number;
  /** Metres per pixel. */
  resolution: number;
  /** Map-frame position of the image's bottom-left corner. */
  origin: { x: number; y: number };
  /** The PNG file's bytes. In a browser: `new Blob([map.png], {type: "image/png"})`. */
  png: Uint8Array;
}

/**
 * Where a map-frame point falls on the image, for DRAWING: fractional pixels from the
 * image's top-left corner (the canvas convention: +x right, +y DOWN). To ask which cell a
 * point is in, use mapToCell(): flooring this is wrong for a point exactly on a grid line.
 */
export function mapToPixel(
  map: Pick<NavigationMap, "height" | "resolution" | "origin">, x: number, y: number,
): { px: number; py: number } {
  return {
    px: (x - map.origin.x) / map.resolution,
    py: map.height - (y - map.origin.y) / map.resolution,
  };
}

/** The map-frame point under a fractional image pixel (the inverse of mapToPixel). */
export function pixelToMap(
  map: Pick<NavigationMap, "height" | "resolution" | "origin">, px: number, py: number,
): { x: number; y: number } {
  return {
    x: map.origin.x + px * map.resolution,
    y: map.origin.y + (map.height - py) * map.resolution,
  };
}

/**
 * The image cell a map-frame point is in, or null off the image.
 *
 * This is the ROBOT's rule: a point exactly on a grid line belongs to the cell above and to
 * the right of it, so the bottom and left edges of the map are on it and the top and right
 * edges are not. `row` counts from the top of the image, like a canvas.
 */
export function mapToCell(
  map: Pick<NavigationMap, "width" | "height" | "resolution" | "origin">,
  x: number, y: number,
): { column: number; row: number } | null {
  if (!(map.resolution > 0) || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  const column = Math.floor((x - map.origin.x) / map.resolution);
  const up = Math.floor((y - map.origin.y) / map.resolution);
  if (column < 0 || up < 0 || column >= map.width || up >= map.height) return null;
  return { column, row: map.height - 1 - up };
}

/** True when a map-frame point lies on the image (by the robot's rule, mapToCell). */
export function mapContains(
  map: Pick<NavigationMap, "width" | "height" | "resolution" | "origin">,
  x: number, y: number,
): boolean {
  return mapToCell(map, x, y) !== null;
}

// The spec's bounds on a map transfer (schema/session/navigation_map.json).
const MAX_CHUNKS = 4096;
const MAX_CHUNK_CHARS = 640;
const MAX_SIDE = 8192;

function decodeBase64(text: string): Uint8Array {
  const binary = globalThis.atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/**
 * Rebuilds one map from its `navigation_map` chunks. The channel is reliable and ordered,
 * but nothing here depends on order: chunks may arrive in any order or twice.
 */
export class MapChunkAssembler {
  private parts: Array<string | undefined> = [];
  private total = 0;
  private count = 0;

  /** How many DIFFERENT chunks have arrived. A repeat does not raise it. */
  get received(): number { return this.count; }
  private meta: Omit<NavigationMap, "png"> | null = null;
  private bytes = 0;

  /**
   * Feed one chunk. Returns the finished map once every chunk has arrived, `null` while
   * more are due, or an Error when the chunks cannot describe one map.
   */
  add(frame: Record<string, unknown>): NavigationMap | null | Error {
    const i = frame.i, n = frame.n, data = frame.data;
    if (typeof i !== "number" || typeof n !== "number" || typeof data !== "string" ||
        !Number.isInteger(i) || !Number.isInteger(n) || n < 1 || n > MAX_CHUNKS ||
        i < 0 || i >= n || data.length < 1 || data.length > MAX_CHUNK_CHARS) {
      return new Error("malformed navigation_map chunk");
    }
    if (this.total && n !== this.total) return new Error("navigation_map chunk count changed");
    this.total = n;
    if (i === 0) {
      const origin = frame.origin as Record<string, unknown> | undefined;
      const side = (value: unknown): value is number =>
        typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_SIDE;
      if (typeof frame.map_sha256 !== "string" || frame.map_sha256.length !== 64 ||
          !side(frame.width) || !side(frame.height) ||
          typeof frame.resolution !== "number" || !(frame.resolution > 0) ||
          !origin || typeof origin.x !== "number" || typeof origin.y !== "number") {
        return new Error("navigation_map chunk 0 lacks the map's size or origin");
      }
      if (frame.format !== undefined && frame.format !== "png") {
        return new Error(`unsupported navigation_map format ${String(frame.format)}`);
      }
      this.meta = {
        mapSha256: frame.map_sha256, width: frame.width, height: frame.height,
        resolution: frame.resolution, origin: { x: origin.x, y: origin.y },
      };
      this.bytes = typeof frame.bytes === "number" ? frame.bytes : 0;
    }
    if (this.parts[i] === undefined) this.count += 1;
    this.parts[i] = data;
    if (this.count < this.total || !this.meta) return null;
    let png: Uint8Array;
    try {
      png = decodeBase64(this.parts.join(""));
    } catch {
      return new Error("navigation_map data is not valid base64");
    }
    if (this.bytes && png.length !== this.bytes) {
      return new Error(`navigation_map rebuilt to ${png.length} bytes, expected ${this.bytes}`);
    }
    return { ...this.meta, png };
  }
}
