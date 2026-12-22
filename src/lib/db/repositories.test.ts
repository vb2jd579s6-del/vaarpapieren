import { beforeEach, describe, expect, it } from "vitest";
import { createClass, deleteEmptyClass, findClassByName, listClasses } from "./classes";
import { clearNotified, listNotificationLog, markNotified } from "./notificationLog";
import { getInternshipGoal, getSetting, getThresholds, setSetting, setThresholds } from "./settings";
import { addFile } from "./documentFiles";
import { addSeaService, deleteSeaService, listSeaService, setPlannedSignOff, updateSeaService } from "./seaService";
import { createTestDb } from "./testDb";
import type { Db } from "./types";
import { createVersion, listVersions, type NewVersion } from "./versions";
import { addBerth, deleteBerth, listBerths, updateBerth } from "./berths";
import { addVessel, deleteVessel, listVessels, updateVessel } from "./vessels";
import { addVoyage, deleteVoyage, listVoyages, setVoyageRoute, updateVoyage } from "./voyages";
import { parseExport, replaceWithImport } from "../transfer";

const version = (class_id: number, issue_date: string, expiry_date: string | null = null): NewVersion => ({
  class_id,
  issue_date,
  expiry_date,
  issuing_authority: "ILT",
  document_number: "123",
  notes: null,
});

