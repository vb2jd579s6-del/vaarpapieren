import { daysBetween } from "./dates";
import { fold } from "./ports";
import type { SeaService } from "./seaTime";

export interface Voyage {
  id: number;
  vessel_id: number;
  /** Comes from the vessel. */
  vessel_name: string;
  from_port: string;
  /** Number in the port list, unique only together with the name; null for a port that is not in it. */
  from_port_id: number | null;
  to_port: string;
  to_port_id: number | null;
  /** ISO dates and "HH:MM", local to the port. No arrival date while under way. */
  departure_date: string;
  departure_time: string | null;
  arrival_date: string | null;
  arrival_time: string | null;
  distance_nm: number | null;
  cargo: string | null;
  notes: string | null;
  /** The route that was sailed, see voyageRoute.ts; null when the user has not said. */
  route: string | null;
  created_at: string;
  updated_at: string;
}

export interface PortRef {
  id: number | null;
  name: string;
}

export const fromPort = (v: Pick<Voyage, "from_port" | "from_port_id">): PortRef => ({ id: v.from_port_id, name: v.from_port });
export const toPort = (v: Pick<Voyage, "to_port" | "to_port_id">): PortRef => ({ id: v.to_port_id, name: v.to_port });

/** By name, and by number when both have one: ports can share either. */
export const samePort = (a: PortRef, b: PortRef) => fold(a.name) === fold(b.name) && (a.id === null || b.id === null || a.id === b.id);

/**
 * The vessel lay still, in dry dock for instance: kept as a voyage of 0 miles that ends in the port
 * it started from. Its departure and arrival are the start and the end of the stay.
 */
export const isStay = (v: Pick<Voyage, "from_port" | "from_port_id" | "to_port" | "to_port_id" | "distance_nm">) =>
  v.distance_nm === 0 && samePort(fromPort(v), toPort(v));

/** Time in a port: derived from the voyages around it, or filled in by the user (see isStay). */
export interface PortStay {
  vessel_id: number;
  vessel_name: string;
  port: PortRef;
  from: string;
  fromTime: string | null;
  /** Null while still there. */
  to: string | null;
  toTime: string | null;
  /** What the user filled in; null when derived. */
  record: Voyage | null;
}

/** "HH:MM" from "8:30", "08.30" or "0830"; null when it is not a time. */
export function parseTime(text: string): string | null {
  const m = /^(\d{1,2})[:.]?(\d{2})$/.exec(text.trim());
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? `${m[1].padStart(2, "0")}:${m[2]}` : null;
}

/** Nautical miles, with at most one decimal; so "1.234" is refused instead of read as 1.2 mile. */
export function parseDistance(text: string): number | null {
  if (!/^\d{1,5}([.,]\d)?$/.test(text.trim())) return null;
  return Number(text.trim().replace(",", "."));
}

/** Of two that start on one day, the first is the one that ends first, also when a time is unknown. */
export const byDeparture = (a: Voyage, b: Voyage) =>
  a.departure_date.localeCompare(b.departure_date) ||
  (a.arrival_date ?? "9999").localeCompare(b.arrival_date ?? "9999") ||
  (a.departure_time ?? "").localeCompare(b.departure_time ?? "") || a.id - b.id;

/** Oldest first, per vessel. */
function perVessel(voyages: Voyage[]): Voyage[][] {
  const map = new Map<number, Voyage[]>();
  for (const v of [...voyages].sort(byDeparture)) map.set(v.vessel_id, [...(map.get(v.vessel_id) ?? []), v]);
  return [...map.values()];
}

const aboard = (services: SeaService[], vesselId: number, date: string) =>
  services.find((s) => s.vessel_id === vesselId && s.sign_on <= date && (s.sign_off === null || s.sign_off >= date));

/**
 * Port stays: from arrival to the next departure of the same vessel, but only while aboard. So
 * joining in port starts a stay and signing off ends one. When the next voyage leaves from another
 * port, a voyage is missing and the length of the stay is unknown (see missingVoyages).
 * A stay the user filled in counts as it is; around it, only time up to a voyage or stay in the same
 * port is added.
 */
