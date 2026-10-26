import { describe, expect, it } from "vitest";
import { extractScanInfo, findDates } from "./scanInfo";

// Made-up people and numbers, laid out like real recognised certificates.

describe("findDates", () => {
  it("reads numeric, ISO and written dates in several languages", () => {
    expect(findDates("Feb 3, 2023")).toEqual(["2023-02-03"]);
    expect(findDates("03-02-2023 tot 03.02.2028")).toEqual(["2023-02-03", "2028-02-03"]);
    expect(findDates("2023-02-03")).toEqual(["2023-02-03"]);
    expect(findDates("3 februari 2023")).toEqual(["2023-02-03"]);
    expect(findDates("3. März 2023")).toEqual(["2023-03-03"]);
    expect(findDates("3 de febrero de 2023")).toEqual(["2023-02-03"]);
    expect(findDates("03 FEB 2023")).toEqual(["2023-02-03"]);
    expect(findDates("3 février 2023")).toEqual(["2023-02-03"]);
    expect(findDates("29 / 03 / 1990 (dd/mm/yyyy)")).toEqual(["1990-03-29"]);
  });
  it("ignores impossible and garbled dates", () => {
    expect(findDates("31-02-2025")).toEqual([]);
    expect(findDates("Feb 3, 202šîŚę")).toEqual([]);
    expect(findDates("Tel no. +31 (0)118 000000")).toEqual([]);
  });
});

describe("extractScanInfo", () => {
  it("reads a training certificate with labels before and after the values", () => {
    const lines = [
      "SOME TRAINING INSTITUTE",
      "Certificate of Proficiency",
      "Name Mr /Mrs(in full):",
      "A.B. (Anna Bea) Jansen",
      "Mar 12, 1990 at Rotterdam (NL)",
      "Born (on/place/country):",
      "Geboren op/plaats/land",
      "Feb 3, 202šîŚę",
      "Issue date:",
      "Uitgiftedatum",
      "Valid from (date)",
      "Feb 3, 2023",
      "Geldig vanaf (datum)",
      "Expiry date:",
      "Feb 3, 2028",
      "Vervaldatum",
      "NL: NL999",
      "Training Institute ID",
      "ID-nummer trainingsinstituut",
      "Feb 3, 2023 at Vlissingen, the Netherlands",
      "This certificate has been issued",
      "Certificate number",
      "2025000123",
      "Certificaatnummer",
      "Tel no.： +31 （0）118 000000",
    ];
    expect(extractScanInfo(lines)).toEqual({ issueDate: "2023-02-03", expiryDate: "2028-02-03", documentNumber: "2025000123" });
  });

  it("reads labels and values on one line", () => {
    expect(
      extractScanInfo(["Date of issue: 01-11-2021", "Date of expiry: 01-11-2026", "Certificate No.: NL-4821-B", "Date of birth: 29-03-1990"]),
    ).toEqual({ issueDate: "2021-11-01", expiryDate: "2026-11-01", documentNumber: "NL-4821-B" });
  });

  it("falls back to the earliest and latest date without labels, skipping birth dates", () => {
    expect(extractScanInfo(["Geboortedatum 12-03-1990", "01-11-2021", "something", "01-11-2026"])).toEqual({
      issueDate: "2021-11-01",
      expiryDate: "2026-11-01",
    });
  });

  it("reads the passport number and expiry from the machine-readable zone", () => {
    const lines = ["P<NLDJANSEN<<ANNA<BEA<<<<<<<<<<<<<<<<<<<<<<<", "NX12345671NLD9003129F3105205<<<<<<<<<<<<<<02"];
    expect(extractScanInfo(lines)).toEqual({ documentNumber: "NX1234567", expiryDate: "2031-05-20" });
  });

  it("derives the expiry from a ticked validity period on a medical certificate", () => {
    const lines = [
      "Date of issue / Datum van afgifte",
      "21/05/2022",
      "• Until 1 year after the date of issue, age of the seafarer under 18 years",
      "X Until 2 years after the date of issue",
      "Tot 2 jaar na datum van afgifte",
    ];
    expect(extractScanInfo(lines)).toEqual({ issueDate: "2022-05-21", expiryDate: "2024-05-21" });
  });

  it("returns nothing it is not sure about", () => {
    expect(extractScanInfo(["Basic Safety Training", "Only one date: 01-11-2021"])).toEqual({});
    expect(extractScanInfo([])).toEqual({});
  });

  it("does not take an institute or phone number as the document number", () => {
    expect(extractScanInfo(["ID-nummer trainingsinstituut", "NL999", "Tel no. +31 118 000000"])).toEqual({});
  });
});
