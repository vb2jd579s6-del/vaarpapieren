import { describe, expect, it } from "vitest";
import rows from "../../assets/ports.json";
import { portFrom, type PortRow } from "./ports";
import type { Vessel } from "./vessels";
import { asVoyage, draftFrom, draftProblem } from "./voyageDraft";
import { PORT_ALIASES, readVoyageText } from "./voyageText";

const ports = (rows as PortRow[]).map(portFrom);
const TODAY = "2026-12-22";
const vessel = (id: number, name: string): Vessel => ({ id, name, vessel_type: null, imo_number: null, length_m: null, breadth_m: null, created_at: "", updated_at: "" });
const vessels = [vessel(1, "MV Noordzee"), vessel(2, "MV Rotterdam")];
const read = (text: string) => readVoyageText(text, ports, vessels, TODAY);
/** "Rotterdam 2026-09-01 08:00 > Hamburg 2026-09-03", or "= Hamburg 2026-09-03 > 2026-09-05" for a stay; "?" is not told. */
const short = (text: string) =>
  read(text).proposals.map((p) => {
    const when = (date: string | null, time: string | null) => (date ?? "?") + (time ? ` ${time}` : "");
    const [start, end] = [when(p.departure, p.departureTime), p.open ? "open" : when(p.arrival, p.arrivalTime)];
    return p.kind === "stay" ? `= ${p.from.name || "?"} ${start} > ${end}` : `${p.from.name || "?"} ${start} > ${p.to.name || "?"} ${end}`;
  });

const STAY = ["= Rotterdam 2026-08-03 > 2026-08-13"];
const TRIP = ["Rotterdam 2026-09-01 > Hamburg 2026-09-03"];

describe("reading a stay", () => {
  it.each([
    "Van 3 tot 13 augustus 2026 lagen we in Rotterdam in het droogdok",
    "Rotterdam, droogdok, 03-08-2026 t/m 13-08-2026",
    "3-8-2026 - 13-8-2026 Rotterdam",
    "3-13 aug 2026: Rotterdam",
    "rotterdam 3 aug - 13 aug 2026",
    "10 dagen in Rotterdam gelegen vanaf 3 augustus 2026",
    "Tien dagen in Rotterdam gelegen, tot 13 augustus 2026",
    "Aankomst Rotterdam 3 aug 2026, vertrek 13 aug 2026",
    "Rotterdam: aangekomen 3 aug 2026, vertrokken 13 aug 2026",
    "We were in dry dock in Rotterdam from 3 to 13 August 2026",
    "Moored in Rotterdam August 3-13, 2026",
    "Vom 3. bis 13. August 2026 lagen wir in Rotterdam im Trockendock",
    "3.8.2026 bis 13.8.2026 Rotterdam",
    "Estuvimos en Rotterdam del 3 al 13 de agosto de 2026 en dique seco",
    "Du 3 au 13 août 2026 à Rotterdam, en cale sèche",
    "Nasa Rotterdam kami mula 3 hanggang 13 Agosto 2026",
    "NLRTM 2026-08-03 2026-08-13",
    "Tussen 3 en 13 augustus 2026 in Rotterdam",
    "Ik heb van 3 augustus tot 13 augustus 2026 in het droogdok gelegen in Rotterdam bij Damen",
    "Droogdok bij Hamburg Werft, in Rotterdam, 3-13 aug 2026",
    "Aangemonsterd 3 aug 2026 in Rotterdam, afgemonsterd 13 aug 2026",
  ])("%s", (text) => expect(short(text)).toEqual(STAY));

  it("keeps times, and says so when still there", () => {
    expect(short("Rotterdam 03-08-2026 10:00 - 13-08-2026 15:00")).toEqual(["= Rotterdam 2026-08-03 10:00 > 2026-08-13 15:00"]);
    expect(short("Sinds 15 december 2026 in Rotterdam")).toEqual(["= Rotterdam 2026-12-15 > open"]);
    expect(short("Van 15-12-2026 tot heden in Rotterdam")).toEqual(["= Rotterdam 2026-12-15 > open"]);
  });
  it("leaves empty what the text does not tell", () => {
    expect(short("10 dagen in het droogdok gelegen in Rotterdam")).toEqual(["= Rotterdam ? > ?"]);
    expect(short("Droogdok in Rotterdam op 3 augustus 2026")).toEqual(["= Rotterdam 2026-08-03 > ?"]);
  });
  it("asks for the port when only the dates are told, unless the text was at a port", () => {
    expect(short("In het droogdok, 3 aug 2026 10:00 - 13 aug 2026 15:00")).toEqual(["= ? 2026-08-03 10:00 > 2026-08-13 15:00"]);
    expect(short("Aangekomen in Rotterdam op 3 aug 2026. In droogdok van 3 tot 13 aug 2026.")).toEqual(STAY);
    expect(short("Vakantie van 3 tot 13 aug 2026")).toEqual([]);
  });
  it("takes the port from the line above", () => {
    expect(short("Rotterdam\n3-8-2026 - 13-8-2026\n\nRiga (droogdok)\n16-8-2026 - 20-8-2026")).toEqual([...STAY, "= Riga 2026-08-16 > 2026-08-20"]);
    expect(short("Rotterdam\nHamburg\n1-9-2026 - 3-9-2026")).toEqual([]);
  });
  it("puts turned around dates right", () => {
    expect(short("Rotterdam 13-08-2026 - 03-08-2026")).toEqual(STAY);
  });
  it("joins the days of a log", () => {
    expect(short("3 aug 2026 Rotterdam, verven\n4 aug 2026 Rotterdam, dok droog\n13 aug 2026 Rotterdam")).toEqual(STAY);
  });
  it("reads several in a row", () => {
    expect(short("3-13 aug 2026 Rotterdam, 16-20 aug 2026 Riga")).toEqual([...STAY, "= Riga 2026-08-16 > 2026-08-20"]);
  });
});

