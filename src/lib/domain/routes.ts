/** Lines over the globe, as points on a ball of radius 1. */

import { toVector, type LatLon, type Vector } from "./globe";

const unit = ([x, y, z]: Vector): Vector => {
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
};

const STEPS = 48;

/** The shortest way over the globe, land or not: for when no way over water is known. As points on a ball of radius 1. */
export function straightLine(from: LatLon, to: LatLon): Vector[] {
  const [a, b] = [toVector(from), toVector(to)];
  const angle = Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
  if (angle < 1e-9) return [a, b];
  return Array.from({ length: STEPS + 1 }, (_, i): Vector => {
    const [p, q] = [Math.sin((1 - i / STEPS) * angle) / Math.sin(angle), Math.sin((i / STEPS) * angle) / Math.sin(angle)];
    return unit([a[0] * p + b[0] * q, a[1] * p + b[1] * q, a[2] * p + b[2] * q]);
  });
}

/** Where the line is after this part of its length, from 0 to 1, with the ends of the piece it is on. */
export function pointAt(line: Vector[], part: number): { at: Vector; before: Vector; after: Vector } {
  const lengths = line.slice(1).map((p, i) => Math.hypot(p[0] - line[i][0], p[1] - line[i][1], p[2] - line[i][2]));
  let left = part * lengths.reduce((sum, l) => sum + l, 0);
  let i = 0;
  while (i < lengths.length - 1 && left > lengths[i]) left -= lengths[i++];
  const [before, after] = [line[i], line[i + 1]];
  const f = lengths[i] > 0 ? left / lengths[i] : 0;
  return { at: unit([before[0] + (after[0] - before[0]) * f, before[1] + (after[1] - before[1]) * f, before[2] + (after[2] - before[2]) * f]), before, after };
}
