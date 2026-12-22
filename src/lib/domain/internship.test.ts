import { describe, expect, it } from "vitest";
import { aboardOn, monthGrid } from "./calendarGrid";
import { expiredOn, internshipDaysOn, internshipGoalDate, internshipStatus, isInternshipGoal, parseInternshipPeriod } from "./internship";
import type { OverviewItem } from "./overview";
import type { SeaService } from "./seaTime";

const s = (id: number, on: string, off: string | null, counts = 1, planned: string | null = null): SeaService => ({
  id, vessel_id: id, vessel_name: `Ship ${id}`, vessel_type: null, imo_number: null, rank: null, sign_on: on, sign_off: off, notes: null,
  counts_for_internship: counts, planned_sign_off: planned, created_at: "", updated_at: "",
});
const TODAY = "2026-12-22";

describe("internship days", () => {
  it("counts sign-on and sign-off day: 150 days from 1 March is 28 July", () => {
    expect(internshipGoalDate([s(1, "2027-03-01", null)], 150)).toBe("2027-07-28");
    expect(internshipDaysOn([s(1, "2027-03-01", null)], "2027-07-28")).toBe(150);
  });
  it("gives today's count, what is missing and the earliest date", () => {
    expect(internshipStatus([s(1, "2026-10-21", null)], 150, TODAY)).toMatchObject({ days: 63, missing: 87, goalDate: "2027-03-19", period: { id: 1 } });
  });
  it("adds up several periods and skips those that do not count", () => {
    const list = [s(1, "2026-10-21", null), s(2, "2026-01-01", "2026-03-31"), s(3, "2025-01-01", "2025-12-31", 0)];
    // 90 earlier days, so 60 more from 21 October.
    expect(internshipStatus(list, 150, TODAY)).toMatchObject({ days: 153, missing: 0, goalDate: "2026-12-19" });
  });
  it("counts a day aboard two vessels once", () => {
    expect(internshipGoalDate([s(1, "2026-01-01", "2026-01-31"), s(2, "2026-01-20", null)], 40)).toBe("2026-02-09");
  });
  it("has no date when the goal needs another period", () => {
    expect(internshipStatus([s(1, "2026-01-01", "2026-01-31")], 150, TODAY)).toMatchObject({ days: 31, missing: 119, goalDate: null, period: null });
  });
  it("knows a period that still has to start", () => {
    expect(internshipStatus([s(1, "2027-01-01", null)], 150, TODAY)).toMatchObject({ days: 0, missing: 150, goalDate: "2027-05-30", period: { id: 1 } });
  });
  it("is absent without counted periods", () => {
    expect(internshipStatus([s(1, "2026-01-01", null, 0)], 150, TODAY)).toBeNull();
  });
  it("accepts whole goals only", () => {
    expect([1, 150, 2000].every(isInternshipGoal)).toBe(true);
    expect([0, -1, 1.5, 2001, NaN].some(isInternshipGoal)).toBe(false);
  });
});

describe("internship period", () => {
  const period = { from: "2026-09-01", to: "2027-01-31" };
  it("counts all sea time within it on any vessel, ticked or not, and nothing outside", () => {
    // 1-30 September (30 of the days aboard ship 1) and 21 October to today (63).
    const list = [s(1, "2026-08-01", "2026-09-30", 0), s(2, "2026-10-21", null, 0), s(3, "2026-01-01", "2026-03-31", 1)];
    expect(internshipStatus(list, 120, TODAY, period)).toMatchObject({
      days: 93, missing: 27, goalDate: "2027-01-18", period: { id: 2 }, daysAtEnd: 133, vessels: [["Ship 1", 30], ["Ship 2", 63]],
    });
  });
  it("has no goal date after the last day, which itself still counts", () => {
    const list = [s(1, "2026-10-21", null)];
    expect(internshipDaysOn(list, "2027-06-01", period)).toBe(103);
    expect(internshipGoalDate(list, 103, period)).toBe("2027-01-31");
    expect(internshipGoalDate(list, 104, period)).toBeNull();
  });
  it("ignores an open period that starts after the internship", () => {
    expect(internshipStatus([s(1, "2027-03-01", null)], 150, TODAY, period)).toMatchObject({ days: 0, period: null, daysAtEnd: 0, vessels: [] });
  });
  it("works before the internship starts and without any sea time", () => {
    expect(internshipStatus([s(1, "2026-08-01", null)], 150, "2026-08-15", period)).toMatchObject({ days: 0, goalDate: "2027-01-28" });
    expect(internshipStatus([], 150, TODAY, period)).toMatchObject({ days: 0, missing: 150, goalDate: null });
  });
  it("reads only real periods", () => {
    expect(parseInternshipPeriod("2026-09-01/2027-01-31")).toEqual(period);
    for (const bad of [undefined, "", "2026-09-01", "2027-01-31/2026-09-01", "2026-02-30/2026-03-01", "2026-01-01/2026-02-01/x"]) expect(parseInternshipPeriod(bad)).toBeNull();
  });
});

describe("documents on a chosen date", () => {
  const item = (expiry_date: string | null) => ({ current: { expiry_date } }) as OverviewItem;
  it("calls a document expired only after its expiry day", () => {
    const items = [item("2027-02-14"), item(null), item("2027-05-09")];
    expect(expiredOn(items, "2027-02-14")).toHaveLength(0);
    expect(expiredOn(items, "2027-02-15")).toHaveLength(1);
    expect(expiredOn(items, "2028-01-01")).toHaveLength(2);
  });
});

describe("calendar", () => {
  it("starts weeks on Monday and handles leap years", () => {
    const december = monthGrid(2026, 12);
    expect(december.slice(0, 3)).toEqual([null, "2026-12-01", "2026-12-02"]);
    expect(december).toHaveLength(32);
    expect(monthGrid(2028, 2).pop()).toBe("2028-02-29");
    expect(monthGrid(2027, 2)[0]).toBe("2027-02-01");
  });
  it("shows days aboard, done and expected", () => {
    const list = [s(1, "2026-10-21", null, 1, "2027-03-26"), s(2, "2026-01-01", "2026-03-31")];
    const on = (date: string) => aboardOn(list, date, TODAY, (x) => x.planned_sign_off);
    expect(on("2026-12-22")).toMatchObject({ done: true, service: { id: 1 } });
    expect(on("2027-03-26")).toMatchObject({ done: false });
    expect(on("2027-03-27")).toBeNull();
    expect(on("2026-03-31")).toMatchObject({ done: true, service: { id: 2 } });
    expect(on("2026-05-01")).toBeNull();
    expect(aboardOn(list, "2026-12-23", TODAY, () => null)).toBeNull();
  });
});
