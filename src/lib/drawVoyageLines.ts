/** Draws the lines of the voyages on a globe, and tells which line is at a spot. */

import { turned, turnTo, type Vector, type View } from "./domain/globe";
import { pointAt } from "./domain/routes";
import type { VoyageLine } from "./domain/voyageLines";
import { vectorsOf } from "./domain/voyageRoute";

export interface DrawnLine {
  key: string;
  points: Vector[];
  /** Where the arrows go, each with the ends of the piece it is on. */
  arrows: { at: Vector; before: Vector; after: Vector }[];
  /** Kept to starboard, next to the line of the way back. */
  aside: boolean;
  dashed: boolean;
  light: boolean;
  /** In pixels. */
  width: number;
}

/** Asked for by the user: at these parts of the length. */
const ARROWS = [0.35, 0.7];

const [THINNEST, THICKER, THICKEST] = [1.5, 0.5, 5];

/** Costly for a long line: do it once per line, not per frame. */
export function drawnLine(line: VoyageLine): DrawnLine {
  const points = vectorsOf(line.points);
  return {
    key: line.key,
    points,
    arrows: ARROWS.map((part) => pointAt(points, part)),
    aside: line.both,
    dashed: line.open,
    light: line.sailed === 0,
    width: Math.min(THICKEST, THINNEST + THICKER * Math.max(0, line.sailed - 1)),
  };
}

const COURSE = "#ee8bd6";
const EDGE = "rgba(6, 20, 23, 0.55)";
/** Pixels of dark edge on each side. */
const EDGE_WIDTH = 1;
/** On a shorter line, in pixels, arrows would cover it. */
const ROOM_FOR_ARROWS = 34;
/** Pixels between the middle and a line with one back next to it, whatever their widths. */
const APART = 2.75;
/** Points closer together than this many pixels are drawn as one. */
const FINEST = 1;
/** The course at a point is taken over this many pixels on both sides, so a line that is kept aside has no kinks. */
const SMOOTH = 6;
/** Arrows and ships closer to the edge of the globe than this are left out: they would stick out. */
const NEAR_EDGE = 0.05;

interface Spot {
  x: number;
  y: number;
  /** Which point of the line this is; in between two points it is a fraction. */
  i: number;
}

const between = (a: Spot, b: Spot, part: number): Spot => ({ x: a.x + (b.x - a.x) * part, y: a.y + (b.y - a.y) * part, i: a.i + (b.i - a.i) * part });
const apart = (a: Spot, b: Spot) => Math.hypot(b.x - a.x, b.y - a.y);

/** The stretches of the line on the near side of the globe, in pixels from its middle, not kept aside yet. */
function inSight({ points }: DrawnLine, view: View): Spot[][] {
  const turn = turnTo(view);
  const runs: Spot[][] = [];
  let run: Spot[] | null = null;
  points.forEach((point, i) => {
    const [x, y, front] = turned(turn, point);
    if (front <= 0) {
      run = null;
      return;
    }
    const spot = { x: x * view.radius, y: -y * view.radius, i };
    if (!run) runs.push((run = [spot]));
    else if (apart(run[run.length - 1], spot) >= FINEST) run.push(spot);
    // The end stays exactly in the port.
    else if (i === points.length - 1) run[run.length === 1 ? 1 : run.length - 1] = spot;
  });
  return runs.filter((r) => r.length > 1);
}

