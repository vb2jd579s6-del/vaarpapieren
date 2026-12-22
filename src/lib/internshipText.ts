import { t } from "../i18n";
import { longDate } from "./dateText";
import type { InternshipStatus } from "./domain/internship";

/** Why there is no date on which the goal is reached: the internship is too short, or a period is missing. */
export function noGoalDateText({ goal, missing, internship, daysAtEnd, period }: InternshipStatus, today: string): string {
  if (internship && daysAtEnd !== null && (period || internship.to <= today)) {
    return t.start.shortAtEnd(longDate(internship.to), daysAtEnd, goal - daysAtEnd);
  }
  return t.start.needPeriod(missing);
}

/** "MV Noordzee: 63 dagen · MT Voorbeeld: 20 dagen" */
export const vesselDaysText = (vessels: [string, number][]) => vessels.map(([name, days]) => `${name}: ${t.seaTime.days(days)}`).join(" · ");
