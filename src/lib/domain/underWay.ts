/** Where a vessel that is under way might be now. */

import { todayIso } from "./dates";
import { isStay, type Voyage } from "./voyages";

const HOUR_MS = 3_600_000;
/** In knots: for a vessel of which no speed is known, and what is taken for a mistake in the times or the distance. */
const [USUAL, SLOWEST, FASTEST] = [10, 3, 30];
/** As far as a vessel gets that has not arrived according to the user. */
const ALMOST = 0.97;

/** Times are local to the port; the difference with the time of the computer is accepted. */
function moment(date: string, time: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d, Number(time.slice(0, 2)), Number(time.slice(3))).getTime();
}

const departed = (v: Voyage) => moment(v.departure_date, v.departure_time ?? "12:00");

/** Average speed of the vessel in knots over its voyages before this one. */
function speedOf(voyage: Voyage, voyages: Voyage[], now: Date): number {
  const speeds = voyages.flatMap((v) => {
    if (v.id === voyage.id || v.vessel_id !== voyage.vessel_id || !v.departure_time || !v.arrival_date || !v.arrival_time || !v.distance_nm) return [];
    const arrived = moment(v.arrival_date, v.arrival_time);
    if (departed(v) >= departed(voyage) || arrived > now.getTime()) return [];
    const knots = v.distance_nm / ((arrived - departed(v)) / HOUR_MS);
    return knots >= SLOWEST && knots <= FASTEST ? [knots] : [];
  });
  return speeds.length > 0 ? speeds.reduce((sum, s) => sum + s, 0) / speeds.length : USUAL;
}

/** How much of a route of `nm` miles was probably sailed at `now`, from 0 to 1; null when the voyage is not under way. */
export function partSailed(voyage: Voyage, nm: number, voyages: Voyage[], now: Date): number | null {
  // As everywhere in the app, a voyage has arrived from the day of arrival on.
  if (isStay(voyage) || (voyage.arrival_date !== null && voyage.arrival_date <= todayIso(now))) return null;
  const elapsed = now.getTime() - departed(voyage);
  const miles = voyage.distance_nm ?? nm;
  if (elapsed < 0 || !(nm > 0) || !(miles > 0)) return null;
  return Math.min(ALMOST, ((elapsed / HOUR_MS) * speedOf(voyage, voyages, now)) / miles);
}

/** Where the vessel is shown this long after it set off in the drawing: it sails from the start to `part` and stays there. */
export function shipPart(elapsedMs: number, part: number): number {
  const t = Math.min(1, Math.max(0, elapsedMs / SHIP_MS));
  return part * t * t * (3 - 2 * t);
}

/** How long that takes. */
export const SHIP_MS = 6000;
