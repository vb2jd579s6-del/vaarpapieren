/** What the small map with the possible routes shows, and where things go on it. */

import { dragBy, limitView, MAX_RADIUS, project, turned, turnTo, unproject, wholeRadius, type LatLon, type Size, type Vector, type View } from "./globe";

/** Further in than the globe goes without a downloaded map: ports can be close together, and here the coast is all there is to see. */
export const CLOSEST = 14_000;
/** Pixels between the routes and the edge of the window when it opens. */
const ROOM = 34;
/** A number is this wide. */
export const NUMBER = 22;

export interface MapLine {
  key: string;
  points: Vector[];
}

export interface Spot {
  /** Pixels from the middle of the globe, y down. */
  x: number;
  y: number;
  /** Below 0 on the far side. */
  front: number;
}

/** Around its middle. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const unit = ([x, y, z]: Vector): Vector => {
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
};

const placeOf = ([x, y, z]: Vector): LatLon => ({ lat: (Math.asin(Math.max(-1, Math.min(1, y))) * 180) / Math.PI, lon: (Math.atan2(x, z) * 180) / Math.PI });

/** Tells where points are in the window; for many at once. */
export function seenFrom(view: View): (point: Vector) => Spot {
  const turn = turnTo(view);
  return (point) => {
    const [x, y, front] = turned(turn, point);
    return { x: x * view.radius, y: -y * view.radius, front };
  };
}

const limited = (view: View, size: Size): View => ({ ...limitView(view, size), radius: Math.max(wholeRadius(size), Math.min(CLOSEST, view.radius)) });

/** Like dragBy, also closer in. */
export function dragMap(view: View, dx: number, dy: number, size: Size): View {
  const radius = Math.min(MAX_RADIUS, view.radius);
  const part = radius / view.radius;
  return { ...dragBy({ ...view, radius }, dx * part, dy * part, size), radius: view.radius };
}

/** Like zoomAt, also closer in. */
export function zoomMap(view: View, factor: number, px: number, py: number, size: Size): View {
  const under = unproject(view, px, py);
  let next = limited({ ...view, radius: view.radius * factor }, size);
  for (let i = 0; under && i < 4; i++) {
    const now = project(next, under);
    if (now.front <= 0) break;
    next = dragMap(next, px - now.x, py - now.y, size);
  }
  return next;
}

/** The view on all these points together, as large as the window allows; the whole globe when they are spread too far around it. */
export function fitMap(points: Vector[], size: Size): View {
  // The middle of the smallest circle around them: a line with more points does not pull it its way.
  let middle = unit(points.reduce<Vector>(([a, b, c], [x, y, z]) => [a + x, b + y, c + z], [0, 0, 0]));
  const near = (p: Vector) => p[0] * middle[0] + p[1] * middle[1] + p[2] * middle[2];
  for (let i = 2; i < 60; i++) {
    const far = points.reduce((a, b) => (near(b) < near(a) ? b : a));
    middle = unit([middle[0] + (far[0] - middle[0]) / i, middle[1] + (far[1] - middle[1]) / i, middle[2] + (far[2] - middle[2]) / i]);
  }
  let view: View = { ...placeOf(middle), radius: wholeRadius(size) };
  if (Math.min(...points.map(near)) < 0.2) return limited(view, size);
  for (let i = 0; i < 4; i++) {
    const spots = points.map(seenFrom({ ...view, radius: 1 }));
    const [xs, ys] = [spots.map((s) => s.x), spots.map((s) => s.y)];
    const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const radius = Math.min((size.width - 2 * ROOM) / Math.max(1e-9, right - left), (size.height - 2 * ROOM) / Math.max(1e-9, bottom - top));
    view = limited({ ...(unproject({ ...view, radius: 1 }, (left + right) / 2, (top + bottom) / 2) ?? view), radius }, size);
  }
  return view;
}

const inside = (spot: Spot, size: Size, margin: number) => spot.front > 0 && Math.abs(spot.x) <= size.width / 2 - margin && Math.abs(spot.y) <= size.height / 2 - margin;

/** Whether all of it is in the window. */
export const showsAll = (view: View, points: Vector[], size: Size): boolean => points.map(seenFrom(view)).every((spot) => inside(spot, size, 8));

/** Pieces of a line, without the far side. */
function* pieces(spots: Spot[]): Generator<readonly [a: Spot, b: Spot, index: number]> {
  for (let i = 1; i < spots.length; i++) if (spots[i - 1].front > 0 && spots[i].front > 0) yield [spots[i - 1], spots[i], i];
}

/** Pixels from x, y to the line. */
export function awayFrom(spots: Spot[], x: number, y: number): number {
  let nearest = Infinity;
  for (const [a, b] of pieces(spots)) {
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const part = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    nearest = Math.min(nearest, Math.hypot(a.x + dx * part - x, a.y + dy * part - y));
  }
  return nearest;
}