/** Moves a stretch to starboard, less near the ports, where the lines meet. */
function keptAside(run: Spot[], { points, width }: DrawnLine): Spot[] {
  const full = width / 2 + APART;
  const taper = 3 * full;
  const [start, end] = [run[0].i === 0 ? run[0] : null, run[run.length - 1].i === points.length - 1 ? run[run.length - 1] : null];
  // On a long first or last piece the line would only be fully aside at the far end.
  const spots = [...run];
  if (start && apart(run[0], run[1]) > taper) spots.splice(1, 0, between(run[0], run[1], taper / apart(run[0], run[1])));
  if (end) {
    const last = spots[spots.length - 2];
    if (apart(end, last) > taper) spots.splice(-1, 0, between(end, last, taper / apart(end, last)));
  }
  return spots.map((spot, n) => {
    let [a, b] = [n, n];
    while (a > 0 && apart(spots[a], spot) < SMOOTH) a--;
    while (b < spots.length - 1 && apart(spot, spots[b]) < SMOOTH) b++;
    const [behind, ahead] = [apart(spots[a], spot) || 1, apart(spot, spots[b]) || 1];
    const dx = (spot.x - spots[a].x) / behind + (spots[b].x - spot.x) / ahead;
    const dy = (spot.y - spots[a].y) / behind + (spots[b].y - spot.y) / ahead;
    const room = Math.min(start ? apart(start, spot) : Infinity, end ? apart(end, spot) : Infinity);
    const off = Math.min(full, room / 3) / (Math.hypot(dx, dy) || 1);
    return { x: spot.x - dy * off, y: spot.y + dx * off, i: spot.i };
  });
}

/** The stretches as they are drawn. */
const placed = (line: DrawnLine, view: View): Spot[][] => (line.aside ? inSight(line, view).map((run) => keptAside(run, line)) : inSight(line, view));

/** This many pixels further along the stretch, or back when below 0, from `from` between spot n and the next; no further than its end. */
function further(run: Spot[], n: number, from: Spot, pixels: number): Spot {
  const step = Math.sign(pixels);
  let [at, left] = [from, Math.abs(pixels)];
  for (let k = step > 0 ? n + 1 : n; k >= 0 && k < run.length; k += step) {
    const piece = apart(at, run[k]);
    if (piece >= left) return between(at, run[k], left / (piece || 1));
    left -= piece;
    at = run[k];
  }
  return at;
}

/** Where a point of the line is drawn and the course there, as an angle, taken over `reach` pixels on both sides; null on the far side. */
function onLine(line: DrawnLine, runs: Spot[][], { at, before, after }: DrawnLine["arrows"][number], view: View, reach: number): { x: number; y: number; course: number } | null {
  if (turned(turnTo(view), at)[2] <= NEAR_EDGE) return null;
  const long = (p: Vector) => Math.hypot(p[0] - before[0], p[1] - before[1], p[2] - before[2]);
  const i = line.points.indexOf(before) + Math.min(1, long(at) / (long(after) || 1));
  for (const run of runs) {
    const n = run.findIndex((spot, k) => k < run.length - 1 && spot.i <= i && run[k + 1].i >= i);
    if (n < 0) continue;
    const spot = between(run[n], run[n + 1], (i - run[n].i) / (run[n + 1].i - run[n].i || 1));
    const [a, b] = [further(run, n, spot, -reach), further(run, n, spot, reach)];
    return { x: spot.x, y: spot.y, course: Math.atan2(b.y - a.y, b.x - a.x) };
  }
  return null;
}

/** Turns pixels ahead and to starboard of a spot into x and y. */
const aboard = ({ x, y, course }: { x: number; y: number; course: number }) => {
  const [cos, sin] = [Math.cos(course), Math.sin(course)];
  return (ahead: number, starboard: number) => [x + ahead * cos - starboard * sin, y + ahead * sin + starboard * cos] as const;
};

/** Pixels between the spots that are remembered of a dashed line, and so how close another has to be to count as the same. */
const CELL = 3;
/** What sticks out from under another line for fewer pixels than this is only a speck. */
const SPECK = 12;

