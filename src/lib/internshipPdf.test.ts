import { mkdirSync, writeFileSync } from "node:fs";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { de } from "../i18n/de";
import { en } from "../i18n/en";
import { es } from "../i18n/es";
import { fr } from "../i18n/fr";
import { nl } from "../i18n/nl";
import { tl } from "../i18n/tl";
import type { InternshipReport } from "./domain/internshipReport";
import type { SeaService } from "./domain/seaTime";
import type { Voyage } from "./domain/voyages";
import { buildInternshipPdf } from "./internshipPdf";
import { safe, wrap } from "./pdfPage";

const service: SeaService = {
  id: 1, vessel_id: 1, vessel_name: "MV Voorbeeld van de Noordzee", vessel_type: "chemical", imo_number: "1234567", rank: "Stagiair stuurman", sign_on: "2026-02-01", sign_off: null,
  notes: null, counts_for_internship: 1, planned_sign_off: null, created_at: "", updated_at: "",
};
const voyage = (id: number, extra: Partial<Voyage> = {}): Voyage => ({
  id, vessel_id: 1, vessel_name: "MV Voorbeeld van de Noordzee", from_port: "Gdańsk", from_port_id: null, to_port: "Nieuwegein-Vreeswijk aan de Lek", to_port_id: null,
  departure_date: "2026-03-01", departure_time: null, arrival_date: "2026-03-04", arrival_time: null, distance_nm: 1234.5, cargo: "Staal", notes: null, route: null, created_at: "", updated_at: "", ...extra,
});
const report = (voyages: Voyage[]): InternshipReport => ({
  goal: 150, days: 63, missing: 87, from: "2026-02-01", to: "2026-07-31", services: [{ service, days: 63 }], voyages,
  partly: 1, miles: 12345, withoutMiles: 2, ports: 12, countries: 5, withoutCountry: 1, daysAtSea: 40, daysInPort: 22,
});
const notes = "Eerste wacht op de brug gelopen. ".repeat(12).trim();
const some = [voyage(1, { notes }), voyage(2, { to_port: "Gdańsk", distance_nm: 0, cargo: null, notes: "Droogdok", route: null }), voyage(3, { arrival_date: null, distance_nm: null })];
const pages = async (bytes: Uint8Array) => (await PDFDocument.load(bytes)).getPageCount();

describe("internship report PDF", () => {
  it("fits on one page with everything on it, in every language", async () => {
    for (const [code, t] of Object.entries({ nl, en, de, es, fr, tl })) {
      const bytes = await buildInternshipPdf(report(some), t, { holderName: "A. Jansen", signatures: true, remarks: true, today: "2026-04-05" });
      const doc = await PDFDocument.load(bytes);
      expect(doc.getTitle()).toBe(t.internshipReport.title);
      expect(doc.getPageCount(), code).toBe(1);
      if (process.env.PDF_OUT) (mkdirSync(process.env.PDF_OUT, { recursive: true }), writeFileSync(`${process.env.PDF_OUT}/${code}.pdf`, bytes));
    }
  });

  it("leaves out what was not asked for and goes on to a next page when needed", async () => {
    const size = async (signatures: boolean, remarks: boolean) => (await buildInternshipPdf(report(some), nl, { holderName: "", signatures, remarks })).length;
    const plain = await size(false, false);
    expect(await size(true, false)).toBeGreaterThan(plain);
    expect(await size(false, true)).toBeGreaterThan(plain);
    const many = await buildInternshipPdf(report(Array.from({ length: 45 }, (_, i) => voyage(i, i % 9 === 0 ? { notes } : {}))), nl, { holderName: "A. Jansen", signatures: true, remarks: true });
    expect(await pages(many)).toBeGreaterThan(2);
    if (process.env.PDF_OUT) writeFileSync(`${process.env.PDF_OUT}/many.pdf`, many);
    expect(await pages(await buildInternshipPdf(report([]), nl, { holderName: "", signatures: false, remarks: false }))).toBe(1);
  });
});

describe("text for the standard fonts", () => {
  it("drops accents they do not have and keeps those they do", () => {
    expect(safe("Gdańsk, Göteborg, Łódź\u202f1\u00a0000 日")).toBe("Gdansk, Göteborg, Lódz 1 000 ?");
  });

  it("breaks lines at spaces, and long words anywhere", async () => {
    const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
    const lines = wrap("een twee drie\nvier Wereldwijdhavenbedrijfsterrein", font, 9, 60);
    expect(lines.every((l) => font.widthOfTextAtSize(l, 9) <= 60)).toBe(true);
    expect(lines.slice(0, 2)).toEqual(["een twee drie", "vier"]);
    expect(lines.slice(2).join("")).toBe("Wereldwijdhavenbedrijfsterrein");
  });
});
