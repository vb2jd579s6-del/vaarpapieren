import type { SeaService } from "./seaTime";

const pad = (n: number) => String(n).padStart(2, "0");

/** The days of a month (1–12) as ISO dates, after the empty cells of a week that starts on Monday. */
export function monthGrid(year: number, month: number): (string | null)[] {
  const offset = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const length = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return [...Array<null>(offset).fill(null), ...Array.from({ length }, (_, i) => `${year}-${pad(month)}-${pad(i + 1)}`)];
}

export interface AboardDay {
  service: SeaService;
  /** False for days still to come. */
  done: boolean;
}

/**
 * The period aboard on `date`, or null. A period without a sign-off date runs on to
 * `expectedEnd`: the planned date, else the day the internship goal is reached.
 */
export function aboardOn(services: SeaService[], date: string, today: string, expectedEnd: (s: SeaService) => string | null): AboardDay | null {
  for (const service of services) {
    const expected = expectedEnd(service);
    const end = service.sign_off ?? (expected && expected > today ? expected : today);
    if (service.sign_on <= date && date <= end) return { service, done: date <= today };
  }
  return null;
}
