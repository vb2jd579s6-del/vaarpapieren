import { findPort, type Port } from "./ports";
import { byDeparture, fromPort, isStay, samePort, toPort, type PortRef, type Voyage } from "./voyages";

export interface PortVisit {
  vessel_id: number;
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
  const sorted = [...voyages].sort(byDeparture);
  const lastPerVessel = new Map<number, { ref: PortRef; visit: PortVisit }>();
  for (const v of sorted) {
    if (v.departure_date > today) continue;
    const last = lastPerVessel.get(v.vessel_id);
    if (isStay(v)) {
      const end = v.arrival_date && v.arrival_date <= today ? v.arrival_date : null;
      if (last && samePort(last.ref, fromPort(v))) {
        // Part of the same visit, whose end is only known when a stay started it.
        if (last.visit.left) last.visit.left = end;
        continue;
      }
      const visit: PortVisit = { vessel_id: v.vessel_id, vessel: v.vessel_name, arrived: v.departure_date, left: end };
      add(fromPort(v), visit);
      lastPerVessel.set(v.vessel_id, { ref: fromPort(v), visit });
      continue;
    }
    if (last && samePort(last.ref, fromPort(v))) last.visit.left = v.departure_date;
    else add(fromPort(v), { vessel_id: v.vessel_id, vessel: v.vessel_name, arrived: null, left: v.departure_date });
    lastPerVessel.delete(v.vessel_id);
    if (v.arrival_date && v.arrival_date <= today) {
      const visit: PortVisit = { vessel_id: v.vessel_id, vessel: v.vessel_name, arrived: v.arrival_date, left: null };
      add(toPort(v), visit);
      lastPerVessel.set(v.vessel_id, { ref: toPort(v), visit });
    }
  }
  const latest = (p: VisitedPort) => p.visits.map((x) => x.left ?? x.arrived ?? "").sort().pop()!;
  for (const p of visited) p.visits.reverse();
  return visited.sort((a, b) => latest(b).localeCompare(latest(a)));
}
