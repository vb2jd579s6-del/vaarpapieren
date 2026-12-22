import { describe, expect, it } from "vitest";
import type { SeaService } from "./seaTime";
import { missingVoyages, overlapping, parseDistance, parseTime, placeOn, portStays, stayLength, type Voyage } from "./voyages";

const service = (on: string, off: string | null, vessel = 1): SeaService => ({
  id: 1, vessel_id: vessel, vessel_name: "MV Test", vessel_type: null, imo_number: null, rank: null, sign_on: on, sign_off: off, notes: null,
  counts_for_internship: 0, planned_sign_off: null, created_at: "", updated_at: "",
});
let nextId = 1;
const voyage = (from: string, departure: string, to: string, arrival: string | null, extra: Partial<Voyage> = {}): Voyage => ({
  id: nextId++, vessel_id: 1, vessel_name: "MV Test", from_port: from, from_port_id: null, to_port: to, to_port_id: null,
  departure_date: departure, departure_time: null, arrival_date: arrival, arrival_time: null, distance_nm: null, cargo: null, notes: null, created_at: "", updated_at: "", ...extra,
});
const TODAY = "2026-12-22";
const short = (voyages: Voyage[], services: SeaService[]) => portStays(voyages, services).map((s) => [s.port.name, s.from, s.to]);

describe("port stays", () => {
  const first = voyage("Rotterdam", "2026-11-03", "Hamburg", "2026-11-05");
  const second = voyage("Hamburg", "2026-11-08", "Oslo", "2026-11-10");

  it("run from joining to the first departure, between voyages, and on after the last arrival", () => {
    expect(short([second, first], [service("2026-11-01", null)])).toEqual([
      ["Rotterdam", "2026-11-01", "2026-11-03"], ["Hamburg", "2026-11-05", "2026-11-08"], ["Oslo", "2026-11-10", null],
    ]);
  });
  it("end when signing off, and start again when joining later", () => {
    const later = voyage("Hamburg", "2027-02-03", "Oslo", "2027-02-05");
    expect(short([first, later], [service("2026-11-03", "2026-11-06"), service("2027-02-01", null)])).toEqual([
      ["Hamburg", "2026-11-05", "2026-11-06"], ["Hamburg", "2027-02-01", "2027-02-03"], ["Oslo", "2027-02-05", null],
    ]);
  });
  it("are unknown when a voyage is missing, which is reported", () => {
    const other = voyage("Bergen", "2026-11-12", "Oslo", null);
    const services = [service("2026-11-03", null)];
    expect(short([first, other], services)).toEqual([]);
    expect([...missingVoyages([first, other], services)]).toEqual([[other.id, "Hamburg"]]);
    // Having been away in between explains another port.
    expect(missingVoyages([first, other], [service("2026-11-03", "2026-11-06"), service("2026-11-11", null)]).size).toBe(0);
    expect(missingVoyages([first, second], services).size).toBe(0);
  });
  it("recognise a port by name, and by number when both have one", () => {
    const a = voyage("Rotterdam", "2026-11-03", "Antwerpen", "2026-11-05", { to_port_id: 7 });
    expect(short([a, voyage("Antwerpen", "2026-11-08", "X", null, { from_port_id: 7 })], [])).toEqual([["Antwerpen", "2026-11-05", "2026-11-08"]]);
    expect(short([a, voyage("antwerpen ", "2026-11-08", "X", null)], [])).toHaveLength(1);
    expect(short([a, voyage("Antwerpen", "2026-11-08", "X", null, { from_port_id: 8 })], [])).toHaveLength(0);
    // Two ports with one number, as Lekki and Escravos have in the index.
    expect(short([a, voyage("Lekki", "2026-11-08", "X", null, { from_port_id: 7 })], [])).toHaveLength(0);
  });
  it("keep vessels apart", () => {
    const elsewhere = { ...voyage("Hamburg", "2026-11-06", "Kiel", "2026-11-07"), vessel_id: 2 };
    expect(short([first, second, elsewhere], [])).toEqual([["Hamburg", "2026-11-05", "2026-11-08"]]);
  });
  it("have a length in days, and in hours when both times are known", () => {
    const [stay] = portStays([{ ...first, arrival_time: "18:00" }, { ...second, departure_time: "06:30" }], []);
    expect(stayLength(stay, TODAY)).toEqual({ days: 2, hours: 13 });
    expect(stayLength({ ...stay, toTime: null }, TODAY)).toEqual({ days: 3, hours: null });
    expect(stayLength({ ...stay, to: null, toTime: null }, TODAY)).toEqual({ days: 47, hours: null });
  });
});

describe("place on a day", () => {
  const list = [voyage("A", "2026-12-10", "B", "2026-12-12"), voyage("B", "2026-12-14", "C", null)];
  const stays = portStays(list, [service("2026-12-08", null)]);
  const on = (date: string) => {
    const { voyage, stay } = placeOn(list, stays, date, TODAY);
    return [voyage?.to_port ?? null, stay?.port.name ?? null];
  };
  it("is in port, at sea, or both on the day of arrival or departure", () => {
    expect(["2026-12-07", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14", "2026-12-22", "2026-12-23"].map(on)).toEqual([
      [null, null], [null, "A"], ["B", "A"], ["B", null], ["B", "B"], [null, "B"], ["C", "B"], ["C", null], [null, null],
    ]);
  });
});

describe("voyage input", () => {
  it("finds voyages at the same time on the same vessel", () => {
    const list = [voyage("A", "2026-12-10", "B", "2026-12-12"), voyage("B", "2026-12-14", "C", null)];
    const check = (departure_date: string, arrival_date: string | null, vessel_id = 1, own: number | null = null) => overlapping(list, { vessel_id, departure_date, arrival_date }, own)?.to_port;
    expect(check("2026-12-12", "2026-12-14")).toBeUndefined();
    expect(check("2026-12-11", "2026-12-13")).toBe("B");
    expect(check("2026-12-10", "2026-12-12")).toBe("B");
    expect(check("2026-12-08", null)).toBe("B");
    expect(check("2026-12-16", "2026-12-18")).toBe("C");
    expect(check("2026-12-16", "2026-12-18", 2)).toBeUndefined();
    expect(check("2026-12-10", "2026-12-12", 1, list[0].id)).toBeUndefined();
    // Two short trips on one day.
    expect(overlapping([voyage("A", "2026-12-01", "B", "2026-12-01")], { vessel_id: 1, departure_date: "2026-12-01", arrival_date: "2026-12-01" }, null)).toBeUndefined();
  });
  it("reads times and distances", () => {
    expect(["8:30", "08.30", "0830", "23:59"].map(parseTime)).toEqual(["08:30", "08:30", "08:30", "23:59"]);
    expect(["24:00", "12:60", "8", "abc", ""].map(parseTime)).toEqual([null, null, null, null, null]);
    expect(["250", "8288,5", "12.5"].map(parseDistance)).toEqual([250, 8288.5, 12.5]);
    expect(["1.234", "0", "-5", "", "x"].map(parseDistance)).toEqual([null, null, null, null, null]);
  });
});
