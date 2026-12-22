import type { Port } from "./ports";
import { findPort } from "./ports";
import { fromPort, samePort, toPort, type PortRef, type Voyage } from "./voyages";

/** Mercator, as on a sea chart: x and y from 0 to 1, with y 0 in the far north. */
export function mercator(lat: number, lon: number): { x: number; y: number } {
  const limited = Math.max(-85.05, Math.min(85.05, lat));
  return { x: (lon + 180) / 360, y: 0.5 - Math.log(Math.tan(Math.PI / 4 + (limited * Math.PI) / 360)) / (2 * Math.PI) };
}

/** What the map shows: its middle (0 to 1) and the width of the whole world in pixels. */
export interface View {
  x: number;
  y: number;
  world: number;
}

export interface Size {
  width: number;
  height: number;
}

/** One pixel per pixel of the sharpest satellite tiles. */
export const MAX_WORLD = 512 * 2 ** 5;
/** How wide the world is on the continent height. */
export const CONTINENT_WORLD = 9000;

/** The whole width of the world, from the north cape to south of Cape Horn. */
export function worldView({ width, height }: Size): View {
  return { x: 0.5, y: 0.44, world: Math.max(width, height / 0.62) };
}

/** Keeps the map filled: no empty edge above or below, and not closer than the image is sharp. */
export function limitView(view: View, size: Size): View {
  const world = Math.min(MAX_WORLD, Math.max(worldView(size).world, view.world));
  const half = size.height / 2 / world;
  return { world, x: view.x - Math.floor(view.x), y: half >= 0.5 ? 0.5 : Math.min(1 - half, Math.max(half, view.y)) };
}

/** Zooms by `factor` while the point under the cursor stays where it is; dx and dy are from the middle. */
export function zoomAt(view: View, factor: number, dx: number, dy: number, size: Size): View {
  const world = Math.min(MAX_WORLD, Math.max(worldView(size).world, view.world * factor));
  return limitView({ world, x: view.x + dx / view.world - dx / world, y: view.y + dy / view.world - dy / world }, size);
}

/** Pixels from the middle of the map, going the short way around the world. */
export function project(view: View, p: { x: number; y: number }): { x: number; y: number } {
  let dx = p.x - view.x;
  dx -= Math.round(dx);
  return { x: dx * view.world, y: (p.y - view.y) * view.world };
}

/** The view that shows all points, no closer than the continent height. */
export function fitView(points: { x: number; y: number }[], size: Size): View {
  if (points.length === 0) return worldView(size);
  // Start behind the widest gap, so ports around the Pacific are shown together.
  const xs = points.map((p) => p.x).sort((a, b) => a - b);
  let [start, gap] = [xs[0], xs[0] + 1 - xs[xs.length - 1]];
  for (let i = 1; i < xs.length; i++) if (xs[i] - xs[i - 1] > gap) [start, gap] = [xs[i], xs[i] - xs[i - 1]];
  const width = 1 - gap;
  const ys = points.map((p) => p.y);
  const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
  const room = 0.7; // of the map, so ports are not on the edge
  const world = Math.min(CONTINENT_WORLD, (size.width * room) / Math.max(width, 1e-6), (size.height * room) / Math.max(bottom - top, 1e-6));
  return limitView({ x: start + width / 2, y: (top + bottom) / 2, world }, size);
}

export interface PortVisit {
  vessel: string;
  /** Null when the port is where the first voyage started, so the arrival is unknown. */
  arrived: string | null;
  left: string | null;
}

export interface VisitedPort {
  ref: PortRef;
  /** Undefined when the port is not in the list and has no position. */
  port: Port | undefined;
  visits: PortVisit[];
}

/** Ports the user has been to by `today`, most recent first. Being on the way to a port is no visit. */
export function visitedPorts(voyages: Voyage[], ports: Port[], today: string): VisitedPort[] {
  const visited: VisitedPort[] = [];
  const add = (ref: PortRef, visit: PortVisit) => {
    // A name typed by hand and the same port from the list are one: keep the one with a position.
    const known = visited.find((v) => samePort(v.ref, ref));
    if (!known) return visited.push({ ref, port: findPort(ports, ref.id, ref.name), visits: [visit] });
    known.visits.push(visit);
    if (!known.port && ref.id !== null) [known.ref, known.port] = [ref, findPort(ports, ref.id, ref.name)];
  };
  const sorted = [...voyages].sort((a, b) => a.departure_date.localeCompare(b.departure_date) || (a.departure_time ?? "").localeCompare(b.departure_time ?? "") || a.id - b.id);
  const lastPerVessel = new Map<number, { ref: PortRef; visit: PortVisit }>();
  for (const v of sorted) {
    if (v.departure_date > today) continue;
    const last = lastPerVessel.get(v.vessel_id);
    if (last && samePort(last.ref, fromPort(v))) last.visit.left = v.departure_date;
    else add(fromPort(v), { vessel: v.vessel_name, arrived: null, left: v.departure_date });
    lastPerVessel.delete(v.vessel_id);
    if (v.arrival_date && v.arrival_date <= today) {
      const visit: PortVisit = { vessel: v.vessel_name, arrived: v.arrival_date, left: null };
      add(toPort(v), visit);
      lastPerVessel.set(v.vessel_id, { ref: toPort(v), visit });
    }
  }
  const latest = (p: VisitedPort) => p.visits.map((x) => x.left ?? x.arrived ?? "").sort().pop()!;
  for (const p of visited) p.visits.reverse();
  return visited.sort((a, b) => latest(b).localeCompare(latest(a)));
}
