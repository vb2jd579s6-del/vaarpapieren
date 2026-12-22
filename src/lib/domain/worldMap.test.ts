import { describe, expect, it } from "vitest";
import type { Port } from "./ports";
import type { Voyage } from "./voyages";
import { CONTINENT_WORLD, fitView, limitView, MAX_WORLD, mercator, project, visitedPorts, worldView, zoomAt } from "./worldMap";

const size = { width: 1200, height: 700 };
const port = (id: number, name: string): Port => ({ id, name, otherNames: [], country: "NL", locode: "", lat: 52, lon: 4, size: 1 });
let nextId = 1;
const voyage = (from: [string, number | null], departure: string, to: [string, number | null], arrival: string | null, vessel = 1): Voyage => ({
  id: nextId++, vessel_id: vessel, vessel_name: `Ship ${vessel}`, from_port: from[0], from_port_id: from[1], to_port: to[0], to_port_id: to[1],
  departure_date: departure, departure_time: null, arrival_date: arrival, arrival_time: null, distance_nm: null, cargo: null, notes: null, created_at: "", updated_at: "",
});

describe("map projection", () => {
  it("puts the equator and Greenwich in the middle and north above", () => {
    expect(mercator(0, 0)).toEqual({ x: 0.5, y: 0.5 });
    expect(mercator(52, 4).y).toBeLessThan(0.5);
    expect(mercator(85.05, 180).y).toBeCloseTo(0, 3);
    expect(mercator(90, 0).y).toBeCloseTo(0, 3); // not infinite
  });
  it("goes the short way across the date line", () => {
    const view = { x: 0.99, y: 0.5, world: 1000 };
    expect(project(view, { x: 0.01, y: 0.5 }).x).toBeCloseTo(20);
  });
  it("zooms around the cursor", () => {
    const view = { x: 0.5, y: 0.4, world: 4000 };
    const under = { x: 0.5 + 100 / 4000, y: 0.4 - 50 / 4000 };
    const next = zoomAt(view, 2, 100, -50, size);
    expect(next.world).toBe(8000);
    expect(project(next, under).x).toBeCloseTo(100);
    expect(project(next, under).y).toBeCloseTo(-50);
  });
  it("stays within the world and the sharpness of the image", () => {
    expect(limitView({ x: 1.25, y: -3, world: 1e9 }, size)).toEqual({ x: 0.25, y: 350 / MAX_WORLD, world: MAX_WORLD });
    expect(limitView({ x: 0.5, y: 0.5, world: 1 }, size).world).toBe(worldView(size).world);
    // A map higher than wide is filled as well.
    const tall = { width: 300, height: 900 };
    expect(worldView(tall).world).toBeGreaterThanOrEqual(tall.height);
  });
  it("shows all ports together, also around the Pacific, and never too close", () => {
    const pacific = [mercator(35, 140), mercator(37, -122)];
    const view = fitView(pacific, size);
    const xs = pacific.map((p) => project(view, p).x);
    expect(Math.max(...xs.map(Math.abs))).toBeLessThan(size.width / 2);
    expect(Math.abs(xs[0] - xs[1])).toBeLessThan(view.world / 2);
    expect(fitView([mercator(52, 4)], size).world).toBe(CONTINENT_WORLD);
    expect(fitView([], size)).toEqual(worldView(size));
  });
});

describe("visited ports", () => {
  const ports = [port(1, "Rotterdam"), port(2, "Hamburg"), port(3, "Oslo"), port(7, "Lekki"), port(7, "Escravos")];
  const today = "2026-12-22";
  const list = (voyages: Voyage[]) => visitedPorts(voyages, ports, today).map((v) => [v.ref.name, v.port?.name ?? null, v.visits.map((x) => [x.arrived, x.left])]);

  it("joins arrival and departure into one visit, most recent port first", () => {
    const a = voyage(["Rotterdam", 1], "2026-11-01", ["Hamburg", 2], "2026-11-03");
    const b = voyage(["Hamburg", 2], "2026-11-05", ["Rotterdam", 1], "2026-11-07");
    expect(list([b, a])).toEqual([
      ["Rotterdam", "Rotterdam", [["2026-11-07", null], [null, "2026-11-01"]]],
      ["Hamburg", "Hamburg", [["2026-11-03", "2026-11-05"]]],
    ]);
  });
  it("does not count a port that is still ahead", () => {
    expect(list([voyage(["Rotterdam", 1], "2026-12-20", ["Oslo", 3], null)]).map((x) => x[0])).toEqual(["Rotterdam"]);
    expect(list([voyage(["Rotterdam", 1], "2026-12-20", ["Oslo", 3], "2026-12-24")]).map((x) => x[0])).toEqual(["Rotterdam"]);
    expect(list([voyage(["Rotterdam", 1], "2027-01-01", ["Oslo", 3], null)])).toEqual([]);
  });
  it("keeps ports without a position, and joins them with the listed port of that name", () => {
    const a = voyage(["Hamburg", null], "2026-11-01", ["Ergens", null], "2026-11-03");
    const b = voyage(["Hamburg", 2], "2026-11-10", ["Oslo", 3], "2026-11-12", 2);
    expect(list([a, b])).toEqual([
      ["Oslo", "Oslo", [["2026-11-12", null]]],
      ["Hamburg", "Hamburg", [[null, "2026-11-10"], [null, "2026-11-01"]]],
      ["Ergens", null, [["2026-11-03", null]]],
    ]);
  });
  it("tells ports with the same number apart", () => {
    expect(list([voyage(["Lekki", 7], "2026-11-01", ["Escravos", 7], "2026-11-02")]).map((x) => x[1])).toEqual(["Escravos", "Lekki"]);
  });
});