/** Where dashed lines were drawn. Possible routes share most of their way: dashes over dashes would make that part look solid. */
class Covered {
  private readonly cells = new Set<number>();
  /** `reach` is how far from the middle anything can be in the window, in pixels. */
  constructor(private readonly reach: number) {}
  private static cell = (x: number, y: number) => Math.round(x / CELL) * 65536 + Math.round(y / CELL);
  has({ x, y }: { x: number; y: number }): boolean {
    if (Math.abs(x) > this.reach || Math.abs(y) > this.reach) return false;
    for (let dx = -CELL; dx <= CELL; dx += CELL) for (let dy = -CELL; dy <= CELL; dy += CELL) if (this.cells.has(Covered.cell(x + dx, y + dy))) return true;
    return false;
  }
  add(run: Spot[]) {
    for (const { x, y } of this.along(run)) if (Math.abs(x) <= this.reach && Math.abs(y) <= this.reach) this.cells.add(Covered.cell(x, y));
  }
  /** The parts of a stretch that are not on another line. */
  rest(run: Spot[]): Spot[][] {
    if (this.cells.size === 0) return [run];
    const parts: Spot[][] = [];
    let part: Spot[] | null = null;
    let [last, whole] = [run[0], true];
    for (const spot of this.along(run)) {
      if (this.has(spot)) {
        part?.push(spot);
        [part, whole] = [null, false];
      } else if (!part) parts.push((part = spot === last ? [spot] : [last, spot]));
      else if (Number.isInteger(spot.i) || spot === run[run.length - 1]) part.push(spot);
      last = spot;
    }
    return whole ? [run] : parts.filter((spots) => lengthOf(spots) >= SPECK);
  }
  private *along(run: Spot[]): Generator<Spot> {
    yield run[0];
    for (let k = 1; k < run.length; k++) {
      const steps = Math.ceil(apart(run[k - 1], run[k]) / CELL);
      for (let s = 1; s < steps; s++) yield between(run[k - 1], run[k], s / steps);
      yield run[k];
    }
  }
}

const lengthOf = (run: Spot[]) => run.reduce((sum, spot, k) => (k === 0 ? 0 : sum + apart(run[k - 1], spot)), 0);

/** The strong ones on top, what was surely sailed over what is only possible, and thick lines over thin ones. */
function stacked(lines: DrawnLine[], strong: ReadonlySet<string> | null): DrawnLine[] {
  const rank = (line: DrawnLine) => (strong?.has(line.key) ? 20 : 0) + (line.dashed ? 0 : 10) + line.width;
  return [...lines].sort((a, b) => rank(a) - rank(b));
}

const strength = (line: DrawnLine, strong: ReadonlySet<string> | null) => (strong?.has(line.key) ? 1 : (strong ? 0.3 : 0.85) * (line.light ? 0.6 : 1));

/** With the middle of the globe at 0, 0. `strong` holds the keys of the lines that stand out, the others fade; null when none is chosen. */
export function drawVoyageLines(ctx: CanvasRenderingContext2D, lines: DrawnLine[], strong: ReadonlySet<string> | null, view: View): void {
  // At least the window, however many pixels of the screen go into one of the page.
  const covered = new Covered(Math.max(ctx.canvas.width, ctx.canvas.height));
  const drawn = stacked(lines, strong).reverse().map((line) => {
    const runs = placed(line, view);
    const size = 5 + (line.width - THINNEST) * 0.7;
    const roomy = runs.reduce((sum, run) => sum + lengthOf(run), 0) >= ROOM_FOR_ARROWS;
    const arrows = roomy ? line.arrows.map((arrow) => onLine(line, runs, arrow, view, size)).filter((spot) => spot !== null) : [];
    if (!line.dashed) return { line, runs, size, arrows };
    const own = { line, runs: runs.flatMap((run) => covered.rest(run)), size, arrows: arrows.filter((spot) => !covered.has(spot)) };
    for (const run of runs) covered.add(run);
    return own;
  });
  for (const { line, runs, size, arrows } of drawn.reverse()) {
    const path = new Path2D();
    for (const run of runs) {
      path.moveTo(run[0].x, run[0].y);
      for (let k = 1; k < run.length; k++) path.lineTo(run[k].x, run[k].y);
    }
    const heads = new Path2D();
    for (const spot of arrows) {
      const corner = aboard(spot);
      heads.moveTo(...corner(size, 0));
      heads.lineTo(...corner(-size, size * 0.8));
      heads.lineTo(...corner(-size * 0.5, 0));
      heads.lineTo(...corner(-size, -size * 0.8));
      heads.closePath();
    }
    ctx.save();
    ctx.globalAlpha = strength(line, strong);
    ctx.lineJoin = ctx.lineCap = "round";
    // The round ends make each dash longer and each gap shorter by the width with its edge.
    const dashes = line.dashed ? [3 + line.width, 7 + line.width * 1.5] : [];
    // A dark edge keeps it readable on a light satellite image.
    ctx.strokeStyle = EDGE;
    ctx.setLineDash(dashes);
    ctx.lineWidth = line.width + 2 * EDGE_WIDTH;
    ctx.stroke(path);
    ctx.setLineDash([]);
    ctx.lineWidth = 3.5;
    ctx.stroke(heads);
    ctx.strokeStyle = ctx.fillStyle = COURSE;
    ctx.setLineDash(dashes);
    ctx.lineWidth = line.width;
    ctx.stroke(path);
    ctx.fill(heads);
    ctx.restore();
  }
}

