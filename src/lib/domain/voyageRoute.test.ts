import { describe, expect, it } from "vitest";
import { parseRoute, previousRoute, reversedRoute, routeText, type SailedRoute } from "./voyageRoute";
import type { Voyage } from "./voyages";

const ROUTE: SailedRoute = { points: [[51.9, 4.4], [54, 8], [53.5, 9.9]], via: [[54, 8]], nm: 310 };
const BACK: SailedRoute = { points: [[53.5, 9.9], [54, 8], [51.9, 4.4]], via: [[54, 8]], nm: 310 };

describe("routeText and parseRoute", () => {
  it("give back the same route", () => {
    expect(parseRoute(routeText(ROUTE))).toEqual(ROUTE);
    expect(routeText(parseRoute(routeText(ROUTE))!)).toBe(routeText(ROUTE));
  });

  it("round to 3 decimals and whole miles, so equal routes have equal text", () => {
    const exact: SailedRoute = { points: [[51.90004, 4.39996], [-33.12349, -0.0001]], via: [[1.23456, 179.9999]], nm: 309.6 };
    expect(routeText(exact)).toBe('{"points":[[51.9,4.4],[-33.123,0]],"via":[[1.235,180]],"nm":310}');
    expect(routeText({ nm: 310, via: ROUTE.via, points: ROUTE.points })).toBe(routeText(ROUTE));
  });

  it("refuse what is not a route", () => {
    const text = (change: object) => JSON.stringify({ ...ROUTE, ...change });
    expect(parseRoute(null)).toBeNull();
    for (const wrong of [
      "", "nonsense", "null", "5", "[]", "{}",
      text({ points: [[51.9, 4.4]] }), text({ points: "x" }), text({ points: [[51.9, 4.4], [91, 4]] }), text({ points: [[51.9, 4.4], [50, -181]] }),
      text({ points: [[51.9, 4.4], [50, 4, 3]] }), text({ points: [[51.9, 4.4], ["50", 4]] }), text({ points: [[51.9, 4.4], null] }),
      text({ via: undefined }), text({ via: [[1]] }), text({ nm: -1 }), text({ nm: "310" }), text({ nm: null }), text({ nm: 0 }).replace('"nm":0', '"nm":1e999'),
    ]) {
      expect(parseRoute(wrong), wrong).toBeNull();
    }
    expect(parseRoute(text({ via: [], nm: 0 }))).toEqual({ ...ROUTE, via: [], nm: 0 });
  });
});

it("turns a route around and leaves the original alone", () => {
  const route: SailedRoute = { points: [[1, 1], [2, 2], [3, 3], [4, 4]], via: [[2, 2], [3, 3]], nm: 9 };
  expect(reversedRoute(route)).toEqual({ points: [[4, 4], [3, 3], [2, 2], [1, 1]], via: [[3, 3], [2, 2]], nm: 9 });
  expect(route.points[0]).toEqual([1, 1]);
  expect(reversedRoute(reversedRoute(route))).toEqual(route);
});

describe("previousRoute", () => {
  const rotterdam = { id: 31140, name: "Rotterdam" };
  const hamburg = { id: null, name: "Hamburg" };
  const voyage = (id: number, departure_date: string, route: SailedRoute | string | null, change: Partial<Voyage> = {}): Voyage => ({
    id, vessel_id: 1, vessel_name: "MV Example", from_port: "Rotterdam", from_port_id: 31140, to_port: "Hamburg", to_port_id: null,
    departure_date, departure_time: null, arrival_date: null, arrival_time: null, distance_nm: null, cargo: null, notes: null,
    route: route && typeof route === "object" ? routeText(route) : route, created_at: "", updated_at: "", ...change,
  });
  const back = { from_port: "Hamburg", from_port_id: null, to_port: "Rotterdam", to_port_id: 31140 };
  const older: SailedRoute = { ...ROUTE, nm: 400 };

  it("takes the latest voyage between the ports that has a route", () => {
    const list = [voyage(1, "2026-11-01", older), voyage(2, "2026-11-10", ROUTE), voyage(3, "2026-11-20", null), voyage(4, "2026-11-21", "nonsense")];
    expect(previousRoute(list, rotterdam, hamburg, null)).toEqual(ROUTE);
    expect(previousRoute([...list].reverse(), rotterdam, hamburg, null)).toEqual(ROUTE);
    expect(previousRoute(list, rotterdam, hamburg, 2)).toEqual(older); // not its own
    expect(list.map((v) => v.id)).toEqual([1, 2, 3, 4]);
  });

  it("turns it around for the way back", () => {
    expect(previousRoute([voyage(1, "2026-11-01", ROUTE)], hamburg, rotterdam, null)).toEqual(BACK);
    expect(previousRoute([voyage(1, "2026-11-01", ROUTE, back)], rotterdam, hamburg, null)).toEqual(BACK);
    // The latest counts, whichever way it went.
    expect(previousRoute([voyage(1, "2026-11-01", older), voyage(2, "2026-11-05", ROUTE, back)], rotterdam, hamburg, null)).toEqual(BACK);
  });

  it("finds nothing for other ports, or in a stay", () => {
    const list = [voyage(1, "2026-11-01", ROUTE)];
    expect(previousRoute([], rotterdam, hamburg, null)).toBeNull();
    expect(previousRoute(list, rotterdam, { id: null, name: "Bremen" }, null)).toBeNull();
    expect(previousRoute(list, { id: 5, name: "Rotterdam" }, hamburg, null)).toBeNull(); // another port of that name
    const stay = voyage(1, "2026-11-01", ROUTE, { to_port: "Rotterdam", to_port_id: 31140, distance_nm: 0 });
    expect(previousRoute([stay], rotterdam, rotterdam, null)).toBeNull();
  });
});
