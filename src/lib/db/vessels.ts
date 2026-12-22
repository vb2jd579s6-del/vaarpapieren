import type { Vessel, VesselInput } from "../domain/vessels";
import type { Db } from "./types";

export function listVessels(db: Db): Promise<Vessel[]> {
  return db.select<Vessel[]>("SELECT * FROM vessel ORDER BY name COLLATE NOCASE, id");
}

export async function addVessel(db: Db, v: VesselInput): Promise<number> {
  const r = await db.execute("INSERT INTO vessel (name, vessel_type, imo_number) VALUES ($1, $2, $3)", [v.name.trim(), v.vessel_type, v.imo_number]);
  if (r.lastInsertId === undefined) throw new Error("No id returned for new vessel");
  return r.lastInsertId;
}

export async function updateVessel(db: Db, id: number, v: VesselInput): Promise<void> {
  await db.execute(
    "UPDATE vessel SET name = $1, vessel_type = $2, imo_number = $3, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = $4",
    [v.name.trim(), v.vessel_type, v.imo_number, id],
  );
}

/** Only after the user confirmed; the database refuses it while a period aboard uses the vessel. */
export async function deleteVessel(db: Db, id: number): Promise<void> {
  await db.execute("DELETE FROM vessel WHERE id = $1", [id]);
}
