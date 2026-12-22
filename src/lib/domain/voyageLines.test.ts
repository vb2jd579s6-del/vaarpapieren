import { describe, expect, it } from "vitest";
import type { Port } from "./ports";
import { visitedPorts } from "./visitedPorts";
import { openPairs, pairKey, voyageLines } from "./voyageLines";
import { reversedRoute, routeText, type SailedRoute } from "./voyageRoute";
import type { Voyage } from "./voyages";

const port = (id: number, name: string, lat: number, lon: number): Port => ({ id, name, otherNames: [], country: "XX", locode: "", lat, lon, size: 1 });
const [hamburg, bergen, lisboa] = [port(1, "Hamburg", 53.5, 9.9), port(2, "Bergen", 60.4, 5.3), port(3, "Lisboa", 38.7, -9.1)];
const ports = [hamburg, bergen, lisboa];
const numberOf = (name: string) => ports.find((p) => p.name === name)?.id ?? null;
const voyage = (id: number, from: string, to: string, departure: string, arrival: string | null, route: SailedRoute | null = null, miles: number | null = 100): Voyage => ({
  id, vessel_id: 1, vessel_name: "MV 1", from_port: from, from_port_id: numberOf(from), to_port: to, to_port_id: numberOf(to),
  departure_date: departure, departure_time: null, arrival_date: arrival, arrival_time: null, distance_nm: miles, cargo: null, notes: null,
  route: route && routeText(route), created_at: "", updated_at: "",
});
const today = "2026-06-01";

const west: SailedRoute = { points: [[53.5, 9.9], [55, 4], [60.4, 5.3]], via: [], nm: 480 };
const east: SailedRoute = { points: [[53.5, 9.9], [57.8, 10.8], [60.4, 5.3]], via: [], nm: 520 };
const there = pairKey({ from: hamburg, to: bergen });
const back = pairKey({ from: bergen, to: hamburg });
const one = new Map([[there, [west]], [back, [reversedRoute(west)]]]);
const two = new Map([[there, [west, east]], [back, [reversedRoute(west), reversedRoute(east)]]]);

/** Every port of these voyages, also one that a vessel is still on its way to. */
const visitedBy = (voyages: Voyage[]) => visitedPorts(voyages.map((v) => (v.arrival_date === null || v.arrival_date > today ? { ...v, arrival_date: today } : v)), ports, today);
const linesOf = (voyages: Voyage[], proposed: ReadonlyMap<string, SailedRoute[]> = one) => voyageLines(voyages, visitedBy(voyages), proposed, today);
const pairsOf = (voyages: Voyage[]) => openPairs(voyages, visitedBy(voyages), today).map(pairKey);
const brief = (voyages: Voyage[], proposed?: ReadonlyMap<string, SailedRoute[]>) =>
  linesOf(voyages, proposed).map((l) => ({ way: `${l.from.name}-${l.to.name}`, nm: l.nm, ids: l.voyages.map((v) => v.id), sailed: l.sailed, open: l.open, both: l.both }));

const first = voyage(1, "Hamburg", "Bergen", "2026-01-01", "2026-01-03");
const second = voyage(2, "Bergen", "Hamburg", "2026-01-05", "2026-01-07");
const third = voyage(3, "Hamburg", "Bergen", "2026-01-09", "2026-01-11");

describe("the pairs to propose routes for", () => {
  it("has each direction once", () => {
    expect(pairsOf([first, second, third]).sort()).toEqual([there, back].sort());
  });

  it("leaves out voyages with a chosen route, but not one with a route that cannot be read", () => {
    expect(pairsOf([{ ...first, route: routeText(west) }])).toEqual([]);
    expect(pairsOf([{ ...first, route: "{}" }])).toEqual([there]);
  });

  it("leaves out stays, round trips, voyages ahead and ports without a position", () => {
    expect(pairsOf([
      voyage(1, "Hamburg", "Hamburg", "2026-01-01", "2026-01-03", null, 0),
      voyage(2, "Hamburg", "Hamburg", "2026-01-04", "2026-01-05"),
      voyage(3, "Hamburg", "Atlantis", "2026-01-06", "2026-01-07"),
      voyage(4, "Bergen", "Lisboa", "2026-07-01", "2026-07-08"),
    ])).toEqual([]);
  });

  it("has voyages under way, with or without an arrival date", () => {
    expect(pairsOf([voyage(1, "Hamburg", "Bergen", "2026-05-31", null)])).toEqual([there]);
    expect(pairsOf([voyage(1, "Hamburg", "Bergen", "2026-06-01", "2026-06-03")])).toEqual([there]);
  });
});

