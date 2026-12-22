import { describe, expect, it } from "vitest";
import type { Port } from "./ports";
import type { Voyage } from "./voyages";
import { visitedPorts } from "./visitedPorts";

const port = (id: number, name: string): Port => ({ id, name, otherNames: [], country: "NL", locode: "", lat: 52, lon: 4, size: 1 });
let nextId = 1;
const voyage = (from: [string, number | null], departure: string, to: [string, number | null], arrival: string | null, vessel = 1): Voyage => ({
  id: nextId++, vessel_id: vessel, vessel_name: `Ship ${vessel}`, from_port: from[0], from_port_id: from[1], to_port: to[0], to_port_id: to[1],
  departure_date: departure, departure_time: null, arrival_date: arrival, arrival_time: null, distance_nm: null, cargo: null, notes: null, route: null, created_at: "", updated_at: "",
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
  it("makes a stay part of the visit, or a visit of its own", () => {
    const lay = (from: string, to: string | null): Voyage => ({ ...voyage(["Hamburg", 2], from, ["Hamburg", 2], to), distance_nm: 0 });
    const a = voyage(["Rotterdam", 1], "2026-11-01", ["Hamburg", 2], "2026-11-03");
    const b = voyage(["Hamburg", 2], "2026-11-20", ["Oslo", 3], null);
    const hamburg = (voyages: Voyage[]) => list(voyages).find((x) => x[0] === "Hamburg")![2];
    expect(hamburg([a, lay("2026-11-05", "2026-11-15"), b])).toEqual([["2026-11-03", "2026-11-20"]]);
    expect(hamburg([a, lay("2026-11-05", "2026-11-15")])).toEqual([["2026-11-03", null]]);
    expect(hamburg([lay("2026-11-05", "2026-11-15")])).toEqual([["2026-11-05", "2026-11-15"]]);
    expect(hamburg([lay("2026-11-05", "2026-11-10"), lay("2026-11-10", null)])).toEqual([["2026-11-05", null]]);
    expect(hamburg([lay("2026-11-05", "2026-11-15"), b])).toEqual([["2026-11-05", "2026-11-20"]]);
  });
  it("tells ports with the same number apart", () => {
    expect(list([voyage(["Lekki", 7], "2026-11-01", ["Escravos", 7], "2026-11-02")]).map((x) => x[1])).toEqual(["Escravos", "Lekki"]);
  });
});
