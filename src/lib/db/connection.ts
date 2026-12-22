import Database from "@tauri-apps/plugin-sql";
import { assertMigrated } from "./schema";
import type { Db } from "./types";

/** Must match the URL the migrations are registered for in src-tauri/src/lib.rs. */
export const DB_URL = "sqlite:vaarpapieren.db";

let dbPromise: Promise<Db> | null = null;

let lastError: unknown = null;

async function open(): Promise<Db> {
  const db = await Database.load(DB_URL);
  await assertMigrated(db, lastError);
  return db;
}

/** The app database; migrations run on the first load. After a failure the next call tries again. */
export function getDb(): Promise<Db> {
  dbPromise ??= open().catch((err) => {
    dbPromise = null;
    lastError = err;
    throw err;
  });
  return dbPromise;
}