/** The line within `reach` pixels of x, y; where they run together, the first one given. */
export function mapLineAt(lines: MapLine[], view: View, x: number, y: number, reach: number): string | null {
  const seen = seenFrom(view);
  let [found, nearest] = [null as string | null, reach];
  for (const { key, points } of lines) {
    const away = awayFrom(points.map(seen), x, y);
    // Lines that lie this close look like one.
    if (away < nearest - (found === null ? 0 : 1)) [found, nearest] = [key, away];
  }
  return found;
}

/** Points on the part of a line that is in the window, about evenly spread. */
function alongLine(points: Vector[], spots: Spot[], size: Size): { at: Vector; spot: Spot }[] {
  const all: { at: Vector; spot: Spot }[] = [];
  for (const [a, b, i] of pieces(spots)) {
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    // Far closer by, a piece can be many times the window.
    const steps = Math.max(1, Math.min(200, Math.ceil(length / 8)));
    for (let s = 0; s < steps; s++) {
      const f = (s + 0.5) / steps;
      const spot = { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, front: 1 };
      if (inside(spot, size, NUMBER / 2 + 3)) all.push({ at: unit([0, 1, 2].map((k) => points[i - 1][k] + (points[i][k] - points[i - 1][k]) * f) as unknown as Vector), spot });
    }
  }
  const step = Math.max(1, Math.floor(all.length / 60));
  return all.filter((_, i) => i % step === 0);
}

const touches = (a: Box, b: Box) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.y - b.y) < (a.h + b.h) / 2;

/** From here on, lines lie well apart. */
const APART = 40;

/**
 * Where the number of each line goes: on the line, where the others are far away, clear of `taken`.
 * It keeps its place of `before` as long as that will do, so it does not jump about while the globe
 * turns. A line outside the window gets none.
 */
export function placeNumbers(lines: MapLine[], view: View, size: Size, taken: Box[], before: ReadonlyMap<string, Vector>): Map<string, Vector> {
  const seen = seenFrom(view);
  const drawn = lines.map(({ key, points }) => ({ key, points, spots: points.map(seen) }));
  const boxes = [...taken];
  const numbers = new Map<string, Vector>();
  const boxAt = ({ x, y }: Spot): Box => ({ x, y, w: NUMBER + 4, h: NUMBER + 4 });
  const apart = (key: string, { x, y }: Spot) => Math.min(APART, ...drawn.filter((d) => d.key !== key).map((d) => awayFrom(d.spots, x, y)));
  for (const { key, points, spots } of drawn) {
    const kept = before.get(key);
    const spot = kept && seen(kept);
    let best = spot && inside(spot, size, NUMBER / 2) && awayFrom(spots, spot.x, spot.y) < 3 && apart(key, spot) >= NUMBER / 2 && !boxes.some((b) => touches(b, boxAt(spot))) ? kept : null;
    if (!best) {
      const places = alongLine(points, spots, size);
      let most = -Infinity;
      places.forEach((place, i) => {
        const fromMiddle = Math.abs((i + 0.5) / places.length - 0.5);
        const score = apart(key, place.spot) - 20 * fromMiddle - (boxes.some((b) => touches(b, boxAt(place.spot))) ? 100 : 0);
        if (score > most) [best, most] = [place.at, score];
      });
    }
    if (!best) continue;
    numbers.set(key, best);
    boxes.push(boxAt(seen(best)));
  }
  return numbers;
}

export type Side = "below" | "above" | "right" | "left";
/** Names longer than this are cut off. */
export const NAME_WIDTH = 150;

/** On which side of each port its name covers the least. */
export function placeNames(ports: { name: string; spot: Spot }[], lines: MapLine[], view: View, size: Size, taken: Box[]): { side: Side; box: Box }[] {
  const seen = seenFrom(view);
  const spots = lines.map((line) => line.points.map(seen));
  const boxes = [...taken, ...ports.map(({ spot }) => ({ x: spot.x, y: spot.y, w: 14, h: 14 }))];
  return ports.map(({ name, spot }) => {
    const w = Math.min(NAME_WIDTH, name.length * 8 + 6);
    const sides: [Side, number, number][] = [["below", 0, 18], ["above", 0, -18], ["right", w / 2 + 9, 0], ["left", -w / 2 - 9, 0]];
    const options = sides.map(([side, dx, dy]) => {
      const box = { x: spot.x + dx, y: spot.y + dy, w, h: 18 };
      const out = Math.abs(box.x) + w / 2 > size.width / 2 || Math.abs(box.y) + 9 > size.height / 2;
      const crossed = [-w / 2, -w / 4, 0, w / 4, w / 2].filter((across) => spots.some((line) => awayFrom(line, box.x + across, box.y) < 9)).length;
      return { side, box, cost: (out ? 20 : 0) + (boxes.some((b) => touches(b, box)) ? 10 : 0) + crossed };
    });
    const best = options.reduce((a, b) => (b.cost < a.cost ? b : a));
    boxes.push(best.box);
    return best;
  });
}
