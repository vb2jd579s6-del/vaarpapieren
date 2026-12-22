import type { VisitedPort } from "./visitedPorts";
import { isStay, stayLength, type PortStay, type StayLength, type Voyage } from "./voyages";

export interface VoyageStats {
  ports: number;
  /** ISO codes, most visited first, then most recent. */
  countries: string[];
  /** Ports that are not in the port list, so their country is unknown. */
  withoutCountry: number;
  /** Voyages that have arrived. */
  arrived: number;
  /** Of those, how many have a distance filled in. */
  withMiles: number;
  miles: number;
  /** In whole days, rounded over the total. */
  daysAtSea: number;
  daysInPort: number;
  longest: { voyage: Voyage; length: StayLength } | null;
}

interface Span {
  from: string;
  fromTime: string | null;
  to: string | null;
  toTime: string | null;
}

const hoursOf = ({ days, hours }: StayLength) => days * 24 + (hours ?? 0);

/** How long something lasted up to today; what lies ahead does not count yet. */
function pastLength(span: Span, today: string): StayLength {
  if (span.from > today) return { days: 0, hours: null };
  return stayLength(span.to !== null && span.to > today ? { ...span, to: null, toTime: null } : span, today);
}

const total = (spans: Span[], today: string) => Math.round(spans.reduce((sum, s) => sum + hoursOf(pastLength(s, today)), 0) / 24);

/** Everything sailed up to and including `today`; `stays` holds those the user filled in as well. */
export function voyageStats(all: Voyage[], stays: PortStay[], visited: VisitedPort[], today: string): VoyageStats {
  const voyages = all.filter((v) => !isStay(v));
  const span = (v: Voyage): Span => ({ from: v.departure_date, fromTime: v.departure_time, to: v.arrival_date, toTime: v.arrival_time });
  const arrived = voyages.filter((v) => v.arrival_date !== null && v.arrival_date <= today);
  const visits = new Map<string, number>();
  for (const { port, visits: list } of visited) if (port) visits.set(port.country, (visits.get(port.country) ?? 0) + list.length);

  const longest = arrived
    .map((voyage) => ({ voyage, length: stayLength(span(voyage), today) }))
    .sort((a, b) => hoursOf(b.length) - hoursOf(a.length) || (b.voyage.distance_nm ?? 0) - (a.voyage.distance_nm ?? 0))[0];

  return {
    ports: visited.length,
    countries: [...visits.entries()].sort((a, b) => b[1] - a[1]).map(([country]) => country),
    withoutCountry: visited.filter((v) => !v.port).length,
    arrived: arrived.length,
    withMiles: arrived.filter((v) => v.distance_nm !== null).length,
    miles: Math.round(arrived.reduce((sum, v) => sum + (v.distance_nm ?? 0), 0)),
    daysAtSea: total(voyages.map(span), today),
    daysInPort: total(stays, today),
    longest: longest ?? null,
  };
}
