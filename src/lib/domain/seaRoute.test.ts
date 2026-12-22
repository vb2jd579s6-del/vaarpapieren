import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import land from "../../assets/land.json";
import type { SeaRouteAnswer, SeaRouteQuestion } from "../seaRoute.worker";
import { distance, toShape, type LatLon } from "./globe";
import type { Port } from "./ports";
import { buildSea, findSeaRoutes, findSeaRouteVia } from "./seaRoute";
import { reversedRoute, routeText, type Point, type SailedRoute } from "./voyageRoute";

// Half the world takes seconds, and more on a slow computer.
vi.setConfig({ testTimeout: 60_000 });

const sea = buildSea(land.land.map((rings) => toShape(rings, land.units)), land.lakes.map((rings) => toShape(rings, land.units)));
/** How close a route comes to a place, in km; between its points as well. */
const past = ({ points }: SailedRoute, place: LatLon) =>
  Math.min(
    ...points.slice(1).flatMap(([lat, lon], i) =>
      Array.from({ length: 11 }, (_, s) => {
        const east = ((lon - points[i][1] + 540) % 360) - 180;
        return distance({ lat: points[i][0] + ((lat - points[i][0]) * s) / 10, lon: points[i][1] + (east * s) / 10 }, place) * 6371;
      }),
    ),
  );
const texts = (routes: SailedRoute[]) => routes.map(routeText);

const PORTRUSH = { lat: 55.21, lon: -6.66 };
const ROTTERDAM = { lat: 51.9, lon: 4.48 };
const HAMBURG = { lat: 53.54, lon: 9.95 };
const GDANSK = { lat: 54.4, lon: 18.7 };
const SHANGHAI = { lat: 31.22, lon: 121.5 };
const PENTLAND = { lat: 58.7, lon: -3.3 };
const DOVER = { lat: 51.0, lon: 1.45 };
const ISLE_OF_MAN = { lat: 54.2, lon: -5.0 };
const WEST_OF_IRELAND = { lat: 53.2, lon: -10.6 };
const KIEL_CANAL = { lat: 54.2, lon: 9.5 };
const SKAGEN = { lat: 57.8, lon: 10.7 };
const ORESUND = { lat: 55.8, lon: 12.72 };
const GREAT_BELT = { lat: 55.33, lon: 11.0 };
const SUEZ = { lat: 30.5, lon: 32.3 };
const GOOD_HOPE = { lat: -34.6, lon: 18.3 };

describe("the way over water", () => {
  it("shows both ways around Britain when they are about as long", () => {
    const routes = findSeaRoutes(sea, PORTRUSH, ROTTERDAM, false);
    expect(routes).toHaveLength(2);
    const [north, south] = [...routes].sort((a, b) => past(a, PENTLAND) - past(b, PENTLAND));
    expect(past(north, PENTLAND)).toBeLessThan(60);
    expect(past(north, DOVER)).toBeGreaterThan(100);
    expect(past(south, DOVER)).toBeLessThan(30);
    expect(past(south, PENTLAND)).toBeGreaterThan(300);
    for (const { nm } of routes) expect(nm).toBeGreaterThan(720), expect(nm).toBeLessThan(830);
  });

  it("begins and ends at the ports, and is the same line back", () => {
    for (const wide of [false, true]) {
      const there = findSeaRoutes(sea, HAMBURG, ROTTERDAM, wide);
      expect(there[0].points[0]).toEqual([53.54, 9.95]);
      expect(there[0].points[there[0].points.length - 1]).toEqual([51.9, 4.48]);
      expect(texts(findSeaRoutes(sea, ROTTERDAM, HAMBURG, wide).map(reversedRoute))).toEqual(texts(there));
    }
  });

  it("takes the canals: Kiel, Suez and Panama", () => {
    const [kiel, ...others] = findSeaRoutes(sea, HAMBURG, GDANSK, false);
    expect(past(kiel, KIEL_CANAL)).toBeLessThan(25);
    expect(others).toEqual([]);
    expect(past(findSeaRoutes(sea, { lat: 36, lon: 15 }, { lat: 15, lon: 60 }, false)[0], SUEZ)).toBeLessThan(40);
    expect(past(findSeaRoutes(sea, { lat: 15, lon: -75 }, { lat: 5, lon: -85 }, false)[0], { lat: 9.1, lon: -79.7 })).toBeLessThan(40);
  });

  it("goes up a river, and gives nothing far from all water", () => {
    const [rhine] = findSeaRoutes(sea, { lat: 51.44, lon: 6.73 }, ROTTERDAM, false);
    expect(past(rhine, { lat: 51.85, lon: 5.87 })).toBeLessThan(15);
    const URUMQI = { lat: 45, lon: 88 };
    for (const wide of [false, true]) expect(findSeaRoutes(sea, URUMQI, ROTTERDAM, wide)).toEqual([]);
    expect(findSeaRouteVia(sea, URUMQI, ROTTERDAM, [])).toBeNull();
    expect(findSeaRouteVia(sea, HAMBURG, ROTTERDAM, [[45, 88]])).toBeNull();
  });

  it("stays off the ice in the north", () => {
    const [route] = findSeaRoutes(sea, ROTTERDAM, { lat: 35, lon: 140 }, false);
    expect(Math.max(...route.points.map(([lat]) => lat))).toBeLessThan(55);
  });
});

