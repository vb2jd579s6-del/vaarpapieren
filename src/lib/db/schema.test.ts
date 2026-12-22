/// <reference types="node" />
import { readdirSync } from "node:fs";
import { expect, it } from "vitest";
import { assertMigrated, LATEST_MIGRATION } from "./schema";
import { createTestDb } from "./testDb";

it("knows the last migration", () => {
  const files = readdirSync(new URL("../../../src-tauri/migrations", import.meta.url)).filter((f) => f.endsWith(".sql"));
  expect(Math.max(...files.map((f) => parseInt(f, 10)))).toBe(LATEST_MIGRATION);
});

it("refuses a database whose migration failed, with the reason", async () => {
  const db = createTestDb();
  await db.execute("CREATE TABLE _sqlx_migrations (version INTEGER, success INTEGER)");
  await db.execute("INSERT INTO _sqlx_migrations VALUES ($1, 1)", [LATEST_MIGRATION - 1]);
  await expect(assertMigrated(db, "migration failed")).rejects.toBe("migration failed");
  await expect(assertMigrated(db, null)).rejects.toThrow(`version ${LATEST_MIGRATION - 1}, not ${LATEST_MIGRATION}`);
  await db.execute("INSERT INTO _sqlx_migrations VALUES ($1, 1)", [LATEST_MIGRATION]);
  await expect(assertMigrated(db, "earlier")).resolves.toBeUndefined();
});