describe("the lines of the voyages", () => {
  it("counts equal voyages on one line, newest first", () => {
    expect(brief([first, third])).toEqual([{ way: "Hamburg-Bergen", nm: 480, ids: [3, 1], sailed: 2, open: false, both: false }]);
  });

  it("keeps there and back apart", () => {
    expect(brief([first, second, third])).toEqual([
      { way: "Hamburg-Bergen", nm: 480, ids: [3, 1], sailed: 2, open: false, both: true },
      { way: "Bergen-Hamburg", nm: 480, ids: [2], sailed: 1, open: false, both: true },
    ]);
  });

  it("does not see another way back as the same line", () => {
    expect(brief([{ ...first, route: routeText(west) }, { ...second, route: routeText(reversedRoute(east)) }]).map((l) => l.both)).toEqual([false, false]);
  });

  it("puts a chosen route on the line of a proposed one over the same points", () => {
    const chosen = { ...first, route: routeText({ ...west, via: [[55, 4]] }) };
    expect(brief([chosen, third])).toEqual([{ way: "Hamburg-Bergen", nm: 480, ids: [3, 1], sailed: 2, open: false, both: false }]);
  });

  it("gives another chosen route between the same ports its own line", () => {
    expect(brief([{ ...first, route: routeText(east) }, third]).map((l) => [l.nm, l.ids])).toEqual([[480, [3]], [520, [1]]]);
  });

  it("shows two possible routes as open lines, with the voyage in both", () => {
    expect(brief([first], two)).toEqual([
      { way: "Hamburg-Bergen", nm: 480, ids: [1], sailed: 1, open: true, both: false },
      { way: "Hamburg-Bergen", nm: 520, ids: [1], sailed: 1, open: true, both: false },
    ]);
  });

  it("keeps a chosen route apart from the same one that is still open", () => {
    expect(brief([{ ...first, route: routeText(west) }, third], two).map((l) => [l.nm, l.ids, l.open])).toEqual([[480, [3], true], [520, [3], true], [480, [1], false]]);
  });

  it("knows a chosen way there and an open way back over the same water", () => {
    expect(brief([{ ...first, route: routeText(west) }, second], two).map((l) => [l.nm, l.open, l.both])).toEqual([[480, true, true], [520, true, false], [480, false, true]]);
  });

  it("does not count a voyage under way as sailed", () => {
    const now = voyage(4, "Hamburg", "Bergen", "2026-05-31", null);
    expect(brief([now]).map((l) => [l.ids, l.sailed])).toEqual([[[4], 0]]);
    expect(brief([first, now]).map((l) => [l.ids, l.sailed])).toEqual([[[4, 1], 1]]);
    expect(brief([first, { ...now, arrival_date: "2026-06-02" }]).map((l) => [l.ids, l.sailed])).toEqual([[[4, 1], 1]]);
    expect(brief([first, { ...now, arrival_date: today }]).map((l) => l.sailed)).toEqual([2]);
  });

  it("leaves out stays, voyages ahead and ports without a position, also with a route", () => {
    expect(brief([
      voyage(1, "Hamburg", "Hamburg", "2026-01-01", "2026-01-03", west, 0),
      voyage(2, "Hamburg", "Atlantis", "2026-01-06", "2026-01-07", west),
      voyage(3, "Hamburg", "Bergen", "2026-07-01", "2026-07-03", west),
    ])).toEqual([]);
  });

  it("draws a round trip only along a chosen route", () => {
    const round: SailedRoute = { points: [[53.5, 9.9], [55, 4], [56, 6], [53.5, 9.9]], via: [], nm: 500 };
    expect(brief([voyage(1, "Hamburg", "Hamburg", "2026-01-01", "2026-01-05")])).toEqual([]);
    expect(brief([voyage(1, "Hamburg", "Hamburg", "2026-01-01", "2026-01-05", round)]).map((l) => [l.nm, l.both])).toEqual([[500, false]]);
  });

  it("waits for a pair that is being worked out, but not with a chosen route", () => {
    expect(brief([first], new Map())).toEqual([]);
    expect(brief([{ ...first, route: routeText(west) }], new Map())).toHaveLength(1);
  });

  it("takes the place of a port from the list, and the line from the route", () => {
    const moved: SailedRoute = { ...west, points: [[53.51, 9.91], ...west.points.slice(1)] };
    const [line] = linesOf([{ ...first, route: routeText(moved) }]);
    expect(line.from).toBe(hamburg);
    expect(line.points).toEqual(moved.points);
  });

  it("falls back on a straight line, the same there and back", () => {
    const [b, a] = linesOf([first, second], new Map([[there, []], [back, []]]));
    expect([a.open, a.both, b.both]).toEqual([false, true, true]);
    expect(a.points[0]).toEqual([53.5, 9.9]);
    expect(a.points[a.points.length - 1]).toEqual([60.4, 5.3]);
    expect(a.points.flat().every((n) => Math.round(n * 1000) / 1000 === n)).toBe(true);
    expect(a.points).toEqual([...b.points].reverse());
    expect(a.nm).toBeGreaterThan(435);
    expect(a.nm).toBeLessThan(445);
  });

  it("has unique keys that stay the same when voyages are added", () => {
    const some = [{ ...first, route: routeText(west) }, second, third];
    const keys = linesOf(some, two).map((l) => l.key);
    expect(new Set(keys).size).toBe(5);
    const more = linesOf([voyage(9, "Hamburg", "Bergen", "2026-03-01", "2026-03-03"), ...some], two).map((l) => l.key);
    expect([...more].sort()).toEqual([...keys].sort());
  });
});
