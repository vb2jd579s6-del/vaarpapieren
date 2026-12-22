import { addDays, daysBetween } from "./dates";
import type { OverviewItem } from "./overview";
import { daysInWindow, mergeIntervals, type SeaService } from "./seaTime";

export const DEFAULT_INTERNSHIP_GOAL = 150;
export const MAX_INTERNSHIP_GOAL = 2000;

/** Far enough ahead to stand for "still aboard, no end yet". */
const OPEN_END = "2999-12-31";
const BEGINNING = "1900-01-01";

const counted = (services: SeaService[]) => services.filter((s) => s.counts_for_internship === 1);

export function isInternshipGoal(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= MAX_INTERNSHIP_GOAL;
}

/** Internship days up to and including `date`; whoever is still aboard is taken to stay until then. */
export function internshipDaysOn(services: SeaService[], date: string): number {
  return daysInWindow(counted(services), BEGINNING, date);
}

/**
 * The day on which the goal is reached: the earliest date to sign off. Sign-on and sign-off day
 * both count. Null when the goal cannot be reached without another period aboard.
 */
export function internshipGoalDate(services: SeaService[], goal: number): string | null {
  let left = goal;
  for (const [start, end] of mergeIntervals(counted(services).map((s) => [s.sign_on, s.sign_off ?? OPEN_END]))) {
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
}

/** Null when no period counts for an internship. */
export function internshipStatus(services: SeaService[], goal: number, today: string): InternshipStatus | null {
  const own = counted(services);
  if (own.length === 0) return null;
  const days = internshipDaysOn(own, today);
  const open = own.filter((s) => s.sign_off === null).sort((a, b) => (a.sign_on < b.sign_on ? 1 : -1));
  return { goal, days, missing: Math.max(0, goal - days), goalDate: internshipGoalDate(own, goal), period: open[0] ?? null };
}

/** Documents whose current version is no longer valid on `date` (the expiry day itself still is). */
export function expiredOn(items: OverviewItem[], date: string): OverviewItem[] {
  return items.filter((i) => i.current.expiry_date !== null && i.current.expiry_date < date);
}
