import type { Voyage } from "../domain/voyages";
import type { Db } from "./types";

/** A voyage as stored, without the name of its vessel. */
export type StoredVoyage = Omit<Voyage, "vessel_name">;
export type VoyageInput = Omit<StoredVoyage, "id" | "created_at" | "updated_at">;

const COLUMNS = [
  "vessel_id", "from_port", "from_port_id", "to_port", "to_port_id", "departure_date", "departure_time",
  "arrival_date", "arrival_time", "distance_nm", "cargo", "notes", "route",
] as const satisfies (keyof VoyageInput)[];

const values = (v: VoyageInput) => COLUMNS.map((c) => v[c]);

/** Newest first. */
export function listVoyages(db: Db): Promise<Voyage[]> {
  return db.select<Voyage[]>(
    `SELECT y.*, v.name AS vessel_name FROM voyage y JOIN vessel v ON v.id = y.vessel_id
     ORDER BY y.departure_date DESC, y.departure_time DESC, y.id DESC`,
  );
}

export async function addVoyage(db: Db, v: VoyageInput): Promise<number> {
  const r = await db.execute(`INSERT INTO voyage (${COLUMNS.join(", ")}) VALUES (${COLUMNS.map((_, i) => `$${i + 1}`).join(", ")})`, values(v));
  if (r.lastInsertId === undefined) throw new Error("No id returned for new voyage");
  return r.lastInsertId;
}

export async function updateVoyage(db: Db, id: number, v: VoyageInput): Promise<void> {
  await db.execute(
    `UPDATE voyage SET ${COLUMNS.map((c, i) => `${c} = $${i + 1}`).join(", ")}, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
     WHERE id = $${COLUMNS.length + 1}`,
    [...values(v), id],
  );
}

/** Sets the route chosen for these voyages (see domain/voyageRoute.ts), or takes it away with null. */
export async function setVoyageRoute(db: Db, ids: number[], route: string | null): Promise<void> {
  if (!ids.length) return;
  await db.execute(
    `UPDATE voyage SET route = $1, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id IN (${ids.map((_, i) => `$${i + 2}`).join(", ")})`,
    [route, ...ids],
  );
}

/** Only after the user confirmed. */
export async function deleteVoyage(db: Db, id: number): Promise<void> {
  await db.execute("DELETE FROM voyage WHERE id = $1", [id]);
}

/** For an import: puts back a voyage with the id it had. */
export async function restoreVoyage(db: Db, v: StoredVoyage): Promise<void> {
  const all = ["id", ...COLUMNS, "created_at", "updated_at"];
  await db.execute(`INSERT INTO voyage (${all.join(", ")}) VALUES (${all.map((_, i) => `$${i + 1}`).join(", ")})`, [v.id, ...values(v), v.created_at, v.updated_at]);
}
