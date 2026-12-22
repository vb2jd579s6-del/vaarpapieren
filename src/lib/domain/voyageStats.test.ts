import { describe, expect, it } from "vitest";
import type { Port } from "./ports";
import type { SeaService } from "./seaTime";
import { visitedPorts } from "./visitedPorts";
import { voyageStats } from "./voyageStats";
import { portStays, type Voyage } from "./voyages";

const TODAY = "2026-12-22";
const port = (id: number, name: string, country: string): Port => ({ id, name, otherNames: [], country, locode: "", lat: 52, lon: 4, size: 1 });
const ports = [port(1, "Rotterdam", "NL"), port(2, "Hamburg", "DE"), port(3, "Moerdijk", "NL"), port(4, "Santos", "BR")];
const service: SeaService = {
  id: 1, vessel_id: 1, vessel_name: "MV Test", vessel_type: null, imo_number: null, rank: null, sign_on: "2026-11-01", sign_off: null, notes: null,
  counts_for_internship: 0, planned_sign_off: null, created_at: "", updated_at: "",
};
let nextId = 1;
const voyage = (from: string, departure: string, to: string, arrival: string | null, extra: Partial<Voyage> = {}): Voyage => {
  const id = (name: string) => ports.find((p) => p.name === name)?.id ?? null;
  return {
    id: nextId++, vessel_id: 1, vessel_name: "MV Test", from_port: from, from_port_id: id(from), to_port: to, to_port_id: id(to),
    departure_date: departure, departure_time: null, arrival_date: arrival, arrival_time: null, distance_nm: null, cargo: null, notes: null, route: null, created_at: "", updated_at: "", ...extra,
  };
};
const stats = (voyages: Voyage[]) => voyageStats(voyages, portStays(voyages, [service]), visitedPorts(voyages, ports, TODAY), TODAY);

describe("voyage statistics", () => {
  it("counts ports, countries, miles and days up to today", () => {
    const s = stats([
      voyage("Rotterdam", "2026-11-01", "Hamburg", "2026-11-03", { distance_nm: 305.5 }),
      voyage("Hamburg", "2026-11-05", "Moerdijk", "2026-11-08", { distance_nm: 300 }),
      voyage("Moerdijk", "2026-11-10", "Santos", "2026-11-26"),
      voyage("Santos", "2026-12-20", "Ergenshuizen", null, { distance_nm: 5000 }),
    ]);
    expect(s).toMatchObject({ ports: 4, countries: ["NL", "BR", "DE"], withoutCountry: 0, arrived: 3, withMiles: 2, miles: 606 });
    expect(s.daysAtSea).toBe(2 + 3 + 16 + 2);
    expect(s.daysInPort).toBe(2 + 2 + 24);
    expect(s.longest).toMatchObject({ voyage: { to_port: "Santos" }, length: { days: 16 } });
  });
  it("leaves out what is still ahead", () => {
    const s = stats([voyage("Rotterdam", "2026-12-20", "Hamburg", "2026-12-27", { distance_nm: 300 }), voyage("Hamburg", "2026-12-29", "Santos", null)]);
    expect(s).toMatchObject({ ports: 1, arrived: 0, miles: 0, daysAtSea: 2, longest: null });
    expect(s.daysInPort).toBe(49); // on board in Rotterdam since 1 November
  });
  it("adds up hours when times are known", () => {
    const short = (day: string) => voyage("Rotterdam", day, "Moerdijk", day, { departure_time: "06:00", arrival_time: "18:00" });
    expect(stats([short("2026-11-02"), short("2026-11-04"), short("2026-11-06"), short("2026-11-08")]).daysAtSea).toBe(2);
  });
  it("counts ports that are not in the list, without a country, and picks the farther of two equally long voyages", () => {
    const s = stats([
      voyage("Rotterdam", "2026-11-02", "Ergenshuizen", "2026-11-04", { distance_nm: 100 }),
      voyage("Ergenshuizen", "2026-11-05", "Hamburg", "2026-11-07", { distance_nm: 400 }),
    ]);
    expect(s).toMatchObject({ ports: 3, withoutCountry: 1, longest: { voyage: { to_port: "Hamburg" } } });
  });
  it("counts a stay as time in port only", () => {
    const s = stats([
      voyage("Rotterdam", "2026-11-01", "Hamburg", "2026-11-03", { distance_nm: 300 }),
      voyage("Hamburg", "2026-11-05", "Hamburg", "2026-11-25", { distance_nm: 0 }),
      voyage("Hamburg", "2026-11-25", "Moerdijk", "2026-11-28"),
      voyage("Moerdijk", "2026-11-28", "Moerdijk", null, { distance_nm: 0 }),
    ]);
    expect(s).toMatchObject({ ports: 3, arrived: 2, withMiles: 1, miles: 300, daysAtSea: 5, daysInPort: 2 + 20 + 24, longest: { voyage: { to_port: "Moerdijk" } } });
  });
  it("never counts the estimated length of a route", () => {
    const route = JSON.stringify({ points: [[53.5, 10], [52, 4]], via: [], nm: 795 });
    const sailed = (route: string | null) => [
      voyage("Rotterdam", "2026-11-01", "Hamburg", "2026-11-03", { id: 1, distance_nm: 300, route }),
      voyage("Hamburg", "2026-11-05", "Moerdijk", "2026-11-07", { id: 2, route }),
      voyage("Moerdijk", "2026-12-20", "Santos", null, { id: 3, route }),
    ];
    const s = stats(sailed(route));
    expect(s).toMatchObject({ arrived: 2, withMiles: 1, miles: 300 });
    // Of two equally long voyages, only a distance of the user makes one the farthest.
    expect(s.longest?.voyage.id).toBe(1);
    expect({ ...s, longest: s.longest?.length }).toEqual({ ...stats(sailed(null)), longest: s.longest?.length });
  });
  it("is empty without voyages", () => {
    expect(voyageStats([], [], [], TODAY)).toMatchObject({ ports: 0, countries: [], arrived: 0, miles: 0, daysAtSea: 0, daysInPort: 0, longest: null });
  });
});