describe("the ways to choose from", () => {
  it("from Portrush to Rotterdam: past Scotland, through the Irish Sea and west of Ireland", () => {
    const routes = findSeaRoutes(sea, PORTRUSH, ROTTERDAM, true);
    expect(routes).toHaveLength(3);
    expect(routes.filter((r) => past(r, PENTLAND) < 60)).toHaveLength(1);
    expect(routes.filter((r) => past(r, ISLE_OF_MAN) < 60)).toHaveLength(1);
    expect(routes.filter((r) => past(r, WEST_OF_IRELAND) < 60)).toHaveLength(1);
  });

  it("from Hamburg to Gdansk: the Kiel Canal, or around Skagen and through the Sound or the Great Belt", () => {
    const [kiel, ...skagen] = findSeaRoutes(sea, HAMBURG, GDANSK, true);
    expect(past(kiel, KIEL_CANAL)).toBeLessThan(25);
    expect(skagen).toHaveLength(2);
    for (const r of skagen) expect(past(r, SKAGEN)).toBeLessThan(40), expect(past(r, KIEL_CANAL)).toBeGreaterThan(40), expect(r.nm / kiel.nm).toBeGreaterThan(1.6);
    expect(skagen.map((r) => past(r, ORESUND) < 20)).toEqual([true, false]);
    expect(skagen.map((r) => past(r, GREAT_BELT) < 20)).toEqual([false, true]);
  });

  it("from Rotterdam to Shanghai: Suez, or around the Cape of Good Hope", () => {
    const routes = findSeaRoutes(sea, ROTTERDAM, SHANGHAI, true);
    expect(past(routes[0], SUEZ)).toBeLessThan(40);
    const cape = routes.find((r) => past(r, GOOD_HOPE) < 200)!;
    expect(past(cape, SUEZ)).toBeGreaterThan(1000);
    expect(cape.nm).toBeGreaterThan(13_000), expect(cape.nm).toBeLessThan(14_500);
    // As few points as possible, but the line still follows the globe.
    for (const { points } of routes) {
      expect(points.length).toBeLessThan(350);
      for (const [lat, lon] of points) expect([lat, lon]).toEqual([Math.round(lat * 1000) / 1000, Math.round(lon * 1000) / 1000]), expect(Math.abs(lon)).toBeLessThanOrEqual(180);
      points.slice(1).forEach(([lat, lon], i) => expect(distance({ lat, lon }, { lat: points[i][0], lon: points[i][1] }) * 6371).toBeLessThan(151));
    }
  }, 60_000);

  it("holds the routes of the short list, point for point", () => {
    const NEW_YORK = { lat: 40.7, lon: -74.0 };
    const NAPLES = { lat: 40.83, lon: 14.27 };
    const BARCELONA = { lat: 41.35, lon: 2.17 };
    for (const [from, to] of [[PORTRUSH, ROTTERDAM], [HAMBURG, GDANSK], [BARCELONA, NAPLES], [ROTTERDAM, NEW_YORK]]) {
      const wide = findSeaRoutes(sea, from, to, true);
      const short = findSeaRoutes(sea, from, to, false);
      expect(texts(wide)).toEqual(expect.arrayContaining(texts(short)));
      expect(wide.length).toBeLessThanOrEqual(5);
      expect(wide.map(({ nm }) => nm)).toEqual(wide.map(({ nm }) => nm).sort((a, b) => a - b));
      expect(wide.every(({ via }) => via.length === 0)).toBe(true);
    }
  }, 30_000);
});

