import { describe, expect, it } from "vitest";
import { project, toVector, unproject, wholeRadius, type Vector } from "./globe";
import { awayFrom, CLOSEST, dragMap, fitMap, mapLineAt, placeNames, placeNumbers, seenFrom, showsAll, zoomMap, type MapLine } from "./routeMap";

const size = { width: 660, height: 260 };
const line = (key: string, ...places: [number, number][]): MapLine => ({ key, points: places.map(([lat, lon]) => toVector({ lat, lon })) });
// From A to B: straight on, and around the north. They begin and end together.
const straight = line("straight", [54, 0], [54, 2], [54, 4], [54, 6], [54, 8]);
const north = line("north", [54, 0], [55, 1], [57, 3], [57, 5], [55, 7], [54, 8]);
const lines = [straight, north];
const points = lines.flatMap((l) => l.points);
const view = fitMap(points, size);

describe("the view on the small map", () => {
  it("opens on everything, also in a narrow window and for ports close together", () => {
    for (const window of [size, { width: 300, height: 260 }]) {
      expect(showsAll(fitMap(points, window), points, window)).toBe(true);
      const close = line("", [53.2, 5.4], [53.0, 4.8]).points;
      expect(showsAll(fitMap(close, window), close, window)).toBe(true);
      expect(fitMap(close, window).radius).toBeGreaterThan(3400);
    }
  });

  it("uses the window well", () => {
    const [left, right] = [0, 8].map((lon) => project(view, { lat: 54, lon }).x);
    const heights = points.map((p) => seenFrom(view)(p).y);
    expect(Math.max((right - left) / size.width, (Math.max(...heights) - Math.min(...heights)) / size.height)).toBeGreaterThan(0.7);
  });

  it("shows the whole globe when the ports are around it, and stops for one place", () => {
    expect(fitMap(line("", [0, 0], [0, 170], [0, 85]).points, size).radius).toBe(wholeRadius(size));
    expect(fitMap(line("", [10, 10], [10, 10]).points, size).radius).toBe(CLOSEST);
  });

  it("keeps the place under the cursor while zooming, also close by", () => {
    const start = { lat: 53, lon: 5, radius: 3000 };
    const under = unproject(start, 200, -80)!;
    const now = project(zoomMap(start, 3, 200, -80, size), under);
    expect(Math.hypot(now.x - 200, now.y + 80)).toBeLessThan(1);
    expect(zoomMap(start, 100, 0, 0, size).radius).toBe(CLOSEST);
  });

  it("follows a drag close by without zooming", () => {
    const start = { lat: 53, lon: 5, radius: 10_000 };
    const next = dragMap(start, 60, 30, size);
    const now = project(next, start);
    expect(Math.hypot(now.x - 60, now.y - 30)).toBeLessThan(1);
    expect(next.radius).toBe(10_000);
  });
});

describe("the lines on the small map", () => {
  const on = (lat: number, lon: number) => project(view, { lat, lon });

  it("finds the nearest line within reach", () => {
    const [a, b] = [on(54, 4), on(57, 4)];
    expect(mapLineAt(lines, view, a.x, a.y + 5, 9)).toBe("straight");
    expect(mapLineAt(lines, view, b.x, b.y - 5, 9)).toBe("north");
    expect(mapLineAt(lines, view, a.x, a.y + 20, 9)).toBeNull();
  });

  it("gives the first line where they run together", () => {
    const { x, y } = on(54, 0);
    expect(mapLineAt(lines, view, x, y, 9)).toBe("straight");
    expect(mapLineAt([north, straight], view, x, y, 9)).toBe("north");
  });

  it("does not find a line on the far side", () => {
    expect(mapLineAt(lines, { lat: -54, lon: -176, radius: 120 }, 0, 0, 200)).toBeNull();
  });
});

describe("the numbers and names", () => {
  const seen = seenFrom(view);
  const place = (from = view, before: ReadonlyMap<string, Vector> = new Map()) => placeNumbers(lines, from, size, [], before);

  it("puts each number on its own line, away from the other", () => {
    const numbers = place();
    for (const [own, other] of [lines, [north, straight]]) {
      const { x, y } = seen(numbers.get(own.key)!);
      expect(awayFrom(own.points.map(seen), x, y)).toBeLessThan(1);
      expect(awayFrom(other.points.map(seen), x, y)).toBeGreaterThan(25);
    }
  });

  it("leaves them where they are while the globe turns", () => {
    const numbers = place();
    expect(place(dragMap(view, 30, 10, size), numbers)).toEqual(numbers);
  });

  it("moves them along when their place leaves the window, and drops them with the line", () => {
    const close = { lat: 54, lon: 7.5, radius: 9000 };
    const numbers = place(close, place());
    const { x, y } = seenFrom(close)(numbers.get("straight")!);
    expect(Math.abs(x) < 330 && Math.abs(y) < 130).toBe(true);
    expect(place({ lat: 0, lon: 90, radius: 3000 }).size).toBe(0);
  });

  it("does not put a number on what is there already", () => {
    const { x, y } = seen(place().get("straight")!);
    const moved = seen(placeNumbers(lines, view, size, [{ x, y, w: 60, h: 60 }], new Map()).get("straight")!);
    expect(Math.abs(moved.x - x)).toBeGreaterThan(40);
  });

  it("writes the names next to the lines, not over them", () => {
    const ports = [straight.points[0], straight.points[4]].map((p, i) => ({ name: `Port ${i}`, spot: seen(p) }));
    for (const { box } of placeNames(ports, lines, view, size, [])) {
      expect(lines.every((l) => awayFrom(l.points.map(seen), box.x, box.y) > 9)).toBe(true);
    }
  });
});