/** How far from the side of a line the pointer may be, in pixels. */
const NEAR = 6;

/** Whether a stretch comes this close to a spot at all, roughly but quickly. */
function comesNear(run: Spot[], x: number, y: number, pixels: number): boolean {
  let [left, right, top, bottom] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const spot of run) {
    if (spot.x < left) left = spot.x;
    if (spot.x > right) right = spot.x;
    if (spot.y < top) top = spot.y;
    if (spot.y > bottom) bottom = spot.y;
  }
  return x > left - pixels && x < right + pixels && y > top - pixels && y < bottom + pixels;
}

/** The key of the line within a few pixels of x, y (from the middle of the globe), the nearest first; null when there is none. */
export function lineAt(lines: DrawnLine[], view: View, x: number, y: number): string | null {
  let [key, nearest] = [null as string | null, Infinity];
  // Of lines at the same spot, the one on top.
  for (const line of stacked(lines, null)) {
    for (const seen of inSight(line, view)) {
      if (!comesNear(seen, x, y, NEAR + line.width + APART)) continue;
      const run = line.aside ? keptAside(seen, line) : seen;
      for (let k = 1; k < run.length; k++) {
        const [a, b] = [run[k - 1], run[k]];
        const [dx, dy] = [b.x - a.x, b.y - a.y];
        const part = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
        const away = Math.hypot(x - a.x - dx * part, y - a.y - dy * part);
        if (away <= nearest && away <= NEAR + line.width / 2) [key, nearest] = [line.key, away];
      }
    }
  }
  return key;
}

/** Half the length of the small vessel, in pixels. */
const SHIP = 8;

/** A small vessel on the line after `part` (0 to 1) of its length, with its bow along the line. */
export function drawLineShip(ctx: CanvasRenderingContext2D, line: DrawnLine, part: number, view: View): void {
  const spot = onLine(line, placed(line, view), pointAt(line.points, part), view, SHIP);
  if (!spot) return;
  const at = aboard(spot);
  ctx.save();
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(...at(SHIP, 0));
  ctx.quadraticCurveTo(...at(SHIP * 0.65, 3), ...at(SHIP * 0.2, 3.2));
  ctx.lineTo(...at(-SHIP * 0.8, 3.2));
  ctx.lineTo(...at(-SHIP, 2.2));
  ctx.lineTo(...at(-SHIP, -2.2));
  ctx.lineTo(...at(-SHIP * 0.8, -3.2));
  ctx.lineTo(...at(SHIP * 0.2, -3.2));
  ctx.quadraticCurveTo(...at(SHIP * 0.65, -3), ...at(SHIP, 0));
  ctx.closePath();
  ctx.strokeStyle = "rgba(6, 20, 23, 0.9)";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  // The bridge aft, so that bow and stern can be told apart.
  ctx.beginPath();
  ctx.moveTo(...at(-SHIP * 0.4, 1.9));
  ctx.lineTo(...at(-SHIP * 0.72, 1.9));
  ctx.lineTo(...at(-SHIP * 0.72, -1.9));
  ctx.lineTo(...at(-SHIP * 0.4, -1.9));
  ctx.closePath();
  ctx.fillStyle = "#24464c";
  ctx.fill();
  ctx.restore();
}
