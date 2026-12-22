/** Finds routes over water next to the app itself, as a long one takes a few seconds. */

import land from "../assets/land.json";
import { toShape, type LatLon } from "./domain/globe";
import { buildSea, findSeaRoutes, findSeaRouteVia, type Sea } from "./domain/seaRoute";
import type { Point, SailedRoute } from "./domain/voyageRoute";

/** With `via` the one way past those points, otherwise the ways to choose from. */
export type SeaRouteQuestion = { from: LatLon; to: LatLon } & ({ wide: boolean } | { via: readonly Point[] });

export interface SeaRouteAnswer {
  /** Null when it went wrong. */
  routes: SailedRoute[] | null;
}

let sea: Sea | null = null;

function answer(question: SeaRouteQuestion): SailedRoute[] {
  const { from, to } = question;
  sea ??= buildSea(land.land.map((rings) => toShape(rings, land.units)), land.lakes.map((rings) => toShape(rings, land.units)));
  if ("wide" in question) return findSeaRoutes(sea, from, to, question.wide);
  const route = findSeaRouteVia(sea, from, to, question.via);
  return route ? [route] : [];
}

self.onmessage = ({ data }: MessageEvent<SeaRouteQuestion>) => {
  let routes: SailedRoute[] | null = null;
  try {
    routes = answer(data);
  } catch (e) {
    console.error("Could not work out a route over water", e);
  }
  self.postMessage({ routes } satisfies SeaRouteAnswer);
};
