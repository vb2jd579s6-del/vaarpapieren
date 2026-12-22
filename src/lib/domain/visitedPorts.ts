import { findPort, type Port } from "./ports";
import { fromPort, samePort, toPort, type PortRef, type Voyage } from "./voyages";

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
