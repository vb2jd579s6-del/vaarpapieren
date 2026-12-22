import type { SeaService } from "../domain/seaTime";
import type { Db } from "./types";

type Optional = "counts_for_internship" | "planned_sign_off";
type FromVessel = "vessel_name" | "vessel_type" | "imo_number";
/** A period as stored, without the details of its vessel. */
export type StoredSeaService = Omit<SeaService, FromVessel>;
export type SeaServiceInput = Omit<StoredSeaService, "id" | "created_at" | "updated_at" | Optional> & Partial<Pick<SeaService, Optional>>;

export function listSeaService(db: Db): Promise<SeaService[]> {
  return db.select<SeaService[]>(
    `SELECT s.*, v.name AS vessel_name, v.vessel_type, v.imo_number
     FROM sea_service s JOIN vessel v ON v.id = s.vessel_id ORDER BY s.sign_on DESC, s.id DESC`,
  );
}

export async function addSeaService(db: Db, s: SeaServiceInput): Promise<number> {
  const r = await db.execute(
    "INSERT INTO sea_service (vessel_id, rank, sign_on, sign_off, notes, counts_for_internship, planned_sign_off) VALUES ($1, $2, $3, $4, $5, $6, $7)",
    [s.vessel_id, s.rank, s.sign_on, s.sign_off, s.notes, s.counts_for_internship ?? 0, s.planned_sign_off ?? null],
  );
  if (r.lastInsertId === undefined) throw new Error("No id returned for new sea service");
  return r.lastInsertId;
}

export async function updateSeaService(db: Db, id: number, s: SeaServiceInput): Promise<void> {
  await db.execute(
    `UPDATE sea_service SET vessel_id = $1, rank = $2, sign_on = $3, sign_off = $4, notes = $5,
       counts_for_internship = $6, planned_sign_off = $7,
       updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = $8`,
    [s.vessel_id, s.rank, s.sign_on, s.sign_off, s.notes, s.counts_for_internship ?? 0, s.planned_sign_off ?? null, id],
  );
}

export async function setPlannedSignOff(db: Db, id: number, date: string | null): Promise<void> {
  await db.execute("UPDATE sea_service SET planned_sign_off = $1, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = $2", [date, id]);
}

/** Only after the user confirmed. */
export async function deleteSeaService(db: Db, id: number): Promise<void> {
  await db.execute("DELETE FROM sea_service WHERE id = $1", [id]);
}
