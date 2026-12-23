import { fold } from "./ports";

/**
 * Tables in pasted text: from a spreadsheet, a chat or an e-mail. Only splits them into cells and
 * says what the header tells about each column; voyageText.ts reads the cells.
 */
export interface Column {
  /** Whether it is about the departure or the arrival; null when the header does not tell. */
  side: "start" | "end" | null;
  kind: "date" | "time" | "port" | "miles" | "vessel" | null;
}

export interface TableRow {
  cells: string[];
  /** Null without a header. */
  columns: Column[] | null;
  /** Under "arrival" and "departure" with one port: from arriving until leaving, not the other way around. */
  calls: boolean;
}

export interface Line {
  text: string;
  row: TableRow | null;
}

const words = (text: string) => new Set(text.trim().split(/\s+/));

// ---- Words of a header, in the six languages of the app; folded (lower case, no accents) ----

const START = words(`vertrek vertrokken afvaart begin start oorsprong departure departed depart dep etd atd sailed origin
  abfahrt abgefahren beginn salida origen inicio origine debut alis umalis simula`);
const END = words(`aankomst aangekomen bestemming einde eind arrival arrived arr eta ata end destination
  ankunft angekommen ziel ende llegada destino fin arrivee pagdating dating dumating destinasyon`);
/** Only when none of the words above is there: "port of arrival", "haven van aankomst". */
const FROM = words("van vanuit uit from von ab desde de du mula");
const UNTIL = words("naar tot tm to until till nach bis hacia hasta a au vers jusqu papunta patungo hanggang");
const KINDS: [NonNullable<Column["kind"]>, Set<string>][] = [
  ["date", words("datum date dates fecha petsa dag day tag dia jour")],
  ["time", words("tijd tijdstip time zeit uhrzeit hora heure oras uur")],
  ["port", words("haven havens port hafen puerto daungan plaats place location ort lugar lieu")],
  ["miles", words("afstand mijl mijlen zeemijl zeemijlen nm miles distance entfernung distanz seemeilen sm distancia millas milles layo distansya")],
  ["vessel", words("schip scheepsnaam ship vessel schiff buque barco navire bateau barko")],
];
const FILLER = words("pag of ng sa der die den des del la el le the d l te in at om op local lokaal lokale lt lmt utc gmt en and");

const kindOf = (word: string) => KINDS.find(([, set]) => set.has(word))?.[0] ?? null;

/** Null when the cell holds anything else than header words. */
function columnOf(cell: string): Column | null {
  const column: Column = { side: null, kind: null };
  let weak: Column["side"] = null;
  for (const word of fold(cell).split(/[^\p{L}\p{N}]+/u).filter(Boolean)) {
    // "vertrekdatum", "abfahrtszeit"
    const cut = [...word].findIndex((_, i) => i > 2 && kindOf(word.slice(i)) !== null && [word.slice(0, i), word.slice(0, i).replace(/s$/, "")].some((w) => START.has(w) || END.has(w)));
    const [stem, rest] = cut > 0 ? [word.slice(0, cut), word.slice(cut)] : [word, null];
    const has = (set: Set<string>) => set.has(stem) || (rest !== null && set.has(stem.replace(/s$/, "")));
    const kind = kindOf(rest ?? stem);
    if (has(START)) column.side ??= "start";
    else if (has(END)) column.side ??= "end";
    else if (FROM.has(stem)) weak ??= "start";
    else if (UNTIL.has(stem)) weak ??= "end";
    else if (kind === null && !FILLER.has(stem)) return null;
    column.kind ??= kind;
  }
  column.side ??= weak;
  return column.side === null && column.kind === null ? null : column;
}

const SEPARATORS = [/\|/, /\t/, /;/, /,/, / {2,}/];
const SPACES = SEPARATORS[4];
/** Commas and semicolons are in sentences too: a comma only separates cells under a header. */
const WITHOUT_HEADER = [SEPARATORS[0], SEPARATORS[1], SEPARATORS[2], SPACES];

const split = (line: string, separator: RegExp) =>
  (separator === SPACES ? line.trim() : separator.source === "\\|" ? line.trim().replace(/^\|/, "") : line)
    .split(separator)
    .map((cell) => cell.trim().replace(/^"(.*)"$/, "$1").replace(/^\*\*(.*)\*\*$/, "$1").trim())
    .map((cell) => (/^[-–—?./]*$/.test(cell) ? "" : cell));

function headerOf(line: string) {
  if (/\d/.test(line)) return null;
  for (const separator of SEPARATORS) {
    const cells = split(line, separator);
    if (cells.filter(Boolean).length < 3) continue;
    const found = cells.map(columnOf);
    if (!found.some((c) => c?.side === "start") || !found.some((c) => c?.side === "end")) continue;
    const columns = found.map((c) => c ?? { side: null, kind: null });
    // Dates of which the header does not say more: first the departure. A time goes with the date before it.
    let dates = 0;
    let last: Column["side"] = null;
    columns.forEach((column) => {
      if (column.kind === "date") last = column.side ??= dates++ === 0 ? "start" : "end";
      else if (column.kind === "time") column.side ??= last ?? "start";
      else if (column.kind === null && column.side !== null) last = column.side;
    });
    const calls = /aankomst|aangekomen|arriv|\barr\b|\beta\b|\bata\b|ankunft|llegada|dating|dumating/.test(fold(line));
    return { separator, columns, calls };
  }
  return null;
}

/** The lines of a text, each with its cells when it looks like a row of a table; headers are left out. */
export function linesOf(text: string): Line[] {
  let header: ReturnType<typeof headerOf> = null;
  return text.normalize("NFC").split(/[\r\n]+/).flatMap((line): Line[] => {
    if (!line.trim() || /^[\s|:+=-]*--[\s|:+=-]*$/.test(line)) return [];
    const next = headerOf(line);
    if (next) {
      header = next;
      return [];
    }
    if (header) {
      const cells = split(line, header.separator);
      // Between spaces an empty cell cannot be seen, so then the columns only fit when all are there.
      if (cells.length > 1 && (header.separator !== SPACES || cells.length === header.columns.length)) return [{ text: line.trim(), row: { cells, columns: header.columns, calls: header.calls } }];
      if (cells.length <= 1) header = null;
    }
    for (const separator of WITHOUT_HEADER) {
      const cells = split(line, separator);
      if (cells.filter(Boolean).length >= 3) return [{ text: line.trim(), row: { cells, columns: null, calls: false } }];
    }
    return [{ text: line, row: null }];
  });
}
