import { describe, expect, it } from "vitest";
import { internshipReport } from "./internshipReport";
import type { Port } from "./ports";
import type { SeaService } from "./seaTime";
import type { Voyage } from "./voyages";

const service = (id: number, vessel_id: number, sign_on: string, sign_off: string | null, counts = 1): SeaService => ({
  id, vessel_id, vessel_name: `MV ${vessel_id}`, vessel_type: "cargo", imo_number: null, rank: null, sign_on, sign_off, notes: null, counts_for_internship: counts, planned_sign_off: null, created_at: "", updated_at: "",
});
const port = (id: number, name: string, country: string): Port => ({ id, name, otherNames: [], country, locode: "", lat: 0, lon: 0, size: 1 });
const ports = [port(1, "Hamburg", "DE"), port(2, "Bergen", "NO"), port(3, "Antwerpen", "BE")];
const numberOf = (name: string) => ports.find((p) => p.name === name)?.id ?? null;
const voyage = (id: number, vessel_id: number, from: string, to: string, departure: string, arrival: string | null, miles: number | null): Voyage => ({
  id, vessel_id, vessel_name: `MV ${vessel_id}`, from_port: from, from_port_id: numberOf(from), to_port: to, to_port_id: numberOf(to),
  departure_date: departure, departure_time: null, arrival_date: arrival, arrival_time: null, distance_nm: miles, cargo: null, notes: null, route: null, created_at: "", updated_at: "",
});

describe("internshipReport", () => {
  it("is empty while no day counts", () => {
    expect(internshipReport([], [], ports, 100, null, "2026-06-01")).toBeNull();
    expect(internshipReport([service(1, 1, "2026-01-01", "2026-01-31", 0)], [], ports, 100, null, "2026-06-01")).toBeNull();
    // Has yet to start.
    expect(internshipReport([service(1, 1, "2026-07-01", null)], [], ports, 100, null, "2026-06-01")).toBeNull();
  });

  it("takes only voyages made during a period that counts", () => {
    const services = [service(1, 1, "2026-03-01", "2026-03-20"), service(2, 2, "2026-04-01", "2026-04-30", 0)];
    const voyages = [
      voyage(3, 2, "Bergen", "Hamburg", "2026-04-05", "2026-04-08", 400),
      voyage(2, 1, "Bergen", "Hamburg", "2026-03-10", "2026-03-13", 420.4),
      voyage(1, 1, "Hamburg", "Bergen", "2026-03-03", "2026-03-06", null),
      voyage(4, 1, "Hamburg", "Bergen", "2026-05-01", "2026-05-04", 420),
    ];
    const r = internshipReport(services, voyages, ports, 100, null, "2026-06-01")!;
    expect(r).toMatchObject({ days: 20, missing: 80, from: "2026-03-01", to: "2026-03-20", miles: 420, withoutMiles: 1, ports: 2, countries: 2, withoutCountry: 0, partly: 0 });
    expect(r.voyages.map((v) => v.id)).toEqual([1, 2]);
    expect(r.services.map((s) => s.days)).toEqual([20]);
    // Six at sea; in port from joining, between the voyages, and until signing off.
    expect([r.daysAtSea, r.daysInPort]).toEqual([6, 2 + 4 + 7]);
  });

  it("counts time only within the internship, but lists a voyage across its end as a whole", () => {
    const services = [service(1, 1, "2026-01-01", null)];
    const voyages = [
      voyage(1, 1, "Hamburg", "Bergen", "2025-12-20", "2025-12-28", 400),
      voyage(2, 1, "Bergen", "Antwerpen", "2026-01-28", "2026-02-04", 700),
      voyage(3, 1, "Antwerpen", "Hamburg", "2026-02-26", "2026-03-05", 300),
    ];
    const r = internshipReport(services, voyages, ports, 20, { from: "2026-02-01", to: "2026-02-28" }, "2026-06-01")!;
    expect(r).toMatchObject({ days: 28, missing: 0, from: "2026-02-01", to: "2026-02-28", miles: 1000, partly: 2, daysAtSea: 5, daysInPort: 22 });
    expect(r.voyages.map((v) => v.id)).toEqual([2, 3]);
    expect(r.voyages[0].departure_date).toBe("2026-01-28");
  });

  it("never counts the estimated length of a route", () => {
    const route = JSON.stringify({ points: [[53.5, 10], [60.4, 5.3]], via: [], nm: 795 });
    const report = (route: string | null) =>
      internshipReport(
        [service(1, 1, "2026-03-01", "2026-03-20")],
        [voyage(1, 1, "Hamburg", "Bergen", "2026-03-03", "2026-03-06", null), voyage(2, 1, "Bergen", "Hamburg", "2026-03-10", "2026-03-13", 420)].map((v) => ({ ...v, route })),
        ports, 100, null, "2026-06-01",
      )!;
    const r = report(route);
    expect(r).toMatchObject({ miles: 420, withoutMiles: 1 });
    expect(r.voyages.map((v) => v.distance_nm)).toEqual([null, 420]);
    expect({ ...r, voyages: [] }).toEqual({ ...report(null), voyages: [] });
  });

  it("goes up to today while still aboard and under way", () => {
    const r = internshipReport([service(1, 1, "2026-05-20", null)], [voyage(1, 1, "Hamburg", "Atlantis", "2026-05-28", null, 900)], ports, 100, null, "2026-06-01")!;
    expect(r).toMatchObject({ days: 13, to: null, miles: 0, ports: 1, countries: 1, daysAtSea: 4, daysInPort: 8 });
  });
});
