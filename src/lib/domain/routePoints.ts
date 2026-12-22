/** The points the user places on the map to say where a route went. */

import { distance, type LatLon } from "./globe";
import type { Point } from "./voyageRoute";

const place = ([lat, lon]: Point): LatLon => ({ lat, lon });
const round = (n: number) => Math.round(n * 1000) / 1000;
const same = (a: Point, b: Point) => round(a[0]) === round(b[0]) && round(a[1]) === round(b[1]);

/** With the point added where that makes the way from port to port least longer. A point that is there already changes nothing. */
export function withPoint(from: LatLon, to: LatLon, via: readonly Point[], point: Point): Point[] {
  if (via.some((p) => same(p, point))) return [...via];
  const stops = [from, ...via.map(place), to];
  const added = place(point);
  const longer = stops.slice(1).map((next, i) => distance(stops[i], added) + distance(added, next) - distance(stops[i], next));
  const at = longer.indexOf(Math.min(...longer));
  return [...via.slice(0, at), [round(point[0]), round(point[1])], ...via.slice(at)];
}

export const withoutPoint = (via: readonly Point[], point: Point): Point[] => via.filter((p) => !same(p, point));
