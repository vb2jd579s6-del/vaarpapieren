/** Where a vessel lay in a port, and its shape to scale. */

import { daysBetween } from "./dates";
import { project, unproject, type LatLon, type View } from "./globe";
import type { PortVisit } from "./visitedPorts";
import { samePort, type PortRef } from "./voyages";

export interface Berth {
  id: number;
  vessel_id: number;
  port: string;
  /** As with voyages: only together with the name. */
  port_id: number | null;
  /** From when the vessel lay here; until the next berth of the visit, or the end of it. */
  since_date: string;
  since_time: string | null;
  name: string | null;
  /** The middle of the vessel. */
  lat: number;
  lon: number;
  /** Of the bow, in degrees from true north, 0 up to 360. */
  heading: number;
  created_at: string;
  updated_at: string;
}

const EARTH_METRES = 6_371_000;

/** In metres; no vessel is larger. */
export const MAX_LENGTH = 500;
export const MAX_BREADTH = 100;

/** Metres with at most two decimals, "89,95"; null when it is not a size a vessel can have. */
export function parseMetres(text: string, most: number): number | null {
  if (!/^\d{1,3}([.,]\d{1,2})?$/.test(text.trim())) return null;
  const metres = Number(text.trim().replace(",", "."));
  return metres >= 1 && metres <= most ? metres : null;
}

/** Whole degrees; 360 is north as well. Null when it is something else. */
export function parseHeading(text: string): number | null {
  return /^\d{1,3}$/.test(text.trim()) && Number(text) <= 360 ? Number(text) % 360 : null;
}

const byTime = (a: Berth, b: Berth) => a.since_date.localeCompare(b.since_date) || (a.since_time ?? "").localeCompare(b.since_time ?? "") || a.id - b.id;

/** How many days a date lies outside a visit; 0 within it. */
function outside({ arrived, left }: PortVisit, date: string): number {
  if (arrived && date < arrived) return daysBetween(date, arrived);
  if (left && date > left) return daysBetween(left, date);
  return 0;
}

export const isWithin = (visit: PortVisit, date: string) => outside(visit, date) === 0;

/**
 * The berths of each visit to a port, in order of time. A berth whose date lies outside all visits,
 * because a voyage was changed later, goes to the nearest one of its vessel.
 */
export function berthsPerVisit(berths: Berth[], port: PortRef, visits: PortVisit[]): Berth[][] {
  const found: Berth[][] = visits.map(() => []);
  for (const berth of berths) {
    if (!samePort({ id: berth.port_id, name: berth.port }, port)) continue;
    let [nearest, least] = [-1, Infinity];
    visits.forEach((visit, i) => {
      if (visit.vessel_id !== berth.vessel_id) return;
      const days = outside(visit, berth.since_date);
      if (days < least) [nearest, least] = [i, days];
    });
    if (nearest >= 0) found[nearest].push(berth);
  }
  for (const list of found) list.sort(byTime);
  return found;
}

export const metresPerPixel = ({ radius }: View) => EARTH_METRES / radius;

/** The outline of a vessel around its middle with the bow up, in metres, as an SVG path. */
export function hullPath(length: number, breadth: number): string {
  const [half, side] = [length / 2, breadth / 2];
  const bow = Math.min(length / 3, breadth * 1.3);
  const stern = Math.min(breadth * 0.12, length / 10);
  const at = (x: number, y: number) => `${Number(x.toFixed(2))} ${Number(y.toFixed(2))}`;
  return [
    `M${at(0, -half)}`,
    `Q${at(side, -half + bow * 0.45)} ${at(side, -half + bow)}`,
    `L${at(side, half - stern)}`,
    `Q${at(side, half)} ${at(side - stern, half)}`,
    `L${at(stern - side, half)}`,
    `Q${at(-side, half)} ${at(-side, half - stern)}`,
    `L${at(-side, -half + bow)}`,
    `Q${at(-side, -half + bow * 0.45)} ${at(0, -half)}`,
    "Z",
  ].join(" ");
}

const whole = (degrees: number) => ((degrees % 360) + 360) % 360;

/** Where north is on the screen at this place, in degrees from straight up. */
function northAt(view: View, place: LatLon): number {
  const [at, up] = [project(view, place), project(view, { lat: place.lat + 0.001, lon: place.lon })];
  return (Math.atan2(up.x - at.x, at.y - up.y) * 180) / Math.PI;
}

/** Degrees to turn the outline on the screen, so its bow points to `heading`. */
export const screenAngle = (view: View, place: LatLon, heading: number) => whole(heading + northAt(view, place));

/** The heading, in whole degrees, of a bow that points `dx`, `dy` pixels from the middle of the vessel. */
export const headingTo = (view: View, place: LatLon, dx: number, dy: number) => whole(Math.round((Math.atan2(dx, -dy) * 180) / Math.PI - northAt(view, place)));

/** The place `dx`, `dy` pixels further on the screen; null next to the globe. */
export function shifted(view: View, place: LatLon, dx: number, dy: number): LatLon | null {
  const at = project(view, place);
  return unproject(view, at.x + dx, at.y + dy);
}

/** So many pixels long, a vessel is easy to move and turn. */
const SHIP_PIXELS = 150;

/** From where to look at a vessel of this length. */
export const shipView = ({ lat, lon }: LatLon, length: number): View => ({ lat, lon, radius: (SHIP_PIXELS / length) * EARTH_METRES });
