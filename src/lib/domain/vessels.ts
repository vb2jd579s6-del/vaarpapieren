import type { VesselType } from "./seaTime";

export interface Vessel {
  id: number;
  name: string;
  vessel_type: VesselType | null;
  imo_number: string | null;
  created_at: string;
  updated_at: string;
}

export type VesselInput = Pick<Vessel, "name" | "vessel_type" | "imo_number">;

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The vessel these details are about: name and IMO number agree, or the name alone when no number
 * is given. Migration 0005 matches the same way.
 */
export function findVessel<V extends VesselInput>(vessels: V[], name: string, imo: string | null): V | undefined {
  const number = imo?.trim() ?? "";
  const named = vessels.filter((v) => same(v.name, name));
  return named.find((v) => (v.imo_number ?? "") === number) ?? (number === "" ? named[0] : undefined);
}
