import { describe, expect, it } from "vitest";
import {
  fitRegion, fitViewport, formatDistance, headingOnScreen, mapToScreen, nearest, rotateAt, screenToMap,
  zoomAt,
} from "./mapViewMath";

const MAP = { width: 80, height: 60, resolution: 0.05, origin: { x: -1, y: -0.5 } };

describe("map view arithmetic", () => {
  it("fits the whole map in the box, centred", () => {
    const view = fitViewport(MAP, 848, 648, 24);
    expect(view.scale).toBe(10);
    expect(view.ox).toBe(24);
    expect(view.oy).toBe(24);
    const wide = fitViewport(MAP, 2000, 648, 24);
    expect(wide.scale).toBe(10);                       // limited by the height
    expect(wide.ox).toBe((2000 - 800) / 2);
  });

  it("round-trips between the screen and the map, with y up on the map", () => {
    const view = { scale: 10, ox: 24, oy: 24 };
    expect(mapToScreen(MAP, view, -1, -0.5)).toEqual({ sx: 24, sy: 624 });   // bottom-left
    expect(mapToScreen(MAP, view, 3, 2.5)).toEqual({ sx: 824, sy: 24 });     // top-right
    const { sx, sy } = mapToScreen(MAP, view, 1.234, 0.777);
    const back = screenToMap(MAP, view, sx, sy);
    expect(back.x).toBeCloseTo(1.234);
    expect(back.y).toBeCloseTo(0.777);
  });

  it("zooms about the cursor and stays within its limits", () => {
    const view = { scale: 10, ox: 24, oy: 24 };
    const before = screenToMap(MAP, view, 300, 200);
    const zoomed = zoomAt(view, 300, 200, 2);
    const after = screenToMap(MAP, zoomed, 300, 200);
    expect(zoomed.scale).toBe(20);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
    expect(zoomAt(view, 0, 0, 1000).scale).toBe(40);
    expect(zoomAt(view, 0, 0, 0.0001).scale).toBe(0.5);
  });

  it("draws a heading the right way up", () => {
    expect(headingOnScreen(0)).toEqual({ dx: 1, dy: -0 });
    const up = headingOnScreen(Math.PI / 2);            // +y on the map is UP the screen
    expect(up.dx).toBeCloseTo(0);
    expect(up.dy).toBeCloseTo(-1);
  });

  it("picks the nearest marker within reach, and words distances for people", () => {
    const points = [{ id: "a", sx: 10, sy: 10 }, { id: "b", sx: 30, sy: 10 }];
    expect(nearest(points, (p) => p, 27, 12, 12)?.id).toBe("b");
    expect(nearest(points, (p) => p, 100, 100, 12)).toBeNull();
    expect(formatDistance(3.44)).toBe("3.4 m");
    expect(formatDistance(0.456)).toBe("46 cm");
  });
});

describe("a turned view", () => {
  const view = fitViewport(MAP, 848, 648, 24);

  it("round-trips points through a turn", () => {
    const turned = rotateAt(MAP, view, 300, 200, Math.PI / 5);
    const { sx, sy } = mapToScreen(MAP, turned, 1.234, 0.777);
    const back = screenToMap(MAP, turned, sx, sy);
    expect(back.x).toBeCloseTo(1.234, 9);
    expect(back.y).toBeCloseTo(0.777, 9);
  });

  it("keeps the point it turns about where it was", () => {
    const before = screenToMap(MAP, view, 300, 200);
    const after = screenToMap(MAP, rotateAt(MAP, view, 300, 200, 1.1), 300, 200);
    expect(after.x).toBeCloseTo(before.x, 9);
    expect(after.y).toBeCloseTo(before.y, 9);
  });

  it("turns the picture clockwise for a positive angle", () => {
    // A quarter turn about the screen centre: what was to the right is now below.
    const centre = screenToMap(MAP, view, 424, 324);
    const turned = rotateAt(MAP, view, 424, 324, Math.PI / 2);
    const point = mapToScreen(MAP, turned, centre.x + 1, centre.y);
    expect(point.sx).toBeCloseTo(424, 6);
    expect(point.sy).toBeGreaterThan(324);
    const heading = headingOnScreen(0, Math.PI / 2);
    expect(heading.dx).toBeCloseTo(0, 9);
    expect(heading.dy).toBeCloseTo(1, 9);
  });

  it("keeps the turn through a zoom and fits the turned picture", () => {
    const turned = rotateAt(MAP, view, 424, 324, Math.PI / 2);
    expect(zoomAt(turned, 100, 100, 2).rotation).toBeCloseTo(Math.PI / 2, 9);
    const fitted = fitViewport(MAP, 848, 648, 24, Math.PI / 2);
    for (const [x, y] of [[-1, -0.5], [3, 2.5], [-1, 2.5], [3, -0.5]]) {
      const { sx, sy } = mapToScreen(MAP, fitted, x, y);
      expect(sx).toBeGreaterThanOrEqual(24 - 1e-6);
      expect(sx).toBeLessThanOrEqual(824 + 1e-6);
      expect(sy).toBeGreaterThanOrEqual(24 - 1e-6);
      expect(sy).toBeLessThanOrEqual(624 + 1e-6);
    }
  });
});

describe("fitting the mapped part of the image", () => {
  const region = { x0: 10, y0: 30, x1: 30, y1: 40 };       // off-centre in the 80 x 60 image

  it("centres the region, turned or not", () => {
    for (const rotation of [0, 0.7, Math.PI / 2]) {
      const view = fitRegion(MAP, region, 848, 648, 24, rotation);
      // The region's middle, pixel (20, 35), is map (0, 0.75).
      const { sx, sy } = mapToScreen(MAP, view, 0, 0.75);
      expect(sx).toBeCloseTo(424, 6);
      expect(sy).toBeCloseTo(324, 6);
    }
  });

  it("fills the view with the region, not the whole image", () => {
    const view = fitRegion(MAP, region, 848, 648, 24);
    expect(view.scale).toBe(40);                            // 20 px wide: capped at the maximum
    const loose = fitRegion(MAP, { x0: 0, y0: 0, x1: 80, y1: 60 }, 848, 648, 24);
    expect(loose).toEqual(fitViewport(MAP, 848, 648, 24));
  });
});
