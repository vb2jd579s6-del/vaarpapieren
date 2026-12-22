import { describe, expect, it } from "vitest";
import { addBerth, listBerths } from "./db/berths";
import { createClass, listClasses } from "./db/classes";
import { addFile } from "./db/documentFiles";
import { listNotificationLog, markNotified } from "./db/notificationLog";
import { getSetting, setSetting } from "./db/settings";
import { createTestDb } from "./db/testDb";
import { addSeaService, listSeaService } from "./db/seaService";
import { addVessel, listVessels } from "./db/vessels";
import { addVoyage, listVoyages, setVoyageRoute } from "./db/voyages";
import { createVersion, listVersions } from "./db/versions";
import { routeText } from "./domain/voyageRoute";
import { buildExport, exportFileName, InvalidExportError, parseExport, replaceWithImport } from "./transfer";

async function filledDb() {
  const db = createTestDb();
  const bst = await createClass(db, "Basic Safety Training", "STCW");
  const passport = await createClass(db, "Paspoort", "Identity");
  const v1 = await createVersion(db, { class_id: bst, issue_date: "2021-11-01", expiry_date: "2026-11-01", issuing_authority: "Falck", document_number: "NL-1", notes: "notitie é ü" });
  const v2 = await createVersion(db, { class_id: passport, issue_date: "2019-01-10", expiry_date: null, issuing_authority: null, document_number: null, notes: null });
  await addFile(db, v1, { file_path: "files/1.pdf", original_filename: "BST.pdf" }, 0);
  await addFile(db, v1, { file_path: "files/2.jpg", original_filename: "achterkant.jpg" }, 1);
  await addFile(db, v2, { file_path: "files/3.png", original_filename: null }, 0);
  await markNotified(db, v1, [90, 60]);
  await setSetting(db, "language", "de");
  await setSetting(db, "notification_thresholds", "[30,7]");
  await setSetting(db, "internship_period", "2026-09-01/2027-01-31");
  await setSetting(db, "activated", "1");
  await addSeaService(db, { vessel_id: await addVessel(db, { name: "MT Voorbeeld", vessel_type: "tanker", imo_number: "9123456", length_m: 89.95, breadth_m: 14.4 }), rank: "OOW", sign_on: "2025-01-01", sign_off: "2025-04-30", notes: null });
  await addSeaService(db, { vessel_id: await addVessel(db, { name: "MV Nu", vessel_type: null, imo_number: null, length_m: null, breadth_m: null }), rank: null, sign_on: "2026-09-01", sign_off: null, notes: "aan boord", counts_for_internship: 1, planned_sign_off: "2027-02-01" });
  await addVoyage(db, {
    vessel_id: 2, from_port: "Rotterdam", from_port_id: 31140, to_port: "Moerdijk", to_port_id: null, departure_date: "2026-10-01", departure_time: "08:30",
    arrival_date: "2026-10-02", arrival_time: null, distance_nm: 40.5, cargo: "Containers", notes: null, route: null,
  });
  await addBerth(db, { vessel_id: 2, port: "Moerdijk", port_id: null, since_date: "2026-10-02", since_time: "14:05", name: "Kade é", lat: 51.7, lon: 4.6, heading: 45 });
  await addBerth(db, { vessel_id: 2, port: "Rotterdam", port_id: 31140, since_date: "2026-10-01", since_time: null, name: null, lat: 51.9, lon: 4.4, heading: 0 });
  return db;
}