describe("a route past the points of the user", () => {
  it("goes around Skagen when a point lies there", () => {
    const via: Point[] = [[57.95, 10.7]];
    const route = findSeaRouteVia(sea, HAMBURG, GDANSK, via)!;
    expect(route.via).toEqual(via);
    expect(route.points).toContainEqual([57.95, 10.7]);
    expect(past(route, KIEL_CANAL)).toBeGreaterThan(40);
    expect(route.nm).toBeGreaterThan(650), expect(route.nm).toBeLessThan(850);
  });

  it("passes several in their order, and is the same line back", () => {
    const via: Point[] = [[57.95, 10.7], [55.33, 11.0], [54.9, 15.6]];
    const there = findSeaRouteVia(sea, HAMBURG, GDANSK, via)!;
    const at = via.map(([lat, lon]) => there.points.findIndex((p) => p[0] === lat && p[1] === lon));
    expect(at.every((i) => i > 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(routeText(reversedRoute(findSeaRouteVia(sea, GDANSK, HAMBURG, [...via].reverse())!))).toBe(routeText(there));
  });

  it("moves a point on land to the water, and keeps it as it was placed", () => {
    const via: Point[] = [[57.45, 9.9]];
    const route = findSeaRouteVia(sea, HAMBURG, GDANSK, via)!;
    expect(route.via).toEqual(via);
    expect(route.points).not.toContainEqual(via[0]);
    expect(past(route, { lat: 57.45, lon: 9.9 })).toBeLessThan(40);
  });

  it("crosses the date line", () => {
    const { points, nm } = findSeaRouteVia(sea, { lat: 35, lon: 141 }, { lat: 37.5, lon: -123 }, [[40, 180]])!;
    expect(nm).toBeGreaterThan(4000), expect(nm).toBeLessThan(4800);
    expect(points.every(([, lon]) => Math.abs(lon) <= 180)).toBe(true);
  });
});

describe("asking the worker", () => {
  const port = (id: number): Port => ({ id, name: `Port ${id}`, otherNames: [], country: "NL", locode: "", lat: 50 + id, lon: 3, size: 1 });
  let asked: SeaRouteQuestion[] = [];
  let workers: FakeWorker[] = [];
  class FakeWorker {
    onmessage: ((e: { data: SeaRouteAnswer }) => void) | null = null;
    onerror: ((e: { message: string }) => void) | null = null;
    terminate = vi.fn();
    constructor() {
      workers.push(this);
    }
    postMessage(question: SeaRouteQuestion) {
      asked.push(question);
    }
    /** Answers the latest question with a straight line; null as when it went wrong. */
    answer(ok = true) {
      const { from, to, ...kind } = asked[asked.length - 1];
      const route: SailedRoute = { points: [[from.lat, from.lon], [to.lat, to.lon]], via: "via" in kind ? [...kind.via] : [], nm: 1 };
      this.onmessage!({ data: { routes: ok ? [route] : null } });
    }
  }
  const load = () => import("../seaRoutes");

  beforeEach(() => {
    [asked, workers] = [[], []];
    vi.resetModules();
    vi.useFakeTimers();
    vi.stubGlobal("Worker", FakeWorker);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("asks once for both directions, and turns the answer around", async () => {
    const { proposeRoutes, routeVia } = await load();
    const [there, back] = [proposeRoutes(port(1), port(2), true), proposeRoutes(port(2), port(1), true)];
    workers[0].answer();
    expect((await there)[0].points).toEqual([[51, 3], [52, 3]]);
    expect((await back)[0].points).toEqual([[52, 3], [51, 3]]);
    const [via, viaBack] = [routeVia(port(1), port(2), [[51.2, 3], [51.4, 3]]), routeVia(port(2), port(1), [[51.4, 3], [51.2, 3]])];
    workers[0].answer();
    expect((await via)!.via).toEqual([[51.2, 3], [51.4, 3]]);
    expect((await viaBack)!.via).toEqual([[51.4, 3], [51.2, 3]]);
    expect(asked).toHaveLength(2);
  });

  it("lets the voyage window go before the globe", async () => {
    const { proposeRoutes, routeVia } = await load();
    const all = [proposeRoutes(port(1), port(2), false), proposeRoutes(port(1), port(3), false), proposeRoutes(port(1), port(4), true), routeVia(port(1), port(4), [[52, 3]])];
    for (let i = 0; i < 4; i++) workers[0].answer();
    await Promise.all(all);
    expect(asked.map((q) => [q.to.lat, "via" in q ? "via" : q.wide])).toEqual([[52, false], [54, "via"], [54, true], [53, false]]);
  });

  it("gives nothing when it goes wrong, and tries again the next time", async () => {
    const { proposeRoutes, routeVia } = await load();
    const [first, second] = [proposeRoutes(port(1), port(2), true), routeVia(port(1), port(2), [[51.5, 3]])];
    workers[0].answer(false);
    expect(await first).toEqual([]);
    workers[0].onerror!({ message: "stopped" });
    expect(await second).toBeNull();
    expect(workers[0].terminate).toHaveBeenCalled();
    const again = proposeRoutes(port(1), port(2), true);
    expect(workers).toHaveLength(2);
    workers[1].answer();
    expect(await again).toHaveLength(1);
  });

  it("stops the worker after a while without questions", async () => {
    const { proposeRoutes } = await load();
    const found = proposeRoutes(port(1), port(2), false);
    workers[0].answer();
    await found;
    vi.runAllTimers();
    expect(workers[0].terminate).toHaveBeenCalled();
    expect(await proposeRoutes(port(1), port(1), true)).toEqual([]);
    expect(workers).toHaveLength(1);
  });
});