describe("reading a voyage", () => {
  it.each([
    "Rotterdam - Hamburg 1 sep 2026 - 3 sep 2026",
    "Van Rotterdam naar Hamburg, vertrokken 1 september 2026, aangekomen 3 september 2026",
    "Vertrek Rotterdam 1-9-2026, aankomst Hamburg 3-9-2026",
    "Op 1 september 2026 vertrokken uit Rotterdam en op 3 september 2026 aangekomen in Hamburg",
    "Rotterdam vertrokken 1 sep 2026, Hamburg aangekomen 3 sep 2026",
    "Vertrokken uit Rotterdam naar Hamburg op 1 sep 2026. Aangekomen op 3 sep 2026.",
    "Naar Hamburg vanuit Rotterdam, 1 t/m 3 september 2026",
    "Rotterdam → Hamburg 01-09-2026 03-09-2026",
    "Rotterdam\tHamburg\t2026-09-01\t2026-09-03",
    "Departed Rotterdam 1 Sep 2026, arrived Hamburg 3 Sep 2026",
    "Sailed from Rotterdam to Hamburg, September 1 - September 3, 2026",
    "Abfahrt Rotterdam 1.9.2026, Ankunft Hamburg 3.9.2026",
    "Salida de Rotterdam el 1 de septiembre de 2026, llegada a Hamburgo el 3 de septiembre de 2026",
    "Départ de Rotterdam le 1er septembre 2026, arrivée à Hambourg le 3 septembre 2026",
    "Umalis sa Rotterdam noong 1 Setyembre 2026, dumating sa Hamburg noong 3 Setyembre 2026",
    "01/09/2026 Dep R'dam\n03/09/2026 Arr Hamburg",
    "1 sep 2026 Rotterdam - 3 sep 2026 Hamburg",
    "Op 1 september 2026 gingen we weg uit Rotterdam naar Hamburg waar we 3 september aankwamen",
    "Pag-alis: Rotterdam 1-9-2026\nPagdating: Hamburg 3-9-2026",
  ])("%s", (text) => expect(short(text)).toEqual(TRIP));

  it("follows a ship's log, with the date above or in front", () => {
    const expected = ["Rotterdam 2026-09-01 08:30 > Hamburg 2026-09-03 14:00", "Hamburg 2026-09-05 06:15 > Riga 2026-09-08 22:00"];
    expect(short("1 sep 2026\n08:30 vertrek Rotterdam\n3 sep 2026\n14:00 aankomst Hamburg\n14:45 afgemeerd\n5 sep 2026\n06:15 vertrek naar Riga\n8 sep 2026\n22:00 aankomst")).toEqual(expected);
    expect(short("01-09-2026 0830 uur vertrek Rotterdam\n03-09-2026 1400 uur aankomst Hamburg\n05-09-2026 0615 uur vertrek Hamburg\n08-09-2026 2200 uur aankomst Riga")).toEqual(expected);
  });
  it("tells a stay before the first voyage, and leaves those between voyages to the app", () => {
    expect(short("Aankomst Rotterdam 3 aug 2026; vertrek Rotterdam 13 aug 2026; aankomst Hamburg 15 aug 2026; vertrek Hamburg 20 aug 2026; aankomst Riga 23 aug 2026")).toEqual([
      ...STAY, "Rotterdam 2026-08-13 > Hamburg 2026-08-15", "Hamburg 2026-08-20 > Riga 2026-08-23",
    ]);
  });
  it("reads a story", () => {
    const expected = ["= Rotterdam 2026-08-03 > 2026-08-13", "Rotterdam 2026-08-13 > Riga 2026-08-16"];
    expect(short("Op 3 augustus 2026 kwamen we aan in Rotterdam en op 13 augustus gingen we weg naar Riga waar we 16 augustus aankwamen")).toEqual(expected);
    expect(short("Van 3 t/m 13 augustus 2026 in Rotterdam gelegen. Daarna op 13 augustus vertrokken naar Riga, daar 16 augustus aangekomen.")).toEqual(expected);
    expect(short("In Rotterdam aangekomen op 3 augustus 2026 om 10.30 en vertrokken op 13 augustus om 15.00 naar Riga. In Riga aangekomen op 16 augustus.")).toEqual([
      "= Rotterdam 2026-08-03 10:30 > 2026-08-13 15:00", "Rotterdam 2026-08-13 15:00 > Riga 2026-08-16",
    ]);
  });
  it("does not guess when it cannot tell which date is which", () => {
    const text = "Rotterdam - Hamburg - Riga 1 sep 2026 - 9 sep 2026";
    expect(read(text)).toEqual({ proposals: [], unused: [text] });
    expect(short("Naar Hamburg 1 sep 2026 - 3 sep 2026")).toEqual(["? 2026-09-01 > Hamburg 2026-09-03"]);
  });
  it("leaves a missing arrival or port open", () => {
    expect(short("Vertrek uit Rotterdam naar Hamburg 1 sep 2026")).toEqual(["Rotterdam 2026-09-01 > Hamburg ?"]);
    expect(short("Aankomst Hamburg 3 sep 2026")).toEqual(["= Hamburg 2026-09-03 > ?"]);
  });
  it("reads the distance", () => {
    expect(["305,5 zeemijl", "1.250 nm", "300 nautical miles"].map((d) => read(`Rotterdam - Hamburg 1-9-2026 - 3-9-2026, ${d}`).proposals[0].distance)).toEqual([305.5, 1250, 300]);
  });
});

