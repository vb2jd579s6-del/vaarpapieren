/** Routes over water between two ports, worked out once each. */

import { distance, type LatLon } from "./domain/globe";
import type { Port } from "./domain/ports";
import { reversedRoute, type Point, type SailedRoute } from "./domain/voyageRoute";
import type { SeaRouteAnswer, SeaRouteQuestion } from "./seaRoute.worker";

interface Waiting {
  question: SeaRouteQuestion;
  /** With null when it went wrong. */
  answer: (routes: SailedRoute[] | null) => void;
}

const known = new Map<string, Promise<SailedRoute[] | null>>();
/** The worker gets one question at a time, so that what someone is looking at can go before the rest. */
let asked: Waiting | null = null;
const urgent: Waiting[] = [];
const others: Waiting[] = [];
let worker: Worker | null = null;
let rest: ReturnType<typeof setTimeout> | undefined;

/** The map of the sea takes some memory: it goes when nothing was asked for this long. */
const REST_MS = 20_000;

function stop() {
  worker?.terminate();
  worker = null;
  const left = [...(asked ? [asked] : []), ...urgent.splice(0), ...others.splice(0)];
  asked = null;
  for (const { answer } of left) answer(null);
}

function next() {
  if (asked) return;
  // The latest first: while points are placed on the map, the ones before no longer matter.
  asked = urgent.pop() ?? others.shift() ?? null;
  clearTimeout(rest);
  if (!asked) {
    rest = setTimeout(stop, REST_MS);
    return;
  }
  try {
    worker ??= start();
    worker.postMessage(asked.question);
  } catch (e) {
    console.error("Could not work out a route over water", e);
    stop();
  }
}

function start(): Worker {
  const started = new Worker(new URL("./seaRoute.worker.ts", import.meta.url), { type: "module" });
  started.onmessage = ({ data: { routes } }: MessageEvent<SeaRouteAnswer>) => {
    const done = asked;
    asked = null;
    done?.answer(routes);
    next();
  };
  started.onerror = (e) => {
    console.error("Could not work out a route over water", e.message);
    stop();
  };
  return started;
}

const placeOf = ({ lat, lon }: LatLon): LatLon => ({ lat, lon });

/** Null when it went wrong; it is then worked out again the next time. */
async function find(from: Port, to: Port, kind: { wide: boolean } | { via: readonly Point[] }): Promise<SailedRoute[] | null> {
  // There and back are the same way.
  const turned = from.id > to.id || (from.id === to.id && from.name > to.name);
  const [a, b] = turned ? [to, from] : [from, to];
  const asks = turned && "via" in kind ? { via: [...kind.via].reverse() } : kind;
  const key = JSON.stringify([a.id, a.name, b.id, b.name, asks]);
  let routes = known.get(key);
  if (!routes) {
    routes = new Promise((answer) => {
      const list = "via" in asks || asks.wide ? urgent : others;
      list.push({ question: { from: placeOf(a), to: placeOf(b), ...asks }, answer });
      next();
    });
    known.set(key, routes);
  }
  const found = await routes;
  if (!found) {
    if (known.get(key) === routes) known.delete(key);
    return null;
  }
  return turned ? found.map(reversedRoute) : found;
}

const isSamePlace = (from: Port, to: Port) => distance(from, to) < 1e-6;

/** Routes over water from port to port, shortest first; empty when there is none. `wide` also gives longer ways around, to choose from. */
export async function proposeRoutes(from: Port, to: Port, wide: boolean): Promise<SailedRoute[]> {
  return isSamePlace(from, to) ? [] : ((await find(from, to, { wide })) ?? []);
}

/** The shortest way over water that passes these points in this order; null when there is none. */
export async function routeVia(from: Port, to: Port, via: readonly Point[]): Promise<SailedRoute | null> {
  return isSamePlace(from, to) && via.length === 0 ? null : ((await find(from, to, { via }))?.[0] ?? null);
}
