import { addDays, daysBetween, isValidIsoDate } from "./dates";
import type { OverviewItem } from "./overview";
import { daysInWindow, mergeIntervals, type Interval, type SeaService } from "./seaTime";

export const DEFAULT_INTERNSHIP_GOAL = 150;
export const MAX_INTERNSHIP_GOAL = 2000;

/** Far enough ahead to stand for "still aboard, no end yet". */
const OPEN_END = "2999-12-31";
const BEGINNING = "1900-01-01";

/** The internship itself, first and last day included. All sea time within it counts, on any vessel. */
export interface InternshipPeriod {
  from: string;
  to: string;
}

/** Stored as an ISO 8601 interval, "2026-09-01/2027-01-31". Null when missing or not a real period. */
export function parseInternshipPeriod(text: string | undefined): InternshipPeriod | null {
  const [from = "", to = "", ...rest] = (text ?? "").split("/");
  return rest.length === 0 && isValidIsoDate(from) && isValidIsoDate(to) && from <= to ? { from, to } : null;
}

export const formatInternshipPeriod = (p: InternshipPeriod | null) => (p ? `${p.from}/${p.to}` : "");

/** With an internship period, whatever overlaps it counts; without one, the periods ticked by hand. */
export function countsForInternship(s: SeaService, period: InternshipPeriod | null): boolean {
  return period ? s.sign_on <= period.to && (s.sign_off ?? OPEN_END) >= period.from : s.counts_for_internship === 1;
}

const counted = (services: SeaService[], period: InternshipPeriod | null) => services.filter((s) => countsForInternship(s, period));

export function isInternshipGoal(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= MAX_INTERNSHIP_GOAL;
}

/** Internship days up to and including `date`; whoever is still aboard is taken to stay until then. */
export function internshipDaysOn(services: SeaService[], date: string, period: InternshipPeriod | null = null): number {
  return daysInWindow(counted(services, period), period?.from ?? BEGINNING, period && period.to < date ? period.to : date);
}

/**
 * The day on which the goal is reached: the earliest date to sign off. Sign-on and sign-off day
 * both count. Null when the goal cannot be reached without another period aboard, or not before
 * the internship ends.
 */
export function internshipGoalDate(services: SeaService[], goal: number, period: InternshipPeriod | null = null): string | null {
  const { from, to } = period ?? { from: BEGINNING, to: OPEN_END };
  const intervals = counted(services, period).map((s): Interval => {
    const end = s.sign_off ?? OPEN_END;
    return [s.sign_on < from ? from : s.sign_on, end > to ? to : end];
  });
  let left = goal;
  for (const [start, end] of mergeIntervals(intervals)) {
    const days = daysBetween(start, end) + 1;
    if (days >= left) return addDays(start, left - 1);
    left -= days;
  }
  return null;
}

export interface InternshipStatus {
  goal: number;
  days: number;
  missing: number;
  goalDate: string | null;
  /** The counted period without a sign-off date; may still have to start. */
  period: SeaService | null;
  /** The internship period, when one is set. */
  internship: InternshipPeriod | null;
  /** Days by the end of the internship when nothing changes; null without an internship period. */
  daysAtEnd: number | null;
  /** Days so far per vessel, first vessel first. A day aboard two vessels is in both. */
  vessels: [string, number][];
}

/** Null when there is no internship period and no period aboard counts for one. */
export function internshipStatus(services: SeaService[], goal: number, today: string, internship: InternshipPeriod | null = null): InternshipStatus | null {
  const own = counted(services, internship).sort((a, b) => (a.sign_on < b.sign_on ? -1 : 1));
  if (own.length === 0 && !internship) return null;
  const days = internshipDaysOn(own, today, internship);
  const byVessel = new Map<number, SeaService[]>();
  for (const s of own) byVessel.set(s.vessel_id, [...(byVessel.get(s.vessel_id) ?? []), s]);
  return {
    goal,
    days,
    missing: Math.max(0, goal - days),
    goalDate: internshipGoalDate(own, goal, internship),
    period: own.filter((s) => s.sign_off === null).pop() ?? null,
    internship,
    daysAtEnd: internship && internshipDaysOn(own, internship.to, internship),
    vessels: [...byVessel.values()].map((list): [string, number] => [list[0].vessel_name, internshipDaysOn(list, today, internship)]).filter(([, d]) => d > 0),
  };
}

/** Documents whose current version is no longer valid on `date` (the expiry day itself still is). */
export function expiredOn(items: OverviewItem[], date: string): OverviewItem[] {
  return items.filter((i) => i.current.expiry_date !== null && i.current.expiry_date < date);
}
