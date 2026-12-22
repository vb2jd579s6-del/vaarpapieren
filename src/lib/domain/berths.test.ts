import { describe, expect, it } from "vitest";
import { berthsPerVisit, headingTo, hullPath, isWithin, metresPerPixel, parseHeading, parseMetres, screenAngle, shifted, shipView, type Berth } from "./berths";
import { distance, project } from "./globe";
import type { PortVisit } from "./visitedPorts";

let nextId = 1;
const berth = (since_date: string, since_time: string | null = null, vessel_id = 1, port = "Harlingen", port_id: number | null = 5): Berth => ({
  id: nextId++, vessel_id, port, port_id, since_date, since_time, name: null, lat: 53.2, lon: 5.4, heading: 0, created_at: "", updated_at: "",
});
const visit = (arrived: string | null, left: string | null, vessel_id = 1): PortVisit => ({ vessel_id, vessel: `Ship ${vessel_id}`, arrived, left });
const port = { id: 5, name: "Harlingen" };

describe("berths", () => {
  it("reads sizes and headings as typed", () => {
    expect(parseMetres("89,95", 500)).toBe(89.95);
    expect(parseMetres(" 14.4 ", 100)).toBe(14.4);
    for (const bad of ["", "0", "0,5", "501", "1.234", "12m", "-3"]) expect(parseMetres(bad, 500), bad).toBeNull();
    expect(parseHeading("045")).toBe(45);
    expect(parseHeading("360")).toBe(0);
    for (const bad of ["", "361", "-1", "4,5", "noord"]) expect(parseHeading(bad), bad).toBeNull();
  });

  it("belong to the visit on their date, in order of time", () => {
    const visits = [visit("2026-12-01", null), visit("2026-11-01", "2026-11-05"), visit("2026-11-02", "2026-11-04", 2)];
    const [first, shiftedTo, now, other] = [berth("2026-11-01", "23:00"), berth("2026-11-03", "08:00"), berth("2026-12-02"), berth("2026-11-03", null, 2)];
    expect(berthsPerVisit([shiftedTo, now, first, other], port, visits)).toEqual([[now], [first, shiftedTo], [other]]);
  });
  it("go to the nearest visit when a voyage was changed, and never to another vessel or port", () => {
    const visits = [visit("2026-12-01", null), visit(null, "2026-11-05")];
    const [before, elsewhere, stranger] = [berth("2026-11-10"), berth("2026-11-01", null, 1, "Hamburg", 7), berth("2026-11-01", null, 9)];
    expect(berthsPerVisit([before, elsewhere, stranger], port, visits)).toEqual([[], [before]]);
  });
  it("tells whether a date is within a visit, the days of coming and going included", () => {
    expect(isWithin(visit("2026-11-01", "2026-11-05"), "2026-11-05")).toBe(true);
    expect(isWithin(visit("2026-11-01", "2026-11-05"), "2026-11-06")).toBe(false);
    expect(isWithin(visit("2026-11-01", null), "2027-01-01")).toBe(true);
    expect(isWithin(visit(null, "2026-11-05"), "2020-01-01")).toBe(true);
  });
});

describe("a vessel to scale", () => {
  const place = { lat: 53.18, lon: 5.41 };
  const view = shipView(place, 100);

  it("is as long on the screen as on the map", () => {
    // A minute of latitude is 1853 metres.
    const [a, b] = [project(view, place), project(view, { ...place, lat: place.lat + 1 / 60 })];
    expect(Math.hypot(b.x - a.x, b.y - a.y) * metresPerPixel(view)).toBeCloseTo(1853, -1);
  });
  it("has its bow up and stays within its size", () => {
    const path = hullPath(90, 14);
    expect(path.startsWith("M0 -45")).toBe(true);
    const numbers = path.match(/-?\d+(\.\d+)?/g)!.map(Number);
    expect(Math.max(...numbers)).toBe(45);
    expect(Math.min(...numbers)).toBe(-45);
    const across = numbers.filter((_, i) => i % 2 === 0);
    expect([Math.min(...across), Math.max(...across)]).toEqual([-7, 7]);
  });
  it("turns to where the handle is, also away from the middle", () => {
    expect(headingTo(view, place, 0, -10)).toBe(0);
    expect(headingTo(view, place, 10, 0)).toBe(90);
    expect(headingTo(view, place, -10, 0)).toBe(270);
    const far = { lat: 60, lon: 40 };
    const wide = { lat: 53, lon: 5, radius: 500 };
    const angle = (screenAngle(wide, far, 120) * Math.PI) / 180;
    expect(headingTo(wide, far, Math.sin(angle) * 1000, -Math.cos(angle) * 1000)).toBe(120);
  });
  it("moves along with the pointer", () => {
    const moved = shifted(view, place, 30, -40)!;
    const [from, to] = [project(view, place), project(view, moved)];
    expect(to.x - from.x).toBeCloseTo(30, 1);
    expect(to.y - from.y).toBeCloseTo(-40, 1);
    expect(distance(place, moved) * 6_371_000).toBeCloseTo(50 * metresPerPixel(view), 0);
  });
});
