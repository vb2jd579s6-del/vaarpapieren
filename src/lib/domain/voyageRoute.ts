/** The route over water that belongs to a voyage: what is stored with it, and what the app proposes. */

import { toVector, type Vector } from "./globe";
import { fromPort, isStay, samePort, toPort, type PortRef, type Voyage } from "./voyages";

/** Latitude and longitude, in at most 3 decimals. */
export type Point = readonly [lat: number, lon: number];

export interface SailedRoute {
  /** From port to port, close enough together to draw as they are. */
  points: Point[];
  /** Where the user said to have passed, in order; empty for a route the app proposed. */
  via: Point[];
  /** Estimated length in nautical miles. */
  nm: number;
}

const short = (points: readonly Point[]): Point[] => points.map(([lat, lon]) => [Math.round(lat * 1000) / 1000, Math.round(lon * 1000) / 1000]);

/** As stored: the same route always gives the same text, so routes can be compared by it. */
export const routeText = ({ points, via, nm }: SailedRoute): string => JSON.stringify({ points: short(points), via: short(via), nm: Math.round(nm) });

const isPoint = (p: unknown): p is Point =>
  Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === "number" && Number.isFinite(n)) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180;

/** Null for nothing, or for what is not a route. */
export function parseRoute(text: string | null): SailedRoute | null {
  if (!text) return null;
  try {
    const { points, via, nm } = JSON.parse(text) as Record<string, unknown>;
    if (!Array.isArray(points) || points.length < 2 || !points.every(isPoint) || !Array.isArray(via) || !via.every(isPoint)) return null;
    return typeof nm === "number" && Number.isFinite(nm) && nm >= 0 ? { points, via, nm } : null;
  } catch {
    return null;
  }
}

/** The way back. */
export const reversedRoute = ({ points, via, nm }: SailedRoute): SailedRoute => ({ points: [...points].reverse(), via: [...via].reverse(), nm });

/** On a ball of radius 1, to draw it. */
export const vectorsOf = (points: readonly Point[]): Vector[] => points.map(([lat, lon]) => toVector({ lat, lon }));

/** The route chosen for the latest other voyage between these ports, turned around when that went the other way. */
export function previousRoute(voyages: Voyage[], from: PortRef, to: PortRef, ownId: number | null): SailedRoute | null {
  for (const v of [...voyages].sort((a, b) => b.departure_date.localeCompare(a.departure_date))) {
    const route = v.id === ownId || isStay(v) ? null : parseRoute(v.route);
    if (!route) continue;
    if (samePort(fromPort(v), from) && samePort(toPort(v), to)) return route;
    if (samePort(fromPort(v), to) && samePort(toPort(v), from)) return reversedRoute(route);
  }
  return null;
}
