import type { Berth } from "../domain/berths";
import type { Db } from "./types";

export type BerthInput = Omit<Berth, "id" | "created_at" | "updated_at">;

const COLUMNS = ["vessel_id", "port", "port_id", "since_date", "since_time", "name", "lat", "lon", "heading"] as const satisfies (keyof BerthInput)[];

const values = (b: BerthInput) => COLUMNS.map((c) => b[c]);

export function listBerths(db: Db): Promise<Berth[]> {
  return db.select<Berth[]>("SELECT * FROM berth ORDER BY id");
}

export async function addBerth(db: Db, b: BerthInput): Promise<number> {
  const r = await db.execute(`INSERT INTO berth (${COLUMNS.join(", ")}) VALUES (${COLUMNS.map((_, i) => `$${i + 1}`).join(", ")})`, values(b));
  if (r.lastInsertId === undefined) throw new Error("No id returned for new berth");
  return r.lastInsertId;
}

export async function updateBerth(db: Db, id: number, b: BerthInput): Promise<void> {
  await db.execute(
    `UPDATE berth SET ${COLUMNS.map((c, i) => `${c} = $${i + 1}`).join(", ")}, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
     WHERE id = $${COLUMNS.length + 1}`,
    [...values(b), id],
  );
}

/** Only after the user confirmed. */
export async function deleteBerth(db: Db, id: number): Promise<void> {
  await db.execute("DELETE FROM berth WHERE id = $1", [id]);
}

/** For an import: puts back a berth with the id it had. */
export async function restoreBerth(db: Db, b: Berth): Promise<void> {
  const all = ["id", ...COLUMNS, "created_at", "updated_at"];
  await db.execute(`INSERT INTO berth (${all.join(", ")}) VALUES (${all.map((_, i) => `$${i + 1}`).join(", ")})`, [b.id, ...values(b), b.created_at, b.updated_at]);
}
