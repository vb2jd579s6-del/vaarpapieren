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
/** "Rotterdam 2026-03-06 08:00 > Hamburg 2026-03-08", or "= Hamburg 2026-03-08 > 2026-03-10" for a stay; "?" is not told. */
const short = (text: string) =>
  read(text).proposals.map((p) => {
    const when = (date: string | null, time: string | null) => (date ?? "?") + (time ? ` ${time}` : "");
    const [start, end] = [when(p.departure, p.departureTime), p.open ? "open" : when(p.arrival, p.arrivalTime)];
    return p.kind === "stay" ? `= ${p.from.name || "?"} ${start} > ${end}` : `${p.from.name || "?"} ${start} > ${p.to.name || "?"} ${end}`;
  });

const STAY = ["= Rotterdam 2026-02-05 > 2026-02-15"];
const TRIP = ["Rotterdam 2026-03-06 > Hamburg 2026-03-08"];

describe("reading a stay", () => {
  it.each([
    "Van 5 tot 15 februari 2026 lagen we in Rotterdam in het droogdok",
    "Rotterdam, droogdok, 05-02-2026 t/m 15-02-2026",
    "5-2-2026 - 15-2-2026 Rotterdam",
    "5-15 feb 2026: Rotterdam",
    "rotterdam 5 feb - 15 feb 2026",
    "10 dagen in Rotterdam gelegen vanaf 5 februari 2026",
    "Tien dagen in Rotterdam gelegen, tot 15 februari 2026",
    "Aankomst Rotterdam 5 feb 2026, vertrek 15 feb 2026",
    "Rotterdam: aangekomen 5 feb 2026, vertrokken 15 feb 2026",
    "We were in dry dock in Rotterdam from 5 to 15 February 2026",
    "Moored in Rotterdam February 5-15, 2026",
    "Vom 5. bis 15. Februar 2026 lagen wir in Rotterdam im Trockendock",
    "5.2.2026 bis 15.2.2026 Rotterdam",
    "Estuvimos en Rotterdam del 5 al 15 de febrero de 2026 en dique seco",
    "Du 5 au 15 février 2026 à Rotterdam, en cale sèche",
    "Nasa Rotterdam kami mula 5 hanggang 15 Pebrero 2026",
    "NLRTM 2026-02-05 2026-02-15",
    "Tussen 5 en 15 februari 2026 in Rotterdam",
    "Ik heb van 5 februari tot 15 februari 2026 in het droogdok gelegen in Rotterdam bij Damen",
    "Droogdok bij Hamburg Werft, in Rotterdam, 5-15 feb 2026",
    "Aangemonsterd 5 feb 2026 in Rotterdam, afgemonsterd 15 feb 2026",
  ])("%s", (text) => expect(short(text)).toEqual(STAY));

  it("keeps times, and says so when still there", () => {
    expect(short("Rotterdam 05-02-2026 10:00 - 15-02-2026 15:00")).toEqual(["= Rotterdam 2026-02-05 10:00 > 2026-02-15 15:00"]);
    expect(short("Sinds 15 december 2026 in Rotterdam")).toEqual(["= Rotterdam 2026-12-15 > open"]);
    expect(short("Van 15-12-2026 tot heden in Rotterdam")).toEqual(["= Rotterdam 2026-12-15 > open"]);
  });
  it("leaves empty what the text does not tell", () => {
    expect(short("10 dagen in het droogdok gelegen in Rotterdam")).toEqual(["= Rotterdam ? > ?"]);
    expect(short("Droogdok in Rotterdam op 5 februari 2026")).toEqual(["= Rotterdam 2026-02-05 > ?"]);
  });
  it("asks for the port when only the dates are told, unless the text was at a port", () => {
    expect(short("In het droogdok, 5 feb 2026 10:00 - 15 feb 2026 15:00")).toEqual(["= ? 2026-02-05 10:00 > 2026-02-15 15:00"]);
    expect(short("Aangekomen in Rotterdam op 5 feb 2026. In droogdok van 5 tot 15 feb 2026.")).toEqual(STAY);
    expect(short("Vakantie van 5 tot 15 feb 2026")).toEqual([]);
  });
  it("takes the port from the line above", () => {
    expect(short("Rotterdam\n5-2-2026 - 15-2-2026\n\nRiga (droogdok)\n18-2-2026 - 22-2-2026")).toEqual([...STAY, "= Riga 2026-02-18 > 2026-02-22"]);
    expect(short("Rotterdam\nHamburg\n6-3-2026 - 8-3-2026")).toEqual([]);
  });
  it("puts turned around dates right", () => {
    expect(short("Rotterdam 15-02-2026 - 05-02-2026")).toEqual(STAY);
  });
  it("joins the days of a log", () => {
    expect(short("5 feb 2026 Rotterdam, verven\n6 feb 2026 Rotterdam, dok droog\n15 feb 2026 Rotterdam")).toEqual(STAY);
  });
  it("reads several in a row", () => {
    expect(short("5-15 feb 2026 Rotterdam, 18-22 feb 2026 Riga")).toEqual([...STAY, "= Riga 2026-02-18 > 2026-02-22"]);
  });
});

