import { describe, expect, it } from "vitest";
import { partSailed, SHIP_MS, shipPart } from "./underWay";
import type { Voyage } from "./voyages";

let nextId = 1;
const voyage = (departure: string, arrival: string | null, extra: Partial<Voyage> = {}): Voyage => {
  const [[departure_date, departure_time = null], [arrival_date = null, arrival_time = null]] = [departure.split(" "), arrival?.split(" ") ?? []];
  return {
    id: nextId++, vessel_id: 1, vessel_name: "MV Test", from_port: "Hamburg", from_port_id: 1, to_port: "Bergen", to_port_id: 2,
    departure_date, departure_time, arrival_date, arrival_time, distance_nm: null, cargo: null, notes: null, route: null, created_at: "", updated_at: "", ...extra,
  };
};
/** Local time, as the computer has it. */
const at = (text: string) => new Date(`${text.replace(" ", "T")}:00`);
const part = (v: Voyage, now: string, nm = 1000, others: Voyage[] = []) => partSailed(v, nm, [...others, v], at(now));

describe("partSailed", () => {
  it("is time since departure at 10 knots when no speed is known", () => {
    expect(part(voyage("2026-02-01 06:00", null), "2026-02-02 07:00")).toBeCloseTo(0.25);
  });
  it("goes on across midnight, also into a new year", () => {
    const v = voyage("2025-12-31 23:30", null);
    expect(part(v, "2025-12-31 23:59", 100)).toBeCloseTo(29 / 600);
    expect(part(v, "2026-01-01 00:00", 100)).toBeCloseTo(0.05);
    expect(part(v, "2026-01-01 00:30", 100)).toBeCloseTo(0.1);
  });
  it("starts today at the time of departure, or at noon without one", () => {
    const timed = voyage("2026-02-01 15:00", null);
    expect(part(timed, "2026-02-01 14:59")).toBeNull();
    expect(part(timed, "2026-02-01 15:00")).toBe(0);
    expect(part(timed, "2026-02-01 17:00", 100)).toBeCloseTo(0.2);
    const untimed = voyage("2026-02-01", null);
    expect(part(untimed, "2026-02-01 11:59")).toBeNull();
    expect(part(untimed, "2026-02-01 13:00", 100)).toBeCloseTo(0.1);
  });
  it("is null before departure, from the day of arrival on, and for a stay", () => {
    expect(part(voyage("2026-02-03", null), "2026-02-01 12:00")).toBeNull();
    const planned = voyage("2026-02-01 12:00", "2026-02-05 18:00");
    expect(part(planned, "2026-02-04 23:59")).toBeCloseTo(0.84, 2);
    expect(part(planned, "2026-02-05 00:00")).toBeNull();
    expect(part(planned, "2026-02-09 00:00")).toBeNull();
    expect(part(voyage("2026-02-01", null, { to_port: "Hamburg", to_port_id: 1, distance_nm: 0 }), "2026-02-02 12:00")).toBeNull();
  });
  it("goes by the distance of the user before that of the route", () => {
    expect(part(voyage("2026-02-01 12:00", null, { distance_nm: 480 }), "2026-02-02 12:00")).toBeCloseTo(0.5);
  });
  it("waits just before the port when it should have arrived", () => {
    expect(part(voyage("2026-02-01 12:00", null), "2026-03-01 12:00")).toBe(0.97);
  });
  it("is null without a length", () => {
    const v = voyage("2026-02-01 12:00", null);
    for (const nm of [0, -5, NaN]) expect(part(v, "2026-02-02 12:00", nm)).toBeNull();
  });

  describe("with a known speed", () => {
    const now = "2026-02-02 12:00"; // a day after departure
    const v = voyage("2026-02-01 12:00", null);
    const day = (nm: number | null, extra: Partial<Voyage> = {}) => voyage("2026-01-10 08:00", "2026-01-11 08:00", { distance_nm: nm, ...extra });

    it("takes the average of earlier voyages of the same vessel", () => {
      expect(part(v, now, 1000, [day(12 * 24), day(16 * 24)])).toBeCloseTo((14 * 24) / 1000);
      expect(part(v, now, 1000, [day(12 * 24), day(20 * 24, { vessel_id: 2 })])).toBeCloseTo((12 * 24) / 1000);
    });
    it("leaves out impossible speeds, and voyages without times or distance", () => {
      const useless = [
        day(2 * 24), day(31 * 24), day(null), day(0), day(400, { departure_time: null }), day(400, { arrival_time: null }),
        voyage("2026-01-10 08:00", "2026-01-10 08:00", { distance_nm: 50 }), voyage("2026-01-10 08:00", "2026-01-10 06:00", { distance_nm: 50 }),
      ];
      expect(part(v, now, 1000, useless)).toBeCloseTo(0.24);
      expect(part(v, now, 1000, [...useless, day(12 * 24)])).toBeCloseTo((12 * 24) / 1000);
    });
    it("leaves out later voyages, and the voyage itself", () => {
      const later = voyage("2026-02-10 08:00", "2026-02-11 08:00", { distance_nm: 480 });
      expect(part(v, now, 1000, [later])).toBeCloseTo(0.24);
      const own = voyage("2026-02-01 12:00", "2026-02-03 12:00", { distance_nm: 960 });
      expect(part(own, now)).toBeCloseTo(0.25);
    });
  });
});

describe("shipPart", () => {
  it("sails from the start to the part, and stays there", () => {
    expect(shipPart(-100, 0.6)).toBe(0);
    expect(shipPart(0, 0.6)).toBe(0);
    expect(shipPart(SHIP_MS / 2, 0.6)).toBeCloseTo(0.3);
    expect(shipPart(SHIP_MS, 0.6)).toBe(0.6);
    expect(shipPart(SHIP_MS * 10, 0.6)).toBe(0.6);
  });
  it("only goes forward, slowly at both ends", () => {
    const steps = Array.from({ length: 61 }, (_, i) => shipPart((i * SHIP_MS) / 60, 0.6));
    steps.slice(1).forEach((s, i) => expect(s).toBeGreaterThan(steps[i]));
    expect(steps[60]).toBe(0.6);
    expect(steps[1]).toBeLessThan(0.6 / 60);
    expect(steps[60] - steps[59]).toBeLessThan(0.6 / 60);
  });
});
