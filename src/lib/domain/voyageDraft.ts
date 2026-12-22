import type { VoyageInput } from "../db/voyages";
import type { SeaService } from "./seaTime";
import type { VoyageProposal } from "./voyageText";
import { fromPort, isStay, overlapping, samePort, toPort, type Voyage } from "./voyages";

/** A voyage or stay read from text, not saved yet. */
export interface VoyageDraft {
  /** As it will be saved; a missing port or start is empty here. */
  input: VoyageInput;
  /** What has to be filled in before it can be saved. */
  missing: ("port" | "start" | "end")[];
  /** What was assumed; aboard: on no vessel that day, according to the periods aboard. */
  doubts: (VoyageProposal["doubts"][number] | "aboard")[];
  source: string;
}

/** The vessel is the one named, or else the one the user was aboard of that day. */
export function draftFrom(p: VoyageProposal, services: SeaService[], fallbackVesselId: number): VoyageDraft {
  const day = p.departure ?? p.arrival;
  const aboard = day === null ? undefined : services.find((s) => s.sign_on <= day && (s.sign_off === null || s.sign_off >= day));
  const stay = p.kind === "stay";
  const to = stay ? p.from : p.to;
  const missing: VoyageDraft["missing"] = [];
  if (!p.from.name || !to.name) missing.push("port");
  if (!p.departure) missing.push("start");
  if (!p.arrival && !p.open) missing.push("end");
  return {
    input: {
      vessel_id: p.vesselId ?? aboard?.vessel_id ?? fallbackVesselId,
      from_port: p.from.name, from_port_id: p.from.id, to_port: to.name, to_port_id: to.id,
      departure_date: p.departure ?? "", departure_time: p.departureTime, arrival_date: p.arrival, arrival_time: p.arrivalTime,
      distance_nm: stay ? 0 : p.distance, cargo: null, notes: p.notes || null, route: null,
    },
    missing,
    doubts: day !== null && p.vesselId === null && !aboard ? [...p.doubts, "aboard"] : p.doubts,
    source: p.source,
  };
}

/** A draft as a voyage, to compare it with the saved ones. */
export const asVoyage = (input: VoyageInput, id: number): Voyage => ({ ...input, id, vessel_name: "", created_at: "", updated_at: "" });

export type DraftProblem = { kind: "missing" } | { kind: "backwards" } | { kind: "exists" } | { kind: "overlap"; with: Voyage };

/** Why a draft cannot be saved next to `others`: the saved voyages, and the drafts chosen as well. */
export function draftProblem({ input, missing }: VoyageDraft, others: Voyage[]): DraftProblem | null {
  if (missing.length > 0) return { kind: "missing" };
  if (input.arrival_date !== null && input.arrival_date < input.departure_date) return { kind: "backwards" };
  const known = others.find(
    (v) =>
      v.vessel_id === input.vessel_id && v.departure_date === input.departure_date && v.arrival_date === input.arrival_date &&
      samePort(fromPort(v), fromPort(input)) && samePort(toPort(v), toPort(input)) && isStay(v) === isStay(input),
  );
  if (known) return { kind: "exists" };
  const other = overlapping(others, input, null);
  return other ? { kind: "overlap", with: other } : null;
}