describe("reading a voyage", () => {
  it.each([
    "Rotterdam - Hamburg 6 mrt 2026 - 8 mrt 2026",
    "Van Rotterdam naar Hamburg, vertrokken 6 maart 2026, aangekomen 8 maart 2026",
    "Vertrek Rotterdam 6-3-2026, aankomst Hamburg 8-3-2026",
    "Op 6 maart 2026 vertrokken uit Rotterdam en op 8 maart 2026 aangekomen in Hamburg",
    "Rotterdam vertrokken 6 mrt 2026, Hamburg aangekomen 8 mrt 2026",
    "Vertrokken uit Rotterdam naar Hamburg op 6 mrt 2026. Aangekomen op 8 mrt 2026.",
    "Naar Hamburg vanuit Rotterdam, 6 t/m 8 maart 2026",
    "Rotterdam → Hamburg 06-03-2026 08-03-2026",
    "Rotterdam\tHamburg\t2026-03-06\t2026-03-08",
    "Departed Rotterdam 6 Mar 2026, arrived Hamburg 8 Mar 2026",
    "Sailed from Rotterdam to Hamburg, March 6 - March 8, 2026",
    "Abfahrt Rotterdam 6.3.2026, Ankunft Hamburg 8.3.2026",
    "Salida de Rotterdam el 6 de marzo de 2026, llegada a Hamburgo el 8 de marzo de 2026",
    "Départ de Rotterdam le 6 mars 2026, arrivée à Hambourg le 8 mars 2026",
    "Umalis sa Rotterdam noong 6 Marso 2026, dumating sa Hamburg noong 8 Marso 2026",
    "06/03/2026 Dep R'dam\n08/03/2026 Arr Hamburg",
    "6 mrt 2026 Rotterdam - 8 mrt 2026 Hamburg",
    "Op 6 maart 2026 gingen we weg uit Rotterdam naar Hamburg waar we 8 maart aankwamen",
    "Pag-alis: Rotterdam 6-3-2026\nPagdating: Hamburg 8-3-2026",
  ])("%s", (text) => expect(short(text)).toEqual(TRIP));

  it("follows a ship's log, with the date above or in front", () => {
    const expected = ["Rotterdam 2026-03-06 08:30 > Hamburg 2026-03-08 14:00", "Hamburg 2026-03-10 06:15 > Riga 2026-03-13 22:00"];
    expect(short("6 mrt 2026\n08:30 vertrek Rotterdam\n8 mrt 2026\n14:00 aankomst Hamburg\n14:45 afgemeerd\n10 mrt 2026\n06:15 vertrek naar Riga\n13 mrt 2026\n22:00 aankomst")).toEqual(expected);
    expect(short("06-03-2026 0830 uur vertrek Rotterdam\n08-03-2026 1400 uur aankomst Hamburg\n10-03-2026 0615 uur vertrek Hamburg\n13-03-2026 2200 uur aankomst Riga")).toEqual(expected);
  });
  it("tells a stay before the first voyage, and leaves those between voyages to the app", () => {
    expect(short("Aankomst Rotterdam 5 feb 2026; vertrek Rotterdam 15 feb 2026; aankomst Hamburg 17 feb 2026; vertrek Hamburg 22 feb 2026; aankomst Riga 25 feb 2026")).toEqual([
      ...STAY, "Rotterdam 2026-02-15 > Hamburg 2026-02-17", "Hamburg 2026-02-22 > Riga 2026-02-25",
    ]);
  });
  it("reads a story", () => {
    const expected = ["= Rotterdam 2026-02-05 > 2026-02-15", "Rotterdam 2026-02-15 > Riga 2026-02-18"];
    expect(short("Op 5 februari 2026 kwamen we aan in Rotterdam en op 15 februari gingen we weg naar Riga waar we 18 februari aankwamen")).toEqual(expected);
    expect(short("Van 5 t/m 15 februari 2026 in Rotterdam gelegen. Daarna op 15 februari vertrokken naar Riga, daar 18 februari aangekomen.")).toEqual(expected);
    expect(short("In Rotterdam aangekomen op 5 februari 2026 om 10.30 en vertrokken op 15 februari om 15.00 naar Riga. In Riga aangekomen op 18 februari.")).toEqual([
      "= Rotterdam 2026-02-05 10:30 > 2026-02-15 15:00", "Rotterdam 2026-02-15 15:00 > Riga 2026-02-18",
    ]);
  });
  it("does not guess when it cannot tell which date is which", () => {
    const text = "Rotterdam - Hamburg - Riga 6 mrt 2026 - 14 mrt 2026";
    expect(read(text)).toEqual({ proposals: [], unused: [text] });
    expect(short("Naar Hamburg 6 mrt 2026 - 8 mrt 2026")).toEqual(["? 2026-03-06 > Hamburg 2026-03-08"]);
  });
  it("leaves a missing arrival or port open", () => {
    expect(short("Vertrek uit Rotterdam naar Hamburg 6 mrt 2026")).toEqual(["Rotterdam 2026-03-06 > Hamburg ?"]);
    expect(short("Aankomst Hamburg 8 mrt 2026")).toEqual(["= Hamburg 2026-03-08 > ?"]);
  });
  it("reads the distance", () => {
    expect(["305,5 zeemijl", "1.250 nm", "300 nautical miles"].map((d) => read(`Rotterdam - Hamburg 6-3-2026 - 8-3-2026, ${d}`).proposals[0].distance)).toEqual([305.5, 1250, 300]);
  });
});

