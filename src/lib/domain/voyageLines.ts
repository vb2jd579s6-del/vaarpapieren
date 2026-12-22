/** Which lines the globe shows for the voyages, each with the voyages that belong to it. */

import { distance } from "./globe";
import type { Port } from "./ports";
import { straightLine } from "./routes";
import type { VisitedPort } from "./visitedPorts";
import { parseRoute, reversedRoute, routeText, type Point, type SailedRoute } from "./voyageRoute";
import { byDeparture, fromPort, isStay, samePort, toPort, type PortRef, type Voyage } from "./voyages";

export interface VoyageLine {
  /** Unique and stable. */
  key: string;
  from: Port;
  to: Port;
  points: Point[];
  nm: number;
  /** Every voyage along this line in this direction, newest first; also those under way. */
  voyages: Voyage[];
  /** How many of them have arrived: the line gets thicker with each. When 0, it is drawn lighter. */
  sailed: number;
  /** One of several possible routes of voyages without a chosen one: drawn dashed. */
  open: boolean;
  /** The same line was also sailed the other way: both keep to their own side. */
  both: boolean;
}

export type Pair = { from: Port; to: Port };
export const pairKey = ({ from, to }: Pair) => `${from.id} ${from.name} > ${to.id} ${to.name}`;

interface Sailing extends Pair {
  voyage: Voyage;
  /** The chosen one. */
  route: SailedRoute | null;
}

/** The voyages that have left, between ports with a position; newest first. */
function sailings(voyages: Voyage[], visited: VisitedPort[], today: string): Sailing[] {
  const find = (ref: PortRef) => visited.find((v) => samePort(v.ref, ref))?.port;
  return voyages
    .filter((v) => !isStay(v) && v.departure_date <= today)
    .sort((a, b) => byDeparture(b, a))
    .flatMap((voyage) => {
      const [from, to] = [find(fromPort(voyage)), find(toPort(voyage))];
      return from && to ? [{ voyage, from, to, route: parseRoute(voyage.route) }] : [];
    });
}

/** The pairs of ports for which routes have to be proposed: those of voyages without a chosen route. */
export function openPairs(voyages: Voyage[], visited: VisitedPort[], today: string): Pair[] {
  const pairs = new Map<string, Pair>();
  for (const { from, to, route } of sailings(voyages, visited, today)) {
    if (!route && from !== to) pairs.set(pairKey({ from, to }), { from, to });
  }
  return [...pairs.values()];
}

/** The radius of the earth in nautical miles. */
const EARTH_NM = 6371 / 1.852;
const DEGREES = 180 / Math.PI;
const round = (n: number) => Math.round(n * 1000) / 1000;

function straightRoute(from: Port, to: Port): SailedRoute {
  // Always worked out in the same direction, so there and back round to the same points.
  if (pairKey({ from, to }) > pairKey({ from: to, to: from })) return reversedRoute(straightRoute(to, from));
  const points = straightLine(from, to).map(([x, y, z]): Point => [round(Math.asin(Math.max(-1, Math.min(1, y))) * DEGREES), round(Math.atan2(x, z) * DEGREES)]);
  return { points, via: [], nm: Math.round(distance(from, to) * EARTH_NM) };
}

/** The same for routes over the same points, however they came about. */
const wayKey = (pair: Pair, { points }: SailedRoute) => `${pairKey(pair)} ${routeText({ points, via: [], nm: 0 })}`;

/** `proposed` by pairKey; a pair that is missing is still being worked out, and an empty list means a straight line. */
export function voyageLines(voyages: Voyage[], visited: VisitedPort[], proposed: ReadonlyMap<string, SailedRoute[]>, today: string): VoyageLine[] {
  const lines = new Map<string, VoyageLine>();
  const ways = new Set<string>();
  const possible = ({ from, to }: Pair): SailedRoute[] => {
    const routes = from === to ? undefined : proposed.get(pairKey({ from, to }));
    return routes?.length === 0 ? [straightRoute(from, to)] : (routes ?? []);
  };
  for (const { voyage, from, to, route } of sailings(voyages, visited, today)) {
    const routes = route ? [route] : possible({ from, to });
    const open = routes.length > 1;
    const arrived = voyage.arrival_date !== null && voyage.arrival_date <= today;
    for (const r of routes) {
      const way = wayKey({ from, to }, r);
      const key = open ? `${way} open` : way;
      const line = lines.get(key) ?? { key, from, to, points: r.points, nm: r.nm, voyages: [], sailed: 0, open, both: false };
      line.voyages.push(voyage);
      if (arrived) line.sailed++;
      lines.set(key, line);
      ways.add(way);
    }
  }
  // A dashed line and a normal one over the same water also have to keep apart.
  for (const line of lines.values()) line.both = ways.has(wayKey({ from: line.to, to: line.from }, reversedRoute({ points: line.points, via: [], nm: 0 })));
  return [...lines.values()];
}