describe("reading a table", () => {
  const HEADER = "Van | Naar | Vertrek datum | Vertrek tijd | Aankomst datum | Aankomst tijd";
  const TIMED = ["Rotterdam 2026-02-01 13:45 > Hamburg 2026-02-03 18:00"];

  it("keeps every voyage, also with ports that are not in the list and an empty cell", () => {
    const text = `${HEADER}
Buckie | Erith | 01-02-2026 | 13:45 | 02-02-2026 | 18:00
Erith | Leixões | 03-02-2026 | 13:30 | 09-02-2026 | 19:30
Leixões | Lindø | 10-02-2026 | | 17-02-2026 | 08:15
Lindø | Ergenshuizen | 17-02-2026 | 13:20 | 23-02-2026 | 17:50`;
    expect(short(text)).toEqual([
      "Buckie Harbor 2026-02-01 13:45 > Erith 2026-02-02 18:00",
      "Erith 2026-02-03 13:30 > Porto De Leixoes 2026-02-09 19:30",
      "Porto De Leixoes 2026-02-10 > Lindø 2026-02-17 08:15",
      "Lindø 2026-02-17 13:20 > Ergenshuizen 2026-02-23 17:50",
    ]);
    const { proposals, unused } = read(text);
    expect(unused).toEqual([]);
    expect(proposals.map((p) => [p.doubts, p.notes])).toEqual(proposals.map(() => [[], ""]));
    // All of them can be added at once.
    const drafts = proposals.map((p) => draftFrom(p, [], 1));
    drafts.forEach((d, i) => expect(draftProblem(d, drafts.filter((x) => x !== d).map((x, n) => asVoyage(x.input, n + 1))), String(i)).toBeNull());
  });
  it.each([
    `${HEADER}\nRotterdam | Hamburg | 01-02-2026 | 13:45 | 03-02-2026 | 18:00`,
    "| Van | Naar | Vertrek | Tijd | Aankomst | Tijd |\n|---|---|---|---|---|---|\n| Rotterdam | Hamburg | 01-02-2026 | 13:45 | 03-02-2026 | 18:00 |",
    "Vertrekhaven\tAankomsthaven\tVertrekdatum\tVertrektijd\tAankomstdatum\tAankomsttijd\nRotterdam\tHamburg\t1-2-2026\t1345\t3-2-2026\t18.00",
    "Van;Naar;Datum;Tijd;Datum;Tijd\nRotterdam;Hamburg;1-2-2026;13:45;3-2-2026;18:00",
    "Van,Naar,Vertrek,Aankomst\nRotterdam,Hamburg,2026-02-01 13:45,2026-02-03 18:00",
    "Van   Naar   Vertrek   Aankomst\nRotterdam   Hamburg   1-2-2026 13:45   3-2-2026 18:00",
    "Aankomst tijd | Aankomst datum | Naar | Vertrek tijd | Vertrek datum | Van\n18:00 | 3-2-2026 | Hamburg | 13:45 | 1-2-2026 | Rotterdam",
    "Van | Datum | Tijd | Naar | Datum | Tijd\nRotterdam | 1-2-2026 | 13:45 | Hamburg | 3-2-2026 | 18:00",
    "From | To | Departure date | Departure time | Arrival date | Arrival time\nRotterdam | Hamburg | 1 Feb 2026 | 13:45 | 3 Feb 2026 | 18:00",
    "Port of departure | Port of arrival | ETD | ETA\nNLRTM | Hamburg (DE) | 1-2-2026 13:45 | 3-2-2026 18:00",
    "Von | Nach | Abfahrtsdatum | Abfahrtszeit | Ankunftsdatum | Ankunftszeit\nRotterdam | Hamburg | 1.2.2026 | 13:45 | 3.2.2026 | 18:00",
    "Origen | Destino | Fecha de salida | Hora de salida | Fecha de llegada | Hora de llegada\nRotterdam | Hamburgo | 1/2/2026 | 13:45 | 3/2/2026 | 18:00",
    "De | À | Date de départ | Heure de départ | Date d'arrivée | Heure d'arrivée\nRotterdam | Hambourg | 1/2/2026 | 13:45 | 3/2/2026 | 18:00",
    "Mula | Patungo | Petsa ng alis | Oras ng alis | Petsa ng dating | Oras ng dating\nRotterdam | Hamburg | 1/2/2026 | 13:45 | 3/2/2026 | 18:00",
    "Rotterdam | Hamburg | 01-02-2026 | 13:45 | 03-02-2026 | 18:00",
    "Van | Naar | Trossen los | Trossen vast\nRotterdam | Hamburg | 01-02-2026 13:45 | 03-02-2026 18:00",
  ])("%s", (text) => {
    expect(short(text)).toEqual(TIMED);
    expect(read(text).proposals[0].notes).toBe("");
  });
  it("does not move a time to the other date, or make up what is missing", () => {
    expect(short(`${HEADER}\nErith | Hamburg | 01-02-2026 | | 03-02-2026 | 18:00\nHamburg | Erith | | | 05-02-2026 | 08:00\nErith | Riga | 07-02-2026 | 09:00 | |`)).toEqual([
      "Erith 2026-02-01 > Hamburg 2026-02-03 18:00", "Erith 2026-02-07 09:00 > Riga ?", "Hamburg ? > Erith 2026-02-05 08:00",
    ]);
  });
  it("reads the vessel, the distance and other columns", () => {
    const [p] = read("Schip | Van | Naar | Vertrek | Aankomst | Afstand | Opmerking\nMV Rotterdam | Erith | Hamburg | 1-2-2026 | 3-2-2026 | 1.305,5 | Mist op zee").proposals;
    expect([p.vesselId, p.from.name, p.to.name, p.distance, p.notes]).toEqual([2, "Erith", "Hamburg", 1305.5, "Mist op zee"]);
  });
  it("reads a list of port calls as stays", () => {
    expect(short("Haven | Aankomst | Vertrek\nErith | 1-2-2026 | 3-2-2026")).toEqual(["= Erith 2026-02-01 > 2026-02-03"]);
    expect(short("Haven | Van | Tot\nErith | 1-2-2026 | 3-2-2026")).toEqual(["= Erith 2026-02-01 > 2026-02-03"]);
  });
  it("asks about a name it does not know when no header says that it is a port", () => {
    for (const text of ["Rotterdam | Ergenshuizen | 1-2-2026 | 3-2-2026", "Rotterdam - Ergenshuizen 1-2-2026 - 3-2-2026"]) {
      expect(short(text), text).toEqual(["Rotterdam 2026-02-01 > Ergenshuizen 2026-02-03"]);
      expect(read(text).proposals[0].doubts, text).toEqual(["unlisted"]);
    }
    expect(short("Ergenshuizen - Rotterdam 1-2-2026 - 3-2-2026")).toEqual(["Ergenshuizen 2026-02-01 > Rotterdam 2026-02-03"]);
    expect(short("Rotterdam - Droogdok 3-8-2026 - 13-8-2026")).toEqual(STAY);
    expect(short("Rotterdam | Droogdok | 3-8-2026 | 13-8-2026")).toEqual(STAY);
  });
  it("goes on with ordinary sentences after a table", () => {
    expect(short(`${HEADER}\nErith | Rotterdam | 01-08-2026 | | 03-08-2026 |\n\nVan 3 tot 13 augustus 2026 lagen we in Rotterdam`)).toEqual(["Erith 2026-08-01 > Rotterdam 2026-08-03", ...STAY]);
  });
});