describe("export and import", () => {
  it("moves everything except the activation to another database", async () => {
    const source = await filledDb();
    const manifest = await buildExport(source, "1.2.0", new Date("2026-10-26T12:00:00Z"));
    expect(manifest).toMatchObject({ format: "vaarpapieren-export", formatVersion: 7, appVersion: "1.2.0", exportedAt: "2026-10-26T12:00:00.000Z" });
    expect(manifest.settings).toEqual({ language: "de", notification_thresholds: "[30,7]", internship_period: "2026-09-01/2027-01-31" });

    // The target already has other data, which the import replaces.
    const target = createTestDb();
    const other = await createClass(target, "Oud", "Other");
    await createVersion(target, { class_id: other, issue_date: "2000-01-01", expiry_date: null, issuing_authority: null, document_number: null, notes: null });
    await setSetting(target, "activated", "1");
    await setSetting(target, "language", "nl");

    await replaceWithImport(target, parseExport(JSON.stringify(manifest)));

    expect(await listClasses(target)).toEqual(await listClasses(source));
    expect(await listVersions(target)).toEqual(await listVersions(source));
    expect(await listNotificationLog(target)).toEqual(await listNotificationLog(source));
    expect(await listSeaService(target)).toEqual(await listSeaService(source));
    expect(await listVessels(target)).toEqual(await listVessels(source));
    expect(await listVoyages(target)).toEqual(await listVoyages(source));
    expect(await listVoyages(target)).toHaveLength(1);
    const { voyages, ...withoutVoyages } = manifest;
    expect(() => parseExport(JSON.stringify(withoutVoyages))).toThrow(/voyages/);
    expect(() => parseExport(JSON.stringify({ ...manifest, voyages: [{ ...voyages[0], vessel_id: 99 }] }))).toThrow(/voyage/);
    expect(() => parseExport(JSON.stringify({ ...manifest, voyages: [{ ...voyages[0], arrival_date: "2026-09-01" }] }))).toThrow(/voyage/);
    // An export from before voyages still works.
    expect(parseExport(JSON.stringify({ ...withoutVoyages, formatVersion: 4 })).voyages).toEqual([]);
    expect(await listBerths(target)).toEqual(await listBerths(source));
    expect(await listBerths(target)).toHaveLength(2);
    const { berths, ...withoutBerths } = manifest;
    expect(() => parseExport(JSON.stringify(withoutBerths))).toThrow(/berths/);
    for (const wrong of [{ vessel_id: 99 }, { lat: 91 }, { lon: null }, { heading: "45" }, { since_date: "1-10-2026" }, { since_time: "8:30" }]) {
      expect(() => parseExport(JSON.stringify({ ...manifest, berths: [{ ...berths[0], ...wrong }] }))).toThrow(/berth/);
    }
    const [vessel, ...others] = manifest.vessels;
    expect(() => parseExport(JSON.stringify({ ...manifest, vessels: [{ ...vessel, length_m: -5 }, ...others] }))).toThrow(/vessel/);
    // An export from before berths and sizes still works.
    const sizeless = manifest.vessels.map(({ length_m: _l, breadth_m: _b, ...v }) => v);
    const old = parseExport(JSON.stringify({ ...withoutBerths, vessels: sizeless, formatVersion: 5 }));
    expect(old.berths).toEqual([]);
    const older = createTestDb();
    await replaceWithImport(older, old);
    expect((await listVessels(older)).map((v) => [v.name, v.length_m, v.breadth_m])).toEqual([["MT Voorbeeld", null, null], ["MV Nu", null, null]]);
    const { vessels: _, ...withoutVessels } = manifest;
    expect(() => parseExport(JSON.stringify(withoutVessels))).toThrow(/vessels/);
    expect(() => parseExport(JSON.stringify({ ...manifest, vessels: manifest.vessels.slice(1) }))).toThrow(/sea service/);
    expect(await getSetting(target, "language")).toBe("de");
    expect(await getSetting(target, "activated")).toBe("1");
    // New records after the import do not collide with imported ids.
    const next = await createClass(target, "Nieuw", "Other");
    expect(next).toBeGreaterThan(Math.max(...manifest.classes.map((c) => c.id)));
  });

  it("moves the route of a voyage, and imports voyages from before there were routes", async () => {
    const source = await filledDb();
    const route = routeText({ points: [[51.9, 4.4], [51.75, 4.55], [51.7, 4.6]], via: [[51.75, 4.55]], nm: 41 });
    await setVoyageRoute(source, [1], route);
    const manifest = await buildExport(source, "1.6.0");
    const target = createTestDb();
    await replaceWithImport(target, parseExport(JSON.stringify(manifest)));
    expect((await listVoyages(target))[0].route).toBe(route);
    expect(await listVoyages(target)).toEqual(await listVoyages(source));

    const [{ route: _, ...voyage }] = manifest.voyages;
    const withVoyage = (v: object, formatVersion = 7) => JSON.stringify({ ...manifest, formatVersion, voyages: [v] });
    expect(parseExport(withVoyage({ ...voyage, route: null })).voyages[0].route).toBeNull();
    for (const wrong of [undefined, "", "nonsense", 5, { points: [], via: [], nm: 1 }, '{"points":[[51.9,4.4]],"via":[],"nm":1}', '{"points":[[51.9,4.4],[95,4.6]],"via":[],"nm":1}']) {
      expect(() => parseExport(withVoyage({ ...voyage, route: wrong }))).toThrow(/invalid voyage/);
    }

    const old = parseExport(withVoyage(voyage, 6));
    expect(old.voyages[0].route).toBeNull();
    await replaceWithImport(target, old);
    expect(await listVoyages(target)).toMatchObject([{ ...voyage, route: null }]);
  });

  it("refuses broken or foreign files before touching anything", () => {
    expect(() => parseExport("nonsense")).toThrow(InvalidExportError);
    expect(() => parseExport(JSON.stringify({ format: "something-else" }))).toThrow(InvalidExportError);
    const base = { format: "vaarpapieren-export", formatVersion: 1, appVersion: "1", exportedAt: "", classes: [], versions: [], files: [], notificationLog: [], settings: {} };
    expect(parseExport(JSON.stringify(base))).toMatchObject({ classes: [] });
    expect(() => parseExport(JSON.stringify({ ...base, formatVersion: 99 }))).toThrow(/newer version/);
    expect(() =>
      parseExport(JSON.stringify({ ...base, versions: [{ id: 1, class_id: 5, issue_date: "2020-01-01", expiry_date: null, issuing_authority: null, document_number: null, notes: null }] })),
    ).toThrow(/version/);
    const cls = { id: 1, name: "X", category: "STCW", created_at: "" };
    const ver = { id: 1, class_id: 1, issue_date: "2020-01-01", expiry_date: null, issuing_authority: null, document_number: null, notes: null, created_at: "", updated_at: "" };
    const file = (file_path: string) => ({ id: 1, version_id: 1, file_path, original_filename: null, position: 0, created_at: "" });
    expect(() => parseExport(JSON.stringify({ ...base, classes: [cls], versions: [ver], files: [file("../../etc/passwd")] }))).toThrow(/file/);
    expect(() => parseExport(JSON.stringify({ ...base, classes: [cls], versions: [ver], files: [file("files\\\\x.pdf")] }))).toThrow(/file/);
    expect(parseExport(JSON.stringify({ ...base, classes: [cls], versions: [ver], files: [file("files/x.pdf")] })).files).toHaveLength(1);
  });

  it("still imports version 1 files, which have no sea service", async () => {
    const v1 = { format: "vaarpapieren-export", formatVersion: 1, appVersion: "1.2.0", exportedAt: "", classes: [], versions: [], files: [], notificationLog: [], settings: {} };
    const parsed = parseExport(JSON.stringify(v1));
    expect(parsed.seaService).toEqual([]);
    const db = createTestDb();
    await addSeaService(db, { vessel_id: await addVessel(db, { name: "Oud", vessel_type: null, imo_number: null, length_m: null, breadth_m: null }), rank: null, sign_on: "2020-01-01", sign_off: null, notes: null });
    await replaceWithImport(db, parsed);
    expect(await listSeaService(db)).toEqual([]);
  });

  it("imports version 2 files, whose sea service has no internship fields", () => {
    const s = { id: 1, vessel_name: "X", vessel_type: null, imo_number: null, rank: null, sign_on: "2026-01-01", notes: null, created_at: "", updated_at: "" };
    const v2 = { format: "vaarpapieren-export", formatVersion: 2, appVersion: "1.3.3", exportedAt: "", classes: [], versions: [], files: [], notificationLog: [], settings: {} };
    const parsed = parseExport(JSON.stringify({ ...v2, seaService: [{ ...s, sign_off: null }, { ...s, id: 2, sign_off: "2026-02-01" }] }));
    expect(parsed.seaService.map((x) => [x.counts_for_internship, x.planned_sign_off])).toEqual([[1, null], [0, null]]);
    expect(() => parseExport(JSON.stringify({ ...v2, formatVersion: 3, seaService: [{ ...s, sign_off: null }] }))).toThrow(/sea service/);
  });

  it("names the file after the date", () => {
    expect(exportFileName(new Date(2026, 9, 5))).toBe("Vaarpapieren-2026-10-05.vaarpapieren");
  });
});