describe("repositories", () => {
  let db: Db;
  beforeEach(() => {
    db = createTestDb();
  });

  it("creates and finds classes case-insensitively", async () => {
    const id = await createClass(db, "  Basic Safety Training ", "STCW");
    expect((await findClassByName(db, "basic safety training"))?.id).toBe(id);
    expect((await listClasses(db)).map((c) => c.name)).toEqual(["Basic Safety Training"]);
    await expect(createClass(db, "BASIC SAFETY TRAINING", "STCW")).rejects.toThrow();
  });

  it("rejects unknown categories", async () => {
    await expect(createClass(db, "X", "Nope" as never)).rejects.toThrow();
  });

  it("keeps every version of a class", async () => {
    const id = await createClass(db, "Paspoort", "Identity");
    await createVersion(db, version(id, "2016-01-01", "2026-01-01"));
    await createVersion(db, version(id, "2026-01-02", "2036-01-02"));
    const rows = await listVersions(db);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ class_id: id, issuing_authority: "ILT", expiry_date: "2026-01-01" });
    expect(rows[0].created_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("refuses versions for missing classes and expiry before issue", async () => {
    await expect(createVersion(db, version(999, "2020-01-01"))).rejects.toThrow();
    const id = await createClass(db, "ECDIS", "STCW");
    await expect(createVersion(db, version(id, "2020-01-01", "2019-01-01"))).rejects.toThrow();
  });

  it("never deletes a class that still has versions", async () => {
    const id = await createClass(db, "GMDSS GOC", "STCW");
    await createVersion(db, version(id, "2020-01-01"));
    await deleteEmptyClass(db, id);
    expect(await listClasses(db)).toHaveLength(1);
    const empty = await createClass(db, "Leeg", "Other");
    await deleteEmptyClass(db, empty);
    expect(await listClasses(db)).toHaveLength(1);
  });

  it("stores settings", async () => {
    expect(await getSetting(db, "overview_view")).toBeUndefined();
    await setSetting(db, "overview_view", "list");
    await setSetting(db, "overview_view", "grid");
    expect(await getSetting(db, "overview_view")).toBe("grid");
  });

  it("stores thresholds, falling back to the defaults", async () => {
    expect(await getThresholds(db)).toEqual([90, 60, 30, 14, 7, 1, 0]);
    await setThresholds(db, [7, 30, 7]);
    expect(await getThresholds(db)).toEqual([30, 7]);
    await setThresholds(db, []);
    expect(await getThresholds(db)).toEqual([]);
    await setSetting(db, "notification_thresholds", "garbage");
    expect(await getThresholds(db)).toEqual([90, 60, 30, 14, 7, 1, 0]);
  });

  it("logs each threshold once per version", async () => {
    const id = await createClass(db, "BST", "STCW");
    const v = await createVersion(db, version(id, "2021-01-01", "2026-01-01"));
    await markNotified(db, v, [90, 60]);
    await markNotified(db, v, [60, 30]);
    expect((await listNotificationLog(db)).map((r) => r.threshold_days).sort()).toEqual([30, 60, 90]);
    await clearNotified(db, v);
    expect(await listNotificationLog(db)).toEqual([]);
  });

  it("lists the files of each version in order", async () => {
    const id = await createClass(db, "Paspoort", "Identity");
    const v = await createVersion(db, version(id, "2020-01-01"));
    await addFile(db, v, { file_path: "files/back.jpg", original_filename: "back.jpg" }, 1);
    await addFile(db, v, { file_path: "files/front.jpg", original_filename: "front.jpg" }, 0);
    const [row] = await listVersions(db);
    expect(row.files.map((f) => f.original_filename)).toEqual(["front.jpg", "back.jpg"]);
    expect(row).not.toHaveProperty("file_path");
  });

  it("refuses to delete a version that still has file records only through deleteVersion", async () => {
    const id = await createClass(db, "ECDIS", "STCW");
    const v = await createVersion(db, version(id, "2020-01-01"));
    await addFile(db, v, { file_path: "files/a.pdf", original_filename: null }, 0);
    await expect(db.execute("DELETE FROM document_version WHERE id = $1", [v])).rejects.toThrow();
  });
});

describe("sea service", () => {
  it("adds, lists newest first, updates and deletes periods", async () => {
    const db = createTestDb();
    const example = await addVessel(db, { name: " MT Example ", vessel_type: "tanker", imo_number: "9123456", length_m: null, breadth_m: null });
    const other = await addVessel(db, { name: "MV Other", vessel_type: null, imo_number: null, length_m: null, breadth_m: null });
    const base = { vessel_id: example, rank: "OOW", notes: null };
    const a = await addSeaService(db, { ...base, sign_on: "2025-01-01", sign_off: "2025-04-30" });
    await addSeaService(db, { ...base, vessel_id: other, sign_on: "2026-09-01", sign_off: null });
    expect((await listSeaService(db)).map((s) => s.vessel_name)).toEqual(["MV Other", "MT Example"]);
    await updateSeaService(db, a, { ...base, sign_on: "2025-01-01", sign_off: "2025-05-15" });
    expect((await listSeaService(db)).find((s) => s.id === a)?.sign_off).toBe("2025-05-15");
    await expect(addSeaService(db, { ...base, sign_on: "2025-02-01", sign_off: "2025-01-01" })).rejects.toThrow();
    await deleteSeaService(db, a);
    expect(await listSeaService(db)).toHaveLength(1);

    await updateVessel(db, other, { name: "MV Renamed", vessel_type: "cargo", imo_number: "9000001", length_m: null, breadth_m: null });
    expect((await listSeaService(db))[0]).toMatchObject({ vessel_name: "MV Renamed", vessel_type: "cargo", imo_number: "9000001" });
    await expect(deleteVessel(db, other)).rejects.toThrow(); // still in use
    await deleteVessel(db, example);
    expect((await listVessels(db)).map((v) => v.name)).toEqual(["MV Renamed"]);
  });
});

describe("voyages", () => {
  it("adds, lists newest first, updates and deletes them, and keeps their vessel", async () => {
    const db = createTestDb();
    const vessel = await addVessel(db, { name: "MV Example", vessel_type: null, imo_number: null, length_m: null, breadth_m: null });
    const base = {
      vessel_id: vessel, from_port: "Rotterdam", from_port_id: 31140, to_port: "Hamburg", to_port_id: null, departure_date: "2026-11-01", departure_time: null,
      arrival_date: null, arrival_time: null, distance_nm: null, cargo: null, notes: null, route: null,
    };
    const a = await addVoyage(db, base);
    await addVoyage(db, { ...base, departure_date: "2026-11-05" });
    expect((await listVoyages(db)).map((v) => v.departure_date)).toEqual(["2026-11-05", "2026-11-01"]);
    await updateVoyage(db, a, { ...base, arrival_date: "2026-11-02", arrival_time: "14:00", distance_nm: 305.5 });
    expect((await listVoyages(db))[1]).toMatchObject({ id: a, vessel_name: "MV Example", arrival_date: "2026-11-02", arrival_time: "14:00", distance_nm: 305.5 });
    await expect(addVoyage(db, { ...base, arrival_date: "2026-10-01" })).rejects.toThrow();
    await expect(deleteVessel(db, vessel)).rejects.toThrow();
    await deleteVoyage(db, a);
    expect(await listVoyages(db)).toHaveLength(1);
  });

  it("keeps the route, and sets it for several voyages without touching the rest", async () => {
    const db = createTestDb();
    const vessel = await addVessel(db, { name: "MV Example", vessel_type: null, imo_number: null, length_m: null, breadth_m: null });
    const [route, other] = ['{"points":[[51.9,4.4],[53.5,9.9]],"via":[],"nm":300}', '{"points":[[51.9,4.4],[54,8],[53.5,9.9]],"via":[],"nm":310}'];
    const base = {
      vessel_id: vessel, from_port: "Rotterdam", from_port_id: 31140, to_port: "Hamburg", to_port_id: null, departure_date: "2026-11-01", departure_time: null,
      arrival_date: null, arrival_time: null, distance_nm: null, cargo: "Containers", notes: "n", route,
    };
    const a = await addVoyage(db, base);
    const b = await addVoyage(db, { ...base, route: null });
    const c = await addVoyage(db, { ...base, route: null });
    const routes = async () => (await listVoyages(db)).sort((x, y) => x.id - y.id).map((v) => v.route);
    expect(await routes()).toEqual([route, null, null]);
    await updateVoyage(db, a, { ...base, route: other });
    expect(await routes()).toEqual([other, null, null]);

    await db.execute("UPDATE voyage SET updated_at = 'before'");
    const before = await listVoyages(db);
    await setVoyageRoute(db, [], route);
    expect(await listVoyages(db)).toEqual(before);
    await setVoyageRoute(db, [a, b], route);
    const after = await listVoyages(db);
    const changed = expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/);
    expect(after).toEqual(before.map((v) => (v.id === c ? v : { ...v, route, updated_at: changed })));
    await setVoyageRoute(db, [a], null);
    expect(await routes()).toEqual([null, route, null]);
  });
});