describe("reading a table", () => {
  const HEADER = "Van | Naar | Vertrek datum | Vertrek tijd | Aankomst datum | Aankomst tijd";
  const TIMED = ["Rotterdam 2026-02-01 14:25 > Hamburg 2026-02-03 16:10"];

  it("keeps every voyage, also with ports that are not in the list and an empty cell", () => {
    const text = `${HEADER}
Buckie | Erith | 01-02-2026 | 14:25 | 02-02-2026 | 16:10
Erith | Leixões | 03-02-2026 | 07:40 | 09-02-2026 | 21:05
Leixões | Lindø | 10-02-2026 | | 17-02-2026 | 06:35
Lindø | Ergenshuizen | 17-02-2026 | 11:50 | 23-02-2026 | 22:15`;
    expect(short(text)).toEqual([
      "Buckie Harbor 2026-02-01 14:25 > Erith 2026-02-02 16:10",
      "Erith 2026-02-03 07:40 > Porto De Leixoes 2026-02-09 21:05",
      "Porto De Leixoes 2026-02-10 > Lindø 2026-02-17 06:35",
      "Lindø 2026-02-17 11:50 > Ergenshuizen 2026-02-23 22:15",
    ]);
    const { proposals, unused } = read(text);
    expect(unused).toEqual([]);
    expect(proposals.map((p) => [p.doubts, p.notes])).toEqual(proposals.map(() => [[], ""]));
    // All of them can be added at once.
    const drafts = proposals.map((p) => draftFrom(p, [], 1));
    drafts.forEach((d, i) => expect(draftProblem(d, drafts.filter((x) => x !== d).map((x, n) => asVoyage(x.input, n + 1))), String(i)).toBeNull());
  });
  it.each([
    `${HEADER}\nRotterdam | Hamburg | 01-02-2026 | 14:25 | 03-02-2026 | 16:10`,
    "| Van | Naar | Vertrek | Tijd | Aankomst | Tijd |\n|---|---|---|---|---|---|\n| Rotterdam | Hamburg | 01-02-2026 | 14:25 | 03-02-2026 | 16:10 |",
    "Vertrekhaven\tAankomsthaven\tVertrekdatum\tVertrektijd\tAankomstdatum\tAankomsttijd\nRotterdam\tHamburg\t1-2-2026\t1425\t3-2-2026\t16.10",
    "Van;Naar;Datum;Tijd;Datum;Tijd\nRotterdam;Hamburg;1-2-2026;14:25;3-2-2026;16:10",
    "Van,Naar,Vertrek,Aankomst\nRotterdam,Hamburg,2026-02-01 14:25,2026-02-03 16:10",
    "Van   Naar   Vertrek   Aankomst\nRotterdam   Hamburg   1-2-2026 14:25   3-2-2026 16:10",
    "Aankomst tijd | Aankomst datum | Naar | Vertrek tijd | Vertrek datum | Van\n16:10 | 3-2-2026 | Hamburg | 14:25 | 1-2-2026 | Rotterdam",
    "Van | Datum | Tijd | Naar | Datum | Tijd\nRotterdam | 1-2-2026 | 14:25 | Hamburg | 3-2-2026 | 16:10",
    "From | To | Departure date | Departure time | Arrival date | Arrival time\nRotterdam | Hamburg | 1 Feb 2026 | 14:25 | 3 Feb 2026 | 16:10",
    "Port of departure | Port of arrival | ETD | ETA\nNLRTM | Hamburg (DE) | 1-2-2026 14:25 | 3-2-2026 16:10",
    "Von | Nach | Abfahrtsdatum | Abfahrtszeit | Ankunftsdatum | Ankunftszeit\nRotterdam | Hamburg | 1.2.2026 | 14:25 | 3.2.2026 | 16:10",
    "Origen | Destino | Fecha de salida | Hora de salida | Fecha de llegada | Hora de llegada\nRotterdam | Hamburgo | 1/2/2026 | 14:25 | 3/2/2026 | 16:10",
    "De | À | Date de départ | Heure de départ | Date d'arrivée | Heure d'arrivée\nRotterdam | Hambourg | 1/2/2026 | 14:25 | 3/2/2026 | 16:10",
    "Mula | Patungo | Petsa ng alis | Oras ng alis | Petsa ng dating | Oras ng dating\nRotterdam | Hamburg | 1/2/2026 | 14:25 | 3/2/2026 | 16:10",
    "Rotterdam | Hamburg | 01-02-2026 | 14:25 | 03-02-2026 | 16:10",
    "Van | Naar | Trossen los | Trossen vast\nRotterdam | Hamburg | 01-02-2026 14:25 | 03-02-2026 16:10",
  ])("%s", (text) => {
    expect(short(text)).toEqual(TIMED);
    expect(read(text).proposals[0].notes).toBe("");
  });
  it("does not move a time to the other date, or make up what is missing", () => {
    expect(short(`${HEADER}\nErith | Hamburg | 01-02-2026 | | 03-02-2026 | 16:10\nHamburg | Erith | | | 05-02-2026 | 08:00\nErith | Riga | 07-02-2026 | 09:00 | |`)).toEqual([
      "Erith 2026-02-01 > Hamburg 2026-02-03 16:10", "Erith 2026-02-07 09:00 > Riga ?", "Hamburg ? > Erith 2026-02-05 08:00",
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
    expect(short("Rotterdam - Droogdok 5-2-2026 - 15-2-2026")).toEqual(STAY);
    expect(short("Rotterdam | Droogdok | 5-2-2026 | 15-2-2026")).toEqual(STAY);
  });
  it("goes on with ordinary sentences after a table", () => {
    expect(short(`${HEADER}\nErith | Rotterdam | 03-02-2026 | | 05-02-2026 |\n\nVan 5 tot 15 februari 2026 lagen we in Rotterdam`)).toEqual(["Erith 2026-02-03 > Rotterdam 2026-02-05", ...STAY]);
  });
});

describe("doubts", () => {
  it("takes the last time a day occurred when the year is missing, and says so", () => {
    expect(short("Rotterdam 5 feb - 15 feb")).toEqual(STAY);
    expect(read("Rotterdam 5 feb - 15 feb").proposals[0].doubts).toEqual(["year"]);
    expect(short("Rotterdam 28 dec - 2 jan")).toEqual(["= Rotterdam 2025-12-28 > 2026-01-02"]);
    expect(read("Rotterdam 5 feb - 15 feb 2026").proposals[0].doubts).toEqual([]);
    expect(short("Rotterdam 28 dec - 2 jan 2026")).toEqual(["= Rotterdam 2025-12-28 > 2026-01-02"]);
  });
  it("says when several ports have the name", () => {
    const [p] = read("Aberdeen 5-15 feb 2026").proposals;
    expect([p.doubts, ports.find((x) => x.id === p.from.id && x.name === p.from.name)?.country]).toEqual([["port"], "GB"]);
  });
  it("keeps a port that is not in the list by its name", () => {
    expect(read("Van 5 tot 15 februari 2026 in Ergenshuizen").proposals[0].from).toEqual({ id: null, name: "Ergenshuizen" });
  });
  it("lists what it could not use", () => {
    expect(read("Op 7 feb 2026 verf gekocht\nGisteren mooi weer\nRotterdam 5-15 feb 2026").unused).toEqual(["Op 7 feb 2026 verf gekocht"]);
    expect(read("Gewoon een verhaal zonder iets erin.")).toEqual({ proposals: [], unused: [] });
    expect(read("")).toEqual({ proposals: [], unused: [] });
  });
});

describe("names and notes", () => {
  it("does not take a vessel for a port", () => {
    expect(short("Met de MV Rotterdam van 5 tot 15 feb 2026 in Hamburg")).toEqual(["= Hamburg 2026-02-05 > 2026-02-15"]);
    expect(read("Met de MV Rotterdam van 5 tot 15 feb 2026 in Hamburg").proposals[0].vesselId).toBe(2);
    expect(read("Noordzee: 5 tot 15 feb 2026 in Hamburg").proposals[0].vesselId).toBe(1);
    expect(short("MS Antwerpen Express, Hamburg 5-15 feb 2026")).toEqual(["= Hamburg 2026-02-05 > 2026-02-15"]);
  });
  it("does not take ordinary words for ports", () => {
    expect(short("Par le port de Hamburg, 5-15 feb 2026. Male crew only. Leer gekocht bij Bath.")).toEqual(["= Hamburg 2026-02-05 > 2026-02-15"]);
    expect(short("Split 5-15 feb 2026")).toEqual(["= Split 2026-02-05 > 2026-02-15"]);
  });
  it("keeps the sentence as a note only when it tells more", () => {
    expect(read("Van 5 tot 15 februari 2026 lagen we in Rotterdam").proposals[0].notes).toBe("");
    expect(read("Droogdok Rotterdam, 5-15 feb 2026, nieuwe schroef").proposals[0].notes).toBe("Droogdok Rotterdam, 5-15 feb 2026, nieuwe schroef");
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
      expect(read(`in ${alias} 5-15 feb 2026`).proposals[0]?.from.name, alias).toBe(name);
    }
  });
});

it("stays quick with a long text", () => {
  const line = "Van 5 tot 15 februari 2026 lagen we in Rotterdam in het droogdok en daarna naar Hamburg gevaren.\n";
  const start = performance.now();
  read(line.repeat(500));
  expect(performance.now() - start).toBeLessThan(2000);
});

it("reads the example shown in the window, in every language", async () => {
  for (const code of ["nl", "en", "de", "es", "fr", "tl"]) {
    const dictionary = Object.values(await import(`../../i18n/${code}.ts`)).find((x) => typeof x === "object" && x !== null && "voyages" in x) as typeof import("../../i18n/nl").nl;
    expect(short(dictionary.voyages.fromText.placeholder), code).toEqual(["= Rotterdam 2026-02-05 > 2026-02-15", "Rotterdam 2026-02-16 08:00 > Hamburg 2026-02-18"]);
  }
});
