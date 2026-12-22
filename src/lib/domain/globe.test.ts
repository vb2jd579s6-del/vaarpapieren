import { describe, expect, it } from "vitest";
import data from "../../assets/land.json";
import {
  circleRing, contains, CONTINENT_RADIUS, distance, dragBy, fitView, limitView, MAX_RADIUS, project, sightOf, tilesAround, toShape, traceRing, traceShapes, turnTo, unproject,
  wholeRadius, zoomAt, type LatLon, type Pen, type View,
} from "./globe";

const size = { width: 1200, height: 700 };
const land = data.land.map((rings) => toShape(rings, data.units));

/** Collects what is drawn and tells whether a pixel would be filled by the even-odd rule. */
class Drawing implements Pen {
  private rings: number[][] = [];
  moveTo = (x: number, y: number) => void this.rings.push([x, y]);
  lineTo = (x: number, y: number) => void this.rings[this.rings.length - 1].push(x, y);
  filled(x: number, y: number): boolean {
    let inside = false;
    for (const p of this.rings) {
      for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
        if (p[i + 1] > y !== p[j + 1] > y && x < ((p[j] - p[i]) * (y - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) inside = !inside;
      }
    }
    return inside;
  }
}

describe("globe", () => {
  const view: View = { lat: 40, lon: 10, radius: 300 };

  it("puts the middle in the middle, north up and east right, and knows the far side", () => {
    expect(project(view, view)).toMatchObject({ x: expect.closeTo(0), y: expect.closeTo(0), front: expect.closeTo(1) });
    expect(project(view, { lat: 60, lon: 10 }).y).toBeLessThan(0);
    expect(project(view, { lat: 40, lon: 30 }).x).toBeGreaterThan(0);
    expect(project(view, { lat: -40, lon: -170 }).front).toBeCloseTo(-1);
  });
  it("finds the place under a pixel again", () => {
    for (const place of [{ lat: 52, lon: 4 }, { lat: -10, lon: 60 }, { lat: 70, lon: -60 }]) {
      const at = project(view, place);
      expect(unproject(view, at.x, at.y)).toMatchObject({ lat: expect.closeTo(place.lat, 5), lon: expect.closeTo(place.lon, 5) });
    }
    expect(unproject(view, 299, 299)).toBeNull();
  });
  it("turns along with a drag, across the date line, and never upside down", () => {
    expect(dragBy({ lat: 0, lon: 0, radius: 400 }, 40, 0, size).lon).toBeLessThan(0);
    expect(dragBy({ lat: 0, lon: 0, radius: 400 }, 0, 40, size).lat).toBeGreaterThan(0);
    expect(dragBy({ lat: 0, lon: 179, radius: 400 }, -40, 0, size).lon).toBeLessThan(-170);
    expect(dragBy(view, 0, 5000, size).lat).toBe(80);
  });
  it("zooms around the cursor and stays within limits", () => {
    const from = { lat: 40, lon: 10, radius: 600 };
    const under = unproject(from, 150, -80)!;
    const next = zoomAt(from, 2, 150, -80, size);
    expect(next.radius).toBe(1200);
    expect(project(next, under).x).toBeCloseTo(150, 0);
    expect(project(next, under).y).toBeCloseTo(-80, 0);
    expect(zoomAt(from, 100, 0, 0, size).radius).toBe(MAX_RADIUS);
    expect(zoomAt(from, 0.01, 0, 0, size).radius).toBe(wholeRadius(size));
  });
  it("shows ports together, also around the date line, or the first when they are all around", () => {
    const pacific = [{ lat: 35, lon: 160 }, { lat: 37, lon: -150 }];
    const both = fitView(pacific, size);
    for (const p of pacific) {
      const at = project(both, p);
      expect(at.front).toBeGreaterThan(0);
      expect(Math.hypot(at.x, at.y)).toBeLessThan(size.height / 2);
    }
    expect(fitView([{ lat: 52, lon: 4 }], size).radius).toBe(CONTINENT_RADIUS);
    expect(fitView([{ lat: 52, lon: 4 }, { lat: -52, lon: -176 }], size)).toMatchObject({ lat: 52, lon: 4, radius: wholeRadius(size) });
    expect(fitView([], size).radius).toBe(wholeRadius(size));
  });
});

describe("land on the globe", () => {
  it("knows land from sea", () => {
    const isLand = (lat: number, lon: number) => land.some((s) => contains(s, { lat, lon }));
    expect([isLand(48, 10), isLand(-25, 135), isLand(-80, 0), isLand(65, 100)]).toEqual([true, true, true, true]);
    expect([isLand(40, -40), isLand(0, -150), isLand(56, 3), isLand(42, 50)]).toEqual([false, false, false, false]);
  });

  // Also with land right behind the globe (Spain behind New Zealand, China behind Argentina).
  it.each([[25, 5], [-40, 176], [-35, -65], [80, 0], [-80, 120], [0, -160], [10, 100]])("draws exactly what is land, seen from %i, %i", (lat, lon) => {
    const view = limitView({ lat, lon, radius: 1 }, size);
    const drawing = new Drawing();
    const invert = traceShapes(drawing, land, view, sightOf(view, size));
    let wrong = 0;
    for (let i = 0; i < 200; i++) {
      // Spread evenly over the disc, but not on the very edge.
      const r = Math.sqrt((i + 0.5) / 200) * view.radius * 0.97;
      const [x, y] = [r * Math.cos(i * 2.39996), r * Math.sin(i * 2.39996)];
      const expected = land.some((s) => contains(s, unproject(view, x, y)!));
      if (drawing.filled(x, y) !== invert !== expected) wrong++;
    }
    expect(wrong).toBeLessThanOrEqual(2); // on a coastline, where points were left out
  });

  it("draws the same when zoomed in, without the polygons out of sight", () => {
    const view: View = { lat: 52, lon: 5, radius: 3000 };
    const all = new Drawing();
    const invert = traceShapes(all, land, view, sightOf(view, size));
    let wrong = 0;
    for (let x = -580; x <= 580; x += 83) {
      for (let y = -340; y <= 340; y += 61) {
        const expected = land.some((s) => contains(s, unproject(view, x, y)!));
        if (all.filled(x, y) !== invert !== expected) wrong++;
      }
    }
    expect(wrong).toBeLessThanOrEqual(2);
  });
});

describe("circle around a port", () => {
  const rotterdam: LatLon = { lat: 51.9, lon: 4.48 };
  it("is round in the middle and stays on the globe at the edge", () => {
    const points: number[] = [];
    const pen: Pen = { moveTo: (x, y) => void points.push(Math.hypot(x, y)), lineTo: (x, y) => void points.push(Math.hypot(x, y)) };
    traceRing(pen, circleRing(rotterdam, 0.05), turnTo(rotterdam), 1000);
    for (const r of points) expect(r).toBeCloseTo(Math.sin(0.05) * 1000, 1);
    points.length = 0;
    traceRing(pen, circleRing(rotterdam, 0.2), turnTo({ lat: 0, lon: 95 }), 1000);
    for (const r of points) expect(r).toBeLessThanOrEqual(1000.01);
  });
  it("needs the tiles it touches, across the date line too", () => {
    expect(tilesAround(rotterdam, 0.01, 5)).toEqual([{ x: 16, y: 10 }]);
    expect(tilesAround({ lat: 0, lon: 179.9 }, 0.02, 3).map((t) => t.x)).toEqual(expect.arrayContaining([7, 0]));
    for (const t of tilesAround({ lat: -77.8, lon: 166 }, 0.1, 5)) expect(t.y).toBeLessThan(32);
    expect(distance(rotterdam, rotterdam)).toBeCloseTo(0);
  });
});