export function portStays(voyages: Voyage[], services: SeaService[]): PortStay[] {
  const stays: PortStay[] = [];
  for (const list of perVessel(voyages)) {
    list.forEach((v, i) => {
      const { vessel_id, vessel_name } = v;
      const [prev, next] = [list[i - 1], list[i + 1]];
      const record = null;

      if (isStay(v)) {
        stays.push({ vessel_id, vessel_name, port: fromPort(v), from: v.departure_date, fromTime: v.departure_time, to: v.arrival_date, toTime: v.arrival_time, record: v });
        if (!v.arrival_date || !next || next.departure_date === v.arrival_date || !samePort(toPort(v), fromPort(next))) return;
        const service = aboard(services, vessel_id, v.arrival_date);
        if (service?.sign_off && service.sign_off < next.departure_date) return;
        stays.push({ vessel_id, vessel_name, port: toPort(v), from: v.arrival_date, fromTime: v.arrival_time, to: next.departure_date, toTime: next.departure_time, record });
        return;
      }

      const joined = aboard(services, vessel_id, v.departure_date);
      if (joined && joined.sign_on < v.departure_date && (!prev || (prev.arrival_date ?? prev.departure_date) < joined.sign_on)) {
        stays.push({ vessel_id, vessel_name, port: fromPort(v), from: joined.sign_on, fromTime: null, to: v.departure_date, toTime: v.departure_time, record });
      }

      if (!v.arrival_date) return;
      // Straight into a stay in the same port: nothing in between.
      if (next && isStay(next) && next.departure_date === v.arrival_date && samePort(toPort(v), fromPort(next))) return;
      const stay = { vessel_id, vessel_name, port: toPort(v), from: v.arrival_date, fromTime: v.arrival_time, record };
      const service = aboard(services, vessel_id, v.arrival_date);
      if (service?.sign_off && (!next || service.sign_off < next.departure_date)) stays.push({ ...stay, to: service.sign_off, toTime: null });
      else if (next && samePort(toPort(v), fromPort(next))) stays.push({ ...stay, to: next.departure_date, toTime: next.departure_time });
      else if (!next && service) stays.push({ ...stay, to: null, toTime: null });
    });
  }
  return stays;
}

/** Voyages that leave from another port than the previous one arrived in, while aboard all along: id → that port. */
export function missingVoyages(voyages: Voyage[], services: SeaService[]): Map<number, string> {
  const missing = new Map<number, string>();
  for (const list of perVessel(voyages)) {
    for (let i = 1; i < list.length; i++) {
      const [prev, v] = [list[i - 1], list[i]];
      if (!prev.arrival_date || samePort(toPort(prev), fromPort(v))) continue;
      const service = aboard(services, v.vessel_id, prev.arrival_date);
      if (service && (service.sign_off === null || service.sign_off >= v.departure_date)) missing.set(v.id, prev.to_port);
    }
  }
  return missing;
}

/** Another voyage of the same vessel at the same time; leaving on the day of arrival is fine. */
export function overlapping(voyages: Voyage[], v: Pick<Voyage, "vessel_id" | "departure_date" | "arrival_date">, ownId: number | null): Voyage | undefined {
  const FAR = "9999-12-31";
  return voyages.find((o) => {
    if (o.id === ownId || o.vessel_id !== v.vessel_id) return false;
    // Without an arrival, a voyage lasts until further notice.
    const [end, otherEnd] = [v.arrival_date ?? FAR, o.arrival_date ?? FAR];
    return (v.departure_date < otherEnd && o.departure_date < end) || (v.departure_date === o.departure_date && end === otherEnd && end !== v.departure_date);
  });
}

export interface StayLength {
  days: number;
  /** Hours on top of the days; null when a time is unknown. */
  hours: number | null;
}

/** How long a stay (or a voyage) lasted; up to `today` while it goes on. */
export function stayLength(s: Pick<PortStay, "from" | "fromTime" | "to" | "toTime">, today: string): StayLength {
  const days = Math.max(0, daysBetween(s.from, s.to ?? today));
  if (!s.fromTime || !s.toTime) return { days, hours: null };
  const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  const hours = Math.max(0, Math.round((days * 1440 + minutes(s.toTime) - minutes(s.fromTime)) / 60));
  return { days: Math.floor(hours / 24), hours: hours % 24 };
}

export interface Place {
  voyage: Voyage | null;
  stay: PortStay | null;
}

/** Where the user was on `date`: at sea, in port, or both on a day of arrival or departure. */
export function placeOn(voyages: Voyage[], stays: PortStay[], date: string, today: string): Place {
  const until = (start: string, end: string | null) => end ?? (start > today ? start : today);
  const sailing = voyages.filter((v) => !isStay(v) && v.departure_date <= date && date <= until(v.departure_date, v.arrival_date));
  const inPort = stays.filter((s) => s.from <= date && date <= until(s.from, s.to));
  const latest = <T>(list: T[], start: (item: T) => string) => [...list].sort((a, b) => start(b).localeCompare(start(a)))[0] ?? null;
  return { voyage: latest(sailing, (v) => v.departure_date), stay: latest(inPort, (s) => s.from) };
}