describe("migration 0008 (voyage route)", () => {
  it("keeps every voyage as it was, without a route", async () => {
    const db = createTestDb(7);
    await db.execute("INSERT INTO vessel (id, name) VALUES (1, 'MV Example')");
    await db.execute(`INSERT INTO voyage (id, vessel_id, from_port, from_port_id, to_port, departure_date, arrival_date, distance_nm, notes) VALUES
      (3, 1, 'Rotterdam', 31140, 'Hamburg', '2026-11-01', '2026-11-02', 305.5, 'n'), (4, 1, 'Hamburg', NULL, 'Rotterdam', '2026-11-04', NULL, NULL, NULL)`);
    const before = await listVoyages(db);
    db.migrateRest();
    expect(before).toHaveLength(2);
    expect(await listVoyages(db)).toEqual(before.map((v) => ({ ...v, route: null })));
  });
});

describe("migration 0005 (vessels)", () => {
  it("fills the vessel list from the periods and keeps every period as it was", async () => {
    const db = createTestDb(4);
    await db.execute(`INSERT INTO sea_service (id, vessel_name, vessel_type, imo_number, rank, sign_on, sign_off, notes, counts_for_internship, planned_sign_off, created_at) VALUES
      (3, 'MV Noordzee', 'cargo', '9123456', 'Stagiair', '2025-01-01', '2025-02-01', 'n', 0, NULL, 'c3'),
      (5, ' mv noordzee ', NULL, '', NULL, '2026-01-01', '2026-02-01', NULL, 1, NULL, 'c5'),
      (6, 'MV Noordzee', 'tanker', '9999999', NULL, '2024-01-01', '2024-02-01', NULL, 0, NULL, 'c6'),
      (8, 'Zonder', 'tug', NULL, NULL, '2023-01-01', '2023-02-01', NULL, 0, NULL, 'c8'),
      (9, 'ZONDER', 'yacht', NULL, NULL, '2026-10-21', NULL, NULL, 1, '2027-01-31', 'c9')`);
    db.migrateRest();
    const vessels = await listVessels(db);
    expect(vessels.map((v) => [v.name.toLowerCase(), v.vessel_type, v.imo_number])).toEqual([
      ["mv noordzee", "cargo", "9123456"], ["mv noordzee", "tanker", "9999999"], ["zonder", "yacht", null],
    ]);
    const list = await listSeaService(db);
    expect(list.map((s) => [s.id, s.imo_number, s.sign_off, s.planned_sign_off, s.counts_for_internship, s.created_at])).toEqual([
      [9, null, null, "2027-01-31", 1, "c9"], [5, "9123456", "2026-02-01", null, 1, "c5"], [3, "9123456", "2025-02-01", null, 0, "c3"],
      [6, "9999999", "2024-02-01", null, 0, "c6"], [8, null, "2023-02-01", null, 0, "c8"],
    ]);
    expect(list[2]).toMatchObject({ rank: "Stagiair", notes: "n" });
    // An import of the same data as an older export ends up the same.
    const old = [
      { id: 3, vessel_name: "MV Noordzee", vessel_type: "cargo", imo_number: "9123456", sign_on: "2025-01-01" },
      { id: 5, vessel_name: " mv noordzee ", vessel_type: null, imo_number: "", sign_on: "2026-01-01" },
      { id: 6, vessel_name: "MV Noordzee", vessel_type: "tanker", imo_number: "9999999", sign_on: "2024-01-01" },
      { id: 8, vessel_name: "Zonder", vessel_type: "tug", imo_number: null, sign_on: "2023-01-01" },
      { id: 9, vessel_name: "ZONDER", vessel_type: "yacht", imo_number: null, sign_on: "2026-10-21" },
    ].map((s) => ({ rank: null, notes: null, sign_off: null, counts_for_internship: 1, planned_sign_off: null, created_at: "", updated_at: "", ...s }));
    const m = parseExport(JSON.stringify({ format: "vaarpapieren-export", formatVersion: 3, appVersion: "1.4.0", exportedAt: "", classes: [], versions: [], files: [], notificationLog: [], settings: {}, seaService: old }));
    const target = createTestDb();
    await replaceWithImport(target, m);
    const key = (s: { id: number; vessel_type: string | null; imo_number: string | null }) => `${s.id} ${s.vessel_type} ${s.imo_number}`;
    expect((await listSeaService(target)).map(key).sort()).toEqual(list.map(key).sort());
    expect(await listVessels(target)).toHaveLength(3);
  });
});

