import { countsForInternship, internshipDaysOn, type InternshipPeriod } from "./internship";
import type { Port } from "./ports";
import { mergeIntervals, type Interval, type SeaService } from "./seaTime";
import { visitedPorts } from "./visitedPorts";
import { byDeparture, portStays, type Voyage } from "./voyages";
import { voyageStats } from "./voyageStats";

/** What an internship came to by `today`, for the school or the company. */
export interface InternshipReport {
  goal: number;
  days: number;
  missing: number;
  from: string;
  /** Null while it goes on without a planned end. */
  to: string | null;
  /** Oldest first, with the days that count for the internship. */
  services: { service: SeaService; days: number }[];
  /** Oldest first, the stays in port that the user filled in as well. */
  voyages: Voyage[];
  /** Voyages that started before the internship or ended after it. */
  partly: number;
  miles: number;
  withoutMiles: number;
  ports: number;
  countries: number;
  withoutCountry: number;
  daysAtSea: number;
  daysInPort: number;
}

/** Null when no day aboard counts yet. */
export function internshipReport(services: SeaService[], voyages: Voyage[], ports: Port[], goal: number, period: InternshipPeriod | null, today: string): InternshipReport | null {
  const own = services
    .filter((s) => countsForInternship(s, period))
    .map((service) => ({ service, days: internshipDaysOn([service], today, period) }))
    .filter(({ days }) => days > 0)
    .sort((a, b) => a.service.sign_on.localeCompare(b.service.sign_on) || a.service.id - b.service.id);
  if (own.length === 0) return null;

  const last = period && period.to < today ? period.to : today;
  const spans = new Map<number, Interval[]>();
  for (const { service: s } of own) {
    const span: Interval = [period && s.sign_on < period.from ? period.from : s.sign_on, s.sign_off && s.sign_off < last ? s.sign_off : last];
    spans.set(s.vessel_id, mergeIntervals([...(spans.get(s.vessel_id) ?? []), span]));
  }
  const spansOf = (vessel: number, from: string, to: string | null) => (spans.get(vessel) ?? []).filter(([start, end]) => from <= end && (to ?? today) >= start);

  /** Only the part within the internship; without its time, a day it is cut off on counts whole. */
  const cut = (from: string, fromTime: string | null, to: string | null, toTime: string | null, [start, end]: Interval) => ({
    ...(from < start ? { from: start, fromTime: null } : { from, fromTime }),
    ...((to ?? today) > end ? { to: end, toTime: null } : { to, toTime }),
  });

  const sailed = voyages.filter((v) => v.departure_date <= today && spansOf(v.vessel_id, v.departure_date, v.arrival_date).length > 0).sort(byDeparture);
  const cutVoyages = sailed.flatMap((v) =>
    spansOf(v.vessel_id, v.departure_date, v.arrival_date).map((span): Voyage => {
      const part = cut(v.departure_date, v.departure_time, v.arrival_date, v.arrival_time, span);
      return { ...v, departure_date: part.from, departure_time: part.fromTime, arrival_date: part.to, arrival_time: part.toTime };
    }),
  );
  const cutStays = portStays(voyages, services)
    .filter((s) => s.from <= today)
    .flatMap((s) => spansOf(s.vessel_id, s.from, s.to).map((span) => ({ ...s, ...cut(s.from, s.fromTime, s.to, s.toTime, span) })));

  const whole = voyageStats(sailed, [], visitedPorts(sailed, ports, today), today);
  const time = voyageStats(cutVoyages, cutStays, [], today);
  const ends = own.map(({ service }) => service.sign_off);
  const days = internshipDaysOn(own.map(({ service }) => service), today, period);
  return {
    goal,
    days,
    missing: Math.max(0, goal - days),
    from: period?.from ?? own[0].service.sign_on,
    to: period ? period.to : ends.includes(null) ? null : (ends as string[]).sort().pop()!,
    services: own,
    voyages: sailed,
    partly: period ? sailed.filter((v) => v.departure_date < period.from || (v.arrival_date ?? today) > period.to).length : 0,
    miles: whole.miles,
    withoutMiles: whole.arrived - whole.withMiles,
    ports: whole.ports,
    countries: whole.countries.length,
    withoutCountry: whole.withoutCountry,
    daysAtSea: time.daysAtSea,
    daysInPort: time.daysInPort,
  };
}