describe("doubts", () => {
  it("takes the last time a day occurred when the year is missing, and says so", () => {
    expect(short("Rotterdam 3 aug - 13 aug")).toEqual(STAY);
    expect(read("Rotterdam 3 aug - 13 aug").proposals[0].doubts).toEqual(["year"]);
    expect(short("Rotterdam 28 dec - 2 jan")).toEqual(["= Rotterdam 2025-12-28 > 2026-01-02"]);
    expect(read("Rotterdam 3 aug - 13 aug 2026").proposals[0].doubts).toEqual([]);
    expect(short("Rotterdam 28 dec - 2 jan 2026")).toEqual(["= Rotterdam 2025-12-28 > 2026-01-02"]);
  });
  it("says when several ports have the name", () => {
    const [p] = read("Aberdeen 3-13 aug 2026").proposals;
    expect([p.doubts, ports.find((x) => x.id === p.from.id && x.name === p.from.name)?.country]).toEqual([["port"], "GB"]);
  });
  it("keeps a port that is not in the list by its name", () => {
    expect(read("Van 3 tot 13 augustus 2026 in Ergenshuizen").proposals[0].from).toEqual({ id: null, name: "Ergenshuizen" });
  });
  it("lists what it could not use", () => {
    expect(read("Op 5 aug 2026 verf gekocht\nGisteren mooi weer\nRotterdam 3-13 aug 2026").unused).toEqual(["Op 5 aug 2026 verf gekocht"]);
    expect(read("Gewoon een verhaal zonder iets erin.")).toEqual({ proposals: [], unused: [] });
    expect(read("")).toEqual({ proposals: [], unused: [] });
  });
});