describe("migration 0004 (internship)", () => {
  it("counts only the period still aboard, and keeps the rest", async () => {
    const db = createTestDb(3);
    await db.execute("INSERT INTO sea_service (vessel_name, sign_on, sign_off) VALUES ('Oud', '2025-01-01', '2025-04-30'), ('Nu', '2026-09-01', NULL)");
    db.migrateRest();
    const list = await listSeaService(db);
    expect(list.map((s) => [s.vessel_name, s.counts_for_internship, s.planned_sign_off])).toEqual([["Nu", 1, null], ["Oud", 0, null]]);
    await setPlannedSignOff(db, list[0].id, "2027-03-26");
    expect((await listSeaService(db))[0]).toMatchObject({ planned_sign_off: "2027-03-26", sign_off: null });
  });

  it("falls back to 150 days for a missing or broken goal", async () => {
    const db = createTestDb();
    expect(await getInternshipGoal(db)).toBe(150);
    await setSetting(db, "internship_goal", "nonsense");
    expect(await getInternshipGoal(db)).toBe(150);
    await setSetting(db, "internship_goal", "180");
    expect(await getInternshipGoal(db)).toBe(180);
  });
});

describe("migration 0002 (document files)", () => {
  it("moves the single file of each version into document_file", async () => {
    const db = createTestDb(1);
    await db.execute("INSERT INTO document_class (name, category) VALUES ('BST', 'STCW')");
    await db.execute(
      "INSERT INTO document_version (class_id, issue_date, file_path, original_filename) VALUES (1, '2021-01-01', 'files/1.pdf', 'BST.pdf')",
    );
    await db.execute("INSERT INTO document_version (class_id, issue_date) VALUES (1, '2016-01-01')");
    db.migrateRest();
    const versions = await listVersions(db);
    expect(versions.find((v) => v.id === 1)?.files).toMatchObject([{ file_path: "files/1.pdf", original_filename: "BST.pdf", position: 0 }]);
    expect(versions.find((v) => v.id === 2)?.files).toEqual([]);
    expect(await db.select("SELECT file_path FROM document_version WHERE file_path IS NOT NULL")).toEqual([]);
  });
});

describe("berths", () => {
  it("adds, updates and deletes them, and they go with their vessel", async () => {
    const db = createTestDb();
    const vessel = await addVessel(db, { name: "MV Example", vessel_type: null, imo_number: null, length_m: 89.95, breadth_m: 14.4 });
    expect((await listVessels(db))[0]).toMatchObject({ length_m: 89.95, breadth_m: 14.4 });
    const input = { vessel_id: vessel, port: "Harlingen", port_id: 31010, since_date: "2026-11-09", since_time: "07:15", name: "Kade 12", lat: 53.178, lon: 5.41, heading: 45 };
    const a = await addBerth(db, input);
    const b = await addBerth(db, { ...input, since_date: "2026-11-12", since_time: null, name: null });
    await updateBerth(db, a, { ...input, heading: 225 });
    expect(await listBerths(db)).toMatchObject([{ id: a, ...input, heading: 225 }, { id: b, since_time: null, name: null }]);
    await deleteBerth(db, a);
    expect(await listBerths(db)).toHaveLength(1);
    await deleteVessel(db, vessel);
    expect(await listBerths(db)).toEqual([]);
  });
});
