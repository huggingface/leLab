// The mock robot's saved map: a 4 m x 3 m room at 5 cm per pixel, with outer walls, a
// cabinet in the middle and a corner the robot never saw. The PNG below is exactly what
// simMapCell() describes (0 occupied, 255 free, 128 unknown; row 0 is the top), so the
// double can check placements against the same room a client draws.
//
// Regenerate the PNG if simMapCell() changes: 8-bit greyscale, one filter-0 scanline per row.

export const SIM_MAP_WIDTH = 80;
export const SIM_MAP_HEIGHT = 60;
export const SIM_MAP_RESOLUTION = 0.05;
export const SIM_MAP_ORIGIN = { x: -1.0, y: -0.5 };
export const SIM_MAP_PNG_BYTES = 118;
export const SIM_MAP_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAFAAAAA8CAAAAADUTGJQAAAAPUlEQVR42u3VoQ0AIBAEwSudzkHgPkE9BDNbwNhNmo1SMnsBgcAvYClA4Dtw/wMIBAKBQBsFAoFA4OEVN1trrt9iARWNgwAAAABJRU5ErkJggg==";

/** The value of image pixel (column, row); row 0 is the top. Off the image: unknown. */
export function simMapCell(column: number, row: number): 0 | 128 | 255 {
  if (column < 0 || row < 0 || column >= SIM_MAP_WIDTH || row >= SIM_MAP_HEIGHT) return 128;
  if (column >= 64 && row < 12) return 128;
  if (column === 0 || column === SIM_MAP_WIDTH - 1 || row === 0 || row === SIM_MAP_HEIGHT - 1) return 0;
  if (column >= 38 && column <= 43 && row >= 20 && row <= 39) return 0;
  return 255;
}
