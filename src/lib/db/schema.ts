import type { Db } from "./types";

/** Number of the last file in src-tauri/migrations; a test keeps the two together. */
export const LATEST_MIGRATION = 6;

/**
 * Refuses a database that was not brought up to date. The SQL plugin runs the migrations only with
 * the first load: when one fails, a second load succeeds without them. Nothing is lost then, as a
 * failed migration is rolled back, but the app cannot work with the older tables.
 */
export async function assertMigrated(db: Db, earlierError: unknown): Promise<void> {
  const [{ version }] = await db.select<{ version: number | null }[]>("SELECT MAX(version) AS version FROM _sqlx_migrations WHERE success");
  if ((version ?? 0) < LATEST_MIGRATION) throw earlierError ?? new Error(`database is at version ${version}, not ${LATEST_MIGRATION}`);
}