describe("names and notes", () => {
  it("does not take a vessel for a port", () => {
    expect(short("Met de MV Rotterdam van 3 tot 13 aug 2026 in Hamburg")).toEqual(["= Hamburg 2026-08-03 > 2026-08-13"]);
    expect(read("Met de MV Rotterdam van 3 tot 13 aug 2026 in Hamburg").proposals[0].vesselId).toBe(2);
    expect(read("Noordzee: 3 tot 13 aug 2026 in Hamburg").proposals[0].vesselId).toBe(1);
    expect(short("MS Antwerpen Express, Hamburg 3-13 aug 2026")).toEqual(["= Hamburg 2026-08-03 > 2026-08-13"]);
  });
  it("does not take ordinary words for ports", () => {
    expect(short("Par le port de Hamburg, 3-13 aug 2026. Male crew only. Leer gekocht bij Bath.")).toEqual(["= Hamburg 2026-08-03 > 2026-08-13"]);
    expect(short("Split 3-13 aug 2026")).toEqual(["= Split 2026-08-03 > 2026-08-13"]);
  });
  it("keeps the sentence as a note only when it tells more", () => {
    expect(read("Van 3 tot 13 augustus 2026 lagen we in Rotterdam").proposals[0].notes).toBe("");
    expect(read("Droogdok Rotterdam, 3-13 aug 2026, nieuwe schroef").proposals[0].notes).toBe("Droogdok Rotterdam, 3-13 aug 2026, nieuwe schroef");
  });
  it("knows the ports of Europe by the name they have today, with their own letters", () => {
    const country = (name: string) => {
      const { from } = read(`Van | Naar | Vertrek | Aankomst\n${name} | Riga | 1-2-2026 | 3-2-2026`).proposals[0];
      return ports.find((p) => p.id === from.id && p.name === from.name)?.country;
    };
    const expected = {
      GB: "Erith Buckie Dover Falmouth Portsmouth Boston Runcorn Caernarfon", IE: "Kinsale Wicklow Dundalk", DK: "Lindø Rønne Helsingør Køge Ærøskøbing Aabenraa Næstved",
      NO: "Tromsø Bodø Florø Måløy Høyanger", IS: "Hafnarfjörður Seyðisfjörður Ísafjörður", PL: "Świnoujście Łeba Elbląg Gdańsk", FR: "Cherbourg Brest Roscoff",
      DE: "Brunsbüttel Travemünde Stade", ES: "Cartagena Palma Marbella", GI: "Gibraltar", HR: "Rijeka", GR: "Heraklion Mytilene Paros", NL: "Gorinchem Werkendam",
    };
    for (const [code, names] of Object.entries(expected)) for (const name of names.split(" ")) expect(country(name), name).toBe(code);
  });
  it("knows everyday names of ports", () => {
    for (const [alias, name] of Object.entries(PORT_ALIASES)) {
      expect(ports.some((p) => p.name === name), alias).toBe(true);
      expect(read(`in ${alias} 3-13 aug 2026`).proposals[0]?.from.name, alias).toBe(name);
    }
  });
});

it("stays quick with a long text", () => {
  const line = "Van 3 tot 13 augustus 2026 lagen we in Rotterdam in het droogdok en daarna naar Hamburg gevaren.\n";
  const start = performance.now();
  read(line.repeat(500));
  expect(performance.now() - start).toBeLessThan(2000);
});

it("reads the example shown in the window, in every language", async () => {
  for (const code of ["nl", "en", "de", "es", "fr", "tl"]) {
    const dictionary = Object.values(await import(`../../i18n/${code}.ts`)).find((x) => typeof x === "object" && x !== null && "voyages" in x) as typeof import("../../i18n/nl").nl;
    expect(short(dictionary.voyages.fromText.placeholder), code).toEqual(["= Rotterdam 2026-08-03 > 2026-08-13", "Rotterdam 2026-08-14 08:00 > Hamburg 2026-08-16"]);
  }
});
