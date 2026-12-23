import { addDays, daysBetween, isValidIsoDate } from "./dates";
import { fold, inEurope, type Port } from "./ports";
import { MONTH_NAMES } from "./scanInfo";
import type { Vessel } from "./vessels";
import { linesOf, type TableRow } from "./voyageTable";
import { parseTime, samePort, type PortRef } from "./voyages";

/**
 * Reads voyages and stays from notes or a ship's log, with fixed rules and on the computer itself.
 * It only proposes: what the text does not say stays empty, and what was assumed is a doubt, so the
 * user can check everything before it is saved.
 */
export interface VoyageProposal {
  kind: "passage" | "stay";
  /** For a stay, the port; then `to` is empty. An empty name means the text does not tell. */
  from: PortRef;
  to: PortRef;
  departure: string | null;
  departureTime: string | null;
  arrival: string | null;
  arrivalTime: string | null;
  /** Said to be still there, so no end is expected. */
  open: boolean;
  distance: number | null;
  /** The sentence, when it tells more than ports and dates. */
  notes: string;
  /** The vessel, when one of the user's own is named. */
  vesselId: number | null;
  /** The sentences it was read from. */
  source: string;
  /** year: not in the text; port: several have this name; unlisted: taken for a port, but not in the list. */
  doubts: ("year" | "port" | "unlisted")[];
}

export interface VoyageText {
  proposals: VoyageProposal[];
  /** Sentences with a date or a port that could not be used. */
  unused: string[];
}

const NO_PORT: PortRef = { id: null, name: "" };

// ---- Words, in the six languages of the app; folded (lower case, no accents) ----

const words = (text: string) => new Set(text.trim().split(/\s+/));

const ARRIVE = words(`aankomst aangekomen aankomen arriveerde arriveerden gearriveerd binnengelopen binnengekomen afgemeerd
  kwam kwamen aankwam aankwamen aankomend arr ata eta aank came kam kamen llego
  arrival arrived arrive arriving berthed ankunft angekommen eingelaufen angelegt festgemacht
  llegada llegamos llegue llegado llegando arribo arribamos atracado atracamos arrivee arrive arrives accoste accostes pagdating dumating`);
const DEPART = words(`vertrek vertrokken vertrekken vertrok uitgevaren afgevaren weggevaren losgegooid ontmeerd
  ging gingen voer voeren gevaren wegging weggingen dep atd etd vertr went fuhr fuhren gefahren partimos partio zarpo navegamos
  departure departed depart departing left sailed unmoored abfahrt abgefahren ausgelaufen abgelegt losgemacht
  salida salimos sali salido zarpamos zarpe zarpado depart parti partis appareille appareillage pag-alis umalis`);
const STAY = words(`gelegen lag lagen ligt liggen lig verblijf verbleven droogdok dok stilgelegen dokbeurt werf
  stay stayed moored drydock dock docked lying aufenthalt trockendock werft gelegen lagen
  estancia estuvimos estuve dique sejour cale reste restes nanatili nakahinto pananatili`);
const SINCE = words("sinds since seit depuis");
const NOW = words("heden nu now present jetzt heute ahora hoy maintenant aujourd ngayon today vandaag");
const FROM = words("van vanuit uit from von aus desde de du mula galing");
const TO = words("naar richting to towards for nach richtung hacia vers papunta papuntang");
const AT = words("in te at im en a au sa haven port hafen puerto daungan");
/** What follows is a yard or a neighbour, not the port itself. */
const NEAR = words("bij near bei chez cerca pres");
const AND = words("en and und y et at tapos daarna then dann");
const NUMBERS: Record<string, number> = {};
`een one ein eine una un une isang|twee two zwei dos deux dalawang|drie three drei tres trois tatlong|vier four vier cuatro quatre apat|vijf five funf cinco cinq limang|zes six sechs seis six anim|zeven seven sieben siete sept pitong|acht eight acht ocho huit walong|negen nine neun nueve neuf siyam|tien ten zehn diez dix sampung`
  .split("|")
  .forEach((list, i) => list.split(" ").forEach((w) => (NUMBERS[w] = i + 1)));

/** Ports whose name is also an ordinary word: only taken as a port after "in", "to" and so on, or when nothing else fits. */
const ORDINARY = words(`alta amble bar bath bed berg bethel bon bona bone bowling brake bud cardinal colon convent cork drag empire ende eureka
  faro fortune friendship hals homer leer linden male manta mega mobile moss nice orange par para patron police providence
  ream reserve rome rota sauce split superior supe todd turbo vita waterfall wick banana anchorage chin coo jordan
  boom born doel essen hel mol nes norden worms peel tau stein haren kats rees verden muros navia redon roses barth stade puck velas hydra cee lom`);
/** What can follow "in" with a capital and is no port. */
const NO_PORT_NAME = words(`droogdok dok dock drydock dry haven hafen port puerto werf werft scheepswerf trockendock reede rede ankerplaats dique cale
  reparatie reparatur ballast maandag dinsdag woensdag donderdag vrijdag zaterdag zondag monday tuesday wednesday thursday friday saturday sunday
  montag dienstag mittwoch donnerstag freitag samstag sonntag lunes martes miercoles jueves viernes sabado domingo lundi mardi mercredi jeudi vendredi samedi dimanche`);
/** Words that say nothing worth keeping as a note. */
const FILLER = words(`we wij ik hebben heb had hadden was waren zijn ben is om op de het een der den dem die das the of on at from to we i were been had have
  tot tm t m en and und y et bis until till through hasta al a au jusqu el la los las le les l du des d uur uren hrs hours uhr lt lmt utc h u
  dag dagen day days tag tage tagen dia dias jour jours araw week weken weeks woche wochen semana semanas semaine semaines linggo nacht nachten nights
  haven havens port hafen puerto daungan van in te uit naar bij ligt ligplaats schip ship schiff buque barco navire barko reis voyage reise viaje biyahe
  gedurende for during wahrend durante pendant wir ich sind haben nous je avons sommes etions etais kami ako nasa ang ng sa noong mula hanggang hemos hicimos
  daarna toen then dann luego puis tapos weer again vanaf partir ab desde bij near bei date datum fecha tijd time zeit hora heure eta etd`);

/** Everyday names for ports that are in the list under another name: in the languages of the app, and without additions. */
export const PORT_ALIASES: Record<string, string> = {
  "R'dam": "Rotterdam", "A'dam": "Amsterdam", Londen: "London", Londres: "London", Kopenhagen: "Kobenhavn", Copenhague: "Kobenhavn", Lissabon: "Lisboa", Lisbonne: "Lisboa", Kaapstad: "Cape Town",
  Kapstadt: "Cape Town", Gent: "Ghent", Gante: "Ghent", Gand: "Ghent", Anvers: "Antwerpen", Amberes: "Antwerpen", Hamburgo: "Hamburg", Hambourg: "Hamburg",
  Yokohama: "Yokohama Ko", Singapore: "Keppel - (East Singapore)", Singapur: "Keppel - (East Singapore)", Singapour: "Keppel - (East Singapore)",
  "New York": "New York City", "Nueva York": "New York City", Hull: "Kingston Upon Hull", "Sint-Petersburg": "Sankt-Peterburg", "Sankt Petersburg": "Sankt-Peterburg",
  Genua: "Genova", Genoa: "Genova", Venetie: "Porto Di Lido-Venezia", Venedig: "Porto Di Lido-Venezia", Duinkerken: "Dunkerque Port Est", Dunkerque: "Dunkerque Port Est",
  Dunkirk: "Dunkerque Port Est", Tallinn: "Tallinn's Old City Harbor", Bilbao: "Puerto De Bilbao", Leixoes: "Porto De Leixoes", Velsen: "Velsen-Noord",
};

const MONTHS: Record<string, number> = {};
for (const [month, names] of MONTH_NAMES) for (const name of names) MONTHS[fold(name)] = month;
"enero pebrero marso abril mayo hunyo hulyo agosto setyembre oktubre nobyembre disyembre".split(" ").forEach((name, i) => (MONTHS[name] = i + 1));

// ---- Tokens ----

interface DayMonth {
  day: number;
  month: number;
  year: number | null;
}

type Token = { at: number; end: number } & (
  | { type: "date"; date: DayMonth }
  | { type: "time"; time: string }
  | { type: "days"; days: number }
  | { type: "miles"; miles: number }
  | { type: "port"; ref: PortRef; shared: boolean; unlisted?: boolean; before: "from" | "to" | "in" | null }
  | { type: "vessel"; id: number | null }
  | { type: "arrive" | "depart" | "stay" | "open" | "comma" }
);
type Of<T extends Token["type"]> = Extract<Token, { type: T }>;

const MONTH = `(${Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|")})(?![a-z])\\.?`;
const ORDINAL = "(?:ste|de|e|st|nd|rd|th|er|\\.)?";
const RANGE = "(?: ?[-–—] ?| (?:t/m|t\\.m\\.|tm|tot en met|tot|to|until|till|through|bis|hasta el|hasta|al|a|au|hanggang) (?:de |el |le |the )?)";
const YEAR = "(?:,? (?:de |del )?((?:19|20)\\d\\d)(?![\\d:]))?";
const day = (d: string, month: number, y?: string): DayMonth => ({ day: +d, month, year: y ? (y.length === 2 ? 2000 + +y : +y) : null });

/** Tried in this order at each place where a word or number starts; all day first, as elsewhere in the app. */
const DATE_PATTERNS: [RegExp, (m: RegExpExecArray) => DayMonth[]][] = [
  [new RegExp(`(\\d{4})-(\\d{1,2})-(\\d{1,2})(?!\\d)`, "y"), (m) => [day(m[3], +m[2], m[1])]],
  // 5-15 february 2026, 5 t/m 15 feb
  [new RegExp(`(\\d{1,2})${ORDINAL}${RANGE}(\\d{1,2})${ORDINAL} (?:de |of )?${MONTH}${YEAR}`, "y"), (m) => [day(m[1], MONTHS[m[3]], m[4]), day(m[2], MONTHS[m[3]], m[4])]],
  // between 5 and 15 february
  [new RegExp(`(?:tussen|between|zwischen dem|zwischen|entre el|entre le|entre) (\\d{1,2})${ORDINAL} (?:en|and|und|y|et)(?: dem| el| le)? (\\d{1,2})${ORDINAL} (?:de |of )?${MONTH}${YEAR}`, "y"), (m) => [day(m[1], MONTHS[m[3]], m[4]), day(m[2], MONTHS[m[3]], m[4])]],
  // february 5-15, 2026
  [new RegExp(`${MONTH} (\\d{1,2})${ORDINAL}${RANGE}(\\d{1,2})${ORDINAL}(?![\\d:.]|/)${YEAR}`, "y"), (m) => [day(m[2], MONTHS[m[1]], m[4]), day(m[3], MONTHS[m[1]], m[4])]],
  // 5 feb 2026, 5th of february, 5-feb-2026
  [new RegExp(`(\\d{1,2})${ORDINAL}[ -]?(?:de |of |ng )?${MONTH}(?:-((?:19|20)\\d\\d)|${YEAR})`, "y"), (m) => [day(m[1], MONTHS[m[2]], m[3] ?? m[4])]],
  // february 5, 2026
  [new RegExp(`${MONTH} (\\d{1,2})(?:st|nd|rd|th)?(?![\\d:.]|/)${YEAR}`, "y"), (m) => [day(m[2], MONTHS[m[1]], m[3])]],
  // 05-02-2026, 5/2/26, 5.2.2026
  [/(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d{2})(?![\d]|[-/.]\d)/y, (m) => [day(m[1], +m[3], m[4])]],
  // 5-15/2, 5 t/m 15-2-2026
  [/(\d{1,2})-(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?(?!\d)/y, (m) => [day(m[1], +m[3], m[4]), day(m[2], +m[3], m[4])]],
  [/(\d{1,2}) (?:t\/m|tot en met|tot|to|until|bis|hasta|au|hanggang) (\d{1,2})[-/](\d{1,2})(?:[-/](\d{4}))?(?!\d)/y, (m) => [day(m[1], +m[3], m[4]), day(m[2], +m[3], m[4])]],
  // 5-2, 5/2, 5.2.
  [/(\d{1,2})(?:-(\d{1,2})(?!\d|[-/:]\d)|\/(\d{1,2})(?!\d|\/\d)|\.(\d{1,2})\.(?!\d))/y, (m) => [day(m[1], +(m[2] ?? m[3] ?? m[4]))]],
];
const TIME_PATTERNS: [RegExp, (m: RegExpExecArray) => string | null][] = [
  [/(\d{1,2})(?::(\d{2}))? ?([ap])\.?m\b\.?/y, (m) => parseTime(`${(+m[1] % 12) + (m[3] === "p" ? 12 : 0)}:${m[2] ?? "00"}`)],
  [/(\d{1,2}):(\d{2})(?!\d)(?: ?(?:uur|uhr|hrs|h|lt|lmt|utc)\b)?/y, (m) => parseTime(`${m[1]}:${m[2]}`)],
  [/(\d{1,2})[.hu](\d{2}) ?(?:uur|uhr|hrs|h|u|lt|lmt|utc)\b/y, (m) => parseTime(`${m[1]}:${m[2]}`)],
  [/(\d{1,2})[hu](\d{2})(?!\w)/y, (m) => parseTime(`${m[1]}:${m[2]}`)],
  [/(\d{2})(\d{2}) ?(?:uur|uhr|hrs|h|lt|lmt|utc)\b/y, (m) => parseTime(`${m[1]}:${m[2]}`)],
  [/(?:om|um|at|a las|a) (\d{1,2})[.:](\d{2})(?!\d)/y, (m) => parseTime(`${m[1]}:${m[2]}`)],
  [/(\d{1,2}) ?(?:uur|uhr)\b/y, (m) => parseTime(`${m[1]}:00`)],
];
const AMOUNT = `(\\d{1,3}|${Object.keys(NUMBERS).join("|")})`;
const DAYS = new RegExp(`${AMOUNT} (?:(dagen|dag|days?|tagen?|tag|dias?|jours?|araw|nachten?|nights?|nachte|noches?|nuits?)|(?:weken|weeks?|wochen?|semanas?|semaines?|linggo))\\b`, "y");
const MILES = /(?:(\d{1,3})\.(\d{3})|(\d{1,5})(?:[.,](\d))?) ?(?:nmi?|zeemijl(?:en)?|mijl(?:en)?|nautical miles?|miles?|seemeilen|sm|millas(?: nauticas)?|milles(?: nautiques)?)\b/y;
const VESSEL_PREFIX = /(?:m\/?[vts]|m\.[vts]\.|ss|mts|mvs) /y;

/** Folded letter by letter, so that places in the text stay the same. */
const flatten = (text: string) => text.split("").map((c) => fold(c)[0] ?? c.toLowerCase()).join("");

interface Word {
  text: string;
  at: number;
  end: number;
  capital: boolean;
}
const wordsOf = (text: string, flat: string): Word[] =>
  [...flat.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => ({ text: m[0], at: m.index, end: m.index + m[0].length, capital: /\p{Lu}/u.test(text[m.index]) }));

const nameKey = (name: string) => fold(name).split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(" ");

/** What the list adds to a name: "Buckie Harbor", "Puerto De Bilbao". */
const ADDITION = /^(?:puerto|porto|port) (?:de|di|do|da|of) | (?:harbou?r|havn|hamn|ko|gang)$/;

/**
 * Ports by each of their names; the larger ones first, with some preference for a port's own name.
 * `named` is for text that is known to be a port: it also takes the name without additions.
 */
function portIndex(ports: Port[]): { find: (key: string) => Port[]; named: (name: string) => Port[]; longest: number } {
  const byName = new Map<string, { port: Port; own: boolean }[]>();
  let longest = 1;
  const add = (name: string, port: Port, own: boolean) => {
    const key = nameKey(name);
    if (!key) return;
    longest = Math.max(longest, key.split(" ").length);
    const known = byName.get(key) ?? [];
    if (!known.some((k) => k.port === port)) byName.set(key, [...known, { port, own }]);
  };
  for (const port of ports) {
    add(port.name, port, true);
    for (const name of port.otherNames) add(name, port, false);
  }
  for (const [alias, name] of Object.entries(PORT_ALIASES)) {
    const port = ports.filter((p) => p.name === name).sort((a, b) => b.size - a.size)[0];
    if (port) add(alias, port, false);
  }
  // "Dover" is "Dover Harbor" as well: without it, only the one in Australia would be found.
  for (const port of ports) {
    const short = nameKey(port.name).replace(ADDITION, "");
    if (inEurope(port) && byName.has(short)) add(short, port, false);
  }
  // The app is used by seafarers in Europe, so of two ports with one name the European one comes first.
  const weight = (k: { port: Port; own: boolean }) => k.port.size + (k.own ? 1.5 : 0) + (inEurope(k.port) ? 5 : 0);
  const find = (key: string) => [...(byName.get(key) ?? [])].sort((a, b) => weight(b) - weight(a)).map((k) => k.port);
  const byShortName = new Map<string, Port[]>();
  for (const port of ports) {
    const key = nameKey(port.name);
    const short = key.replace(ADDITION, "");
    if (short !== key) byShortName.set(short, [...(byShortName.get(short) ?? []), port].sort((a, b) => b.size - a.size));
  }
  const named = (name: string) => {
    const found = find(nameKey(name));
    return found.length > 0 ? found : (byShortName.get(nameKey(name).replace(ADDITION, "")) ?? []);
  };
  return { find, named, longest };
}

/** A name that is known to be a port: from the list if it is in there, or else as it is written. */
function portNamed(name: string, index: ReturnType<typeof portIndex>): { ref: PortRef; shared: boolean } {
  const ports = index.named(name);
  return { ref: ports.length > 0 ? { id: ports[0].id, name: ports[0].name } : { id: null, name }, shared: ports.length > 1 };
}

function tokenize(text: string, index: ReturnType<typeof portIndex>, codes: Map<string, Port[]>, vessels: Vessel[]): Token[] {
  const flat = flatten(text);
  const list = wordsOf(text, flat);
  const tokens: Token[] = [];
  const free = (at: number, end: number) => !tokens.some((t) => at < t.end && t.at < end);
  const add = (t: Token) => tokens.push(t);
  const sticky = (re: RegExp, at: number) => ((re.lastIndex = at), re.exec(flat));

  // Vessels first: "MV Rotterdam" is no port.
  const ownNames = vessels.map((v) => ({ id: v.id, key: nameKey(v.name).replace(/^(m ?[vts]|ss|mts|mvs) /, "").split(" ") }));
  list.forEach((w, i) => {
    if (!free(w.at, w.end)) return;
    const prefix = sticky(VESSEL_PREFIX, w.at);
    const first = prefix ? list.findIndex((x) => x.at >= w.at + prefix[0].length) : i;
    if (first < 0) return;
    const own = ownNames.filter((v) => v.key[0] && v.key.every((k, n) => list[first + n]?.text === k)).sort((a, b) => b.key.length - a.key.length)[0];
    // Without "MV" in front, a vessel named after a port or a plain word is not recognised.
    if (own && (prefix || (list[first].capital && index.find(own.key.join(" ")).length === 0))) return add({ type: "vessel", id: own.id, at: w.at, end: list[first + own.key.length - 1].end });
    if (!prefix || !list[first].capital) return;
    let last = first;
    while (last < first + 2 && list[last + 1]?.capital && /^[ -]$/.test(text.slice(list[last].end, list[last + 1].at))) last++;
    add({ type: "vessel", id: null, at: w.at, end: list[last].end });
  });

  for (const w of list) {
    if (!free(w.at, w.at + 1)) continue;
    const miles = sticky(MILES, w.at);
    if (miles) {
      add({ type: "miles", miles: miles[1] ? +(miles[1] + miles[2]) : +`${miles[3]}.${miles[4] ?? 0}`, at: w.at, end: w.at + miles[0].length });
      continue;
    }
    const days = sticky(DAYS, w.at);
    if (days) {
      const n = NUMBERS[days[1]] ?? +days[1];
      add({ type: "days", days: days[2] ? n : n * 7, at: w.at, end: w.at + days[0].length });
      continue;
    }
    let found = false;
    for (const [re, read] of TIME_PATTERNS) {
      const m = sticky(re, w.at);
      const time = m && read(m);
      if (!time) continue;
      add({ type: "time", time, at: w.at, end: w.at + m[0].length });
      found = true;
      break;
    }
    if (found) continue;
    for (const [re, read] of DATE_PATTERNS) {
      const m = sticky(re, w.at);
      const dates = m && read(m);
      if (!dates?.every((d) => isValidIsoDate(iso(d.year ?? 2024, d)))) continue;
      dates.forEach((date, i) => add({ type: "date", date, at: w.at + i, end: i === dates.length - 1 ? w.at + m![0].length : w.at + i + 1 }));
      break;
    }
  }

  const before = (i: number) => (list[i - 1] && /^[\s:.'’(]*$/.test(text.slice(list[i - 1].end, list[i].at)) ? list[i - 1].text : null);
  const place = (i: number): "from" | "to" | null => {
    const word = before(i);
    if (word && FROM.has(word)) return "from";
    return (word && TO.has(word)) || /(?:→|->|=>|>)\s*$/.test(text.slice(0, list[i].at)) ? "to" : null;
  };
  const introduced = (i: number) => {
    const word = before(i);
    return place(i) !== null || (word !== null && (AT.has(word) || ARRIVE.has(word) || DEPART.has(word)));
  };
  const known = (name: string) => portNamed(name, index);
  /** One pass over the words; `accept` says which names to believe. */
  const findPorts = (accept: (first: Word, key: string, i: number, port: Port) => boolean) => {
    for (let i = 0; i < list.length; i++) {
      for (let n = Math.min(index.longest, list.length - i); n > 0; n--) {
        const [first, last] = [list[i], list[i + n - 1]];
        if (!free(first.at, last.end) || list.slice(i + 1, i + n).some((w, k) => !/^[ .'’-]{1,2}$/.test(text.slice(list[i + k].end, w.at)))) continue;
        const original = text.slice(first.at, last.end);
        const key = nameKey(original);
        const code = /^[A-Z]{2} ?[A-Z2-9]{3}$/.test(original) ? codes.get(original.replace(" ", "")) : undefined;
        const ports = code ?? index.find(key);
        if (ports.length === 0 || (!code && (key.length < 3 || !accept(first, key, i, ports[0])))) continue;
        const { id, name } = ports[0];
        if (NEAR.has(before(i) ?? "")) break;
        add({ type: "port", ref: { id, name }, shared: ports.length > 1, before: place(i) ?? (AT.has(before(i) ?? "") ? "in" : null), at: first.at, end: last.end });
        break;
      }
    }
  };
  const has = (type: Token["type"]) => tokens.some((t) => t.type === type);
  const signal = (key: string) => MONTHS[key] || NO_PORT_NAME.has(key) || ARRIVE.has(key) || DEPART.has(key) || STAY.has(key);
  findPorts((first, key, i) => first.capital && !signal(key) && (!ORDINARY.has(key) || introduced(i)));
  if (!has("port")) findPorts((first, key, i, port) => !signal(key) && (first.capital || (key.length >= 4 && port.size >= 2 && !ORDINARY.has(key) && (key.length >= 6 || introduced(i) || i === 0))));
  // A name that is not in the list, after "in", "to", "arrived" and the like.
  list.forEach((w, i) => {
    if (!w.capital || !free(w.at, w.end) || !introduced(i) || signal(w.text) || NOW.has(w.text) || AND.has(w.text) || FILLER.has(w.text)) return;
    if (w.text.length < 3) return;
    let last = i;
    while (last < i + 2 && list[last + 1]?.capital && free(list[last + 1].at, list[last + 1].end) && !signal(list[last + 1].text) && /^[ -]$/.test(text.slice(list[last].end, list[last + 1].at))) last++;
    add({ type: "port", ...known(text.slice(w.at, list[last].end)), before: place(i) ?? (AT.has(before(i) ?? "") ? "in" : null), at: w.at, end: list[last].end });
  });
  // "Rotterdam - Erith" with two dates: the other name is most likely a port as well, but the user has to say so.
  const [only, ...more] = of(tokens, "port");
  if (only && more.length === 0 && of(tokens, "date").length === 2) {
    const isName = (w: Word | undefined) => w !== undefined && w.capital && w.text.length > 2 && free(w.at, w.end) && !signal(w.text) && !FILLER.has(w.text) && !NOW.has(w.text);
    const joined = (a: Word, b: Word) => /^[ '’-]$/.test(text.slice(a.end, b.at));
    const DASH = /^(?: [-–—] | ?(?:→|->|=>|>) ?)$/;
    let [first, last] = [list.findIndex((w) => w.at >= only.end), -1];
    if (first >= 0 && isName(list[first]) && DASH.test(text.slice(only.end, list[first].at))) {
      for (last = first; last < first + 2 && isName(list[last + 1]) && joined(list[last], list[last + 1]); ) last++;
    } else {
      last = list.filter((w) => w.end <= only.at).length - 1;
      if (last >= 0 && isName(list[last]) && DASH.test(text.slice(list[last].end, only.at))) {
        for (first = last; first > last - 2 && isName(list[first - 1]) && joined(list[first - 1], list[first]); ) first--;
      } else last = -1;
    }
    if (last >= 0) {
      const port = known(text.slice(list[first].at, list[last].end));
      add({ type: "port", ...port, unlisted: port.ref.id === null, before: null, at: list[first].at, end: list[last].end });
    }
  }

  list.forEach((w, i) => {
    if (!free(w.at, w.end)) return;
    const next = list[i + 1];
    const compound = next && flat.slice(w.at, next.end) === "pag-alis";
    if (compound || DEPART.has(w.text)) add({ type: "depart", at: w.at, end: compound ? next.end : w.end });
    else if (ARRIVE.has(w.text)) add({ type: "arrive", at: w.at, end: w.end });
    else if (STAY.has(w.text)) add({ type: "stay", at: w.at, end: w.end });
    else if (SINCE.has(w.text) || (NOW.has(w.text) && i > 0)) add({ type: "open", at: w.at, end: w.end });
    else if (AND.has(w.text) && before(i) !== null) add({ type: "comma", at: w.at, end: w.end });
  });
  for (const m of flat.matchAll(/[,:|\t](?=\s|$)|\t/g)) if (free(m.index, m.index + 1)) add({ type: "comma", at: m.index, end: m.index + 1 });
  return tokens.sort((a, b) => a.at - b.at);
}

// ---- Sentences to facts ----

interface When {
  date: string | null;
  time: string | null;
}
const NEVER: When = { date: null, time: null };

interface Fact {
  /** seen: at a port on one day, and nothing more. */
  type: "arrive" | "depart" | "stay" | "passage" | "seen";
  port: Of<"port"> | null;
  /** The other end of a passage, when named. */
  other: Of<"port"> | null;
  start: When;
  end: When;
  open: boolean;
  /** The text itself says that it is a stay. */
  sure: boolean;
  miles: number | null;
  vesselId: number | null;
  sentence: Sentence;
}

interface Sentence {
  text: string;
  tokens: Token[];
  dates: Map<Token, string>;
  guessed: boolean;
  row: Row | null;
}

/** A row of a table: what is where follows from the columns, so no sentence has to be read. */
interface Row {
  type: "passage" | "stay";
  from: Of<"port"> | null;
  to: Of<"port"> | null;
  start: Cell;
  end: Cell;
  miles: number | null;
  vesselId: number | null;
  /** The other cells. */
  note: string;
}
interface Cell {
  date: Of<"date"> | null;
  time: string | null;
}

const iso = (year: number, { day: d, month }: Pick<DayMonth, "day" | "month">) => `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

const of = <T extends Token["type"]>(tokens: Token[], type: T) => tokens.filter((t): t is Of<T> => t.type === type);

/** Each date with the time that goes with it: the one after it, or else the one right before. */
function whens(tokens: Token[], s: Sentence, today: string | null): When[] {
  const list: (When & { token?: Token })[] = [];
  let early: string | null = null;
  for (const t of tokens) {
    if (t.type === "date") {
      list.push({ date: s.dates.get(t) ?? null, time: early });
      early = null;
    } else if (t.type === "time") {
      const last = list[list.length - 1];
      if (last && !last.time) last.time = t.time;
      else early = t.time;
    }
  }
  return list.length > 0 || !today ? list : [{ date: today, time: early }];
}

/** Null when the row does not tell of a voyage or a stay in a way that is certain; then it is read as a sentence. */
function rowOf({ cells, columns, calls }: TableRow, index: ReturnType<typeof portIndex>, codes: Map<string, Port[]>, vessels: Vessel[]): { row: Row; tokens: Token[] } | null {
  const row: Row = { type: "passage", from: null, to: null, start: { date: null, time: null }, end: { date: null, time: null }, miles: null, vesselId: null, note: "" };
  const notes: string[] = [];
  const portOf = (cell: string): Of<"port"> => {
    const code = /^[A-Z]{2} ?[A-Z2-9]{3}$/.test(cell) ? codes.get(cell.replace(" ", "")) : undefined;
    // "Dundee (GB)", "Dundee, Scotland"
    const names = [cell, cell.replace(/\s*[,(/].*$/, "")].filter(Boolean);
    const name = names.find((n) => index.named(n).length > 0) ?? names[names.length - 1];
    const found = code ? { ref: { id: code[0].id, name: code[0].name }, shared: code.length > 1 } : portNamed(name, index);
    return { type: "port", ...found, before: null, at: 0, end: 0 };
  };
  const ownVessel = (cell: string) => {
    const key = (name: string) => nameKey(name).replace(/^(m ?[vts]|ss|mts|mvs) /, "");
    return vessels.find((v) => key(v.name) === key(cell))?.id ?? null;
  };
  const read = (cell: string) => {
    const tokens = tokenize(cell, index, codes, vessels);
    return { tokens, dates: of(tokens, "date"), times: of(tokens, "time") };
  };
  /** Nothing but a date and a time in it. */
  const isWhen = (cell: string) => {
    const { tokens, dates, times } = read(cell);
    const rest = [...tokens].filter((t) => t.type === "date" || t.type === "time").reduceRight((text, t) => text.slice(0, t.at) + text.slice(t.end), cell);
    return dates.length + times.length > 0 && !/\p{L}{4}/u.test(rest);
  };

  if (columns) {
    let port: Of<"port"> | null = null;
    let missed = false;
    cells.forEach((cell, i) => {
      const { side, kind } = columns[i] ?? { side: null, kind: null };
      if (!cell) return;
      if (kind === "miles") {
        // "305,5", "1.250 nm"
        const miles = Number(cell.replace(/[^\d.,]/g, "").replace(/[.,](?=\d{3}(?!\d))/g, "").replace(",", "."));
        if (miles > 0) row.miles = miles;
      } else if (kind === "vessel") row.vesselId = ownVessel(cell);
      else if (kind === "port" && side === null) port = portOf(cell);
      else if (side === null) {
        missed ||= isWhen(cell) && read(cell).dates.length > 0;
        notes.push(cell);
      }
      else {
        const { dates, times } = read(cell);
        const time = times[0]?.time ?? (kind === "time" ? parseTime(cell.replace(/^(\d{1,2})[.:hu]?(\d{2})(?::\d{2})?$/, "$1:$2")) : null);
        if (kind !== "port" && (dates.length > 0 || time)) {
          row[side].date ??= dates[0] ?? null;
          row[side].time ??= time;
          // Both in one cell: "6-3-2026 / 8-3-2026".
          if (side === "start" && dates.length === 2) row.end = { date: dates[1], time: times[1]?.time ?? null };
        } else if (kind === "date" || kind === "time") notes.push(cell);
        else if (side === "start") row.from ??= portOf(cell);
        else row.to ??= portOf(cell);
      }
    });
    // A date under a header that was not understood, while one is lacking: go by the order instead.
    if (missed && !(row.start.date && row.end.date)) return rowOf({ cells, columns: null, calls }, index, codes, vessels);
    if (port && (row.from || row.to)) return null;
    if (port) {
      row.type = "stay";
      row.from = port;
      if (calls) [row.start, row.end] = [row.end, row.start];
    }
  } else {
    // Without a header only when it cannot be anything else: two names, and a start with perhaps an end.
    const names: { cell: string; port: Of<"port"> }[] = [];
    const whenTokens: Token[] = [];
    for (const cell of cells.filter(Boolean)) {
      const { tokens } = read(cell);
      const plain = tokens.every((t) => t.type === "port" || t.type === "comma");
      if (isWhen(cell)) whenTokens.push(...tokens.filter((t) => t.type === "date" || t.type === "time"));
      else if (tokens.some((t) => t.type === "arrive" || t.type === "depart" || t.type === "stay" || t.type === "open" || t.type === "days" || t.type === "date")) return null;
      else if (of(tokens, "miles").length > 0) row.miles = of(tokens, "miles")[0].miles;
      else if (of(tokens, "vessel").length > 0) row.vesselId = of(tokens, "vessel")[0].id;
      else if (ownVessel(cell) !== null && index.named(cell).length === 0) row.vesselId = ownVessel(cell);
      else if (plain && /^\p{Lu}[^\d]*$/u.test(cell) && cell.split(/\s+/).length <= 4) names.push({ cell, port: portOf(cell) });
      else notes.push(cell);
    }
    const listed = names.filter((n) => n.port.ref.id !== null);
    const ends = listed.length === 2 ? listed : names;
    if (ends.length !== 2 || listed.length === 0) return null;
    names.filter((n) => !ends.includes(n)).forEach((n) => notes.push(n.cell));
    [row.from, row.to] = ends.map(({ port }) => ({ ...port, unlisted: port.ref.id === null }));
    for (const t of whenTokens) {
      if (t.type === "date") {
        if (row.end.date) return null;
        if (!row.start.date) row.start.date = t;
        else row.end.date = t;
      } else if (t.type === "time") {
        const at = row.end.date ? row.end : row.start;
        // A time in front of its date, or one too many: it cannot be told which goes where.
        if (!at.date || at.time) return null;
        at.time = t.time;
      }
    }
    if (!row.start.date) return null;
  }

  // A time without its date says nothing.
  for (const at of [row.start, row.end]) if (!at.date) at.time = null;
  if (row.type === "passage" && row.from && row.to && samePort(row.from.ref, row.to.ref)) row.type = "stay";
  if (!row.from && !row.to) return null;
  if (!row.start.date && !row.end.date && !(row.type === "passage" && row.from && row.to)) return null;
  row.note = notes.filter((n) => /\p{L}/u.test(n)).join(", ");
  return { row, tokens: [row.from, row.to, row.start.date, row.end.date].filter((t) => t !== null) };
}

/** Splits at each arrival or departure; a date in front of the word goes with it when the sentence starts that way. */
function splitEvents(tokens: Token[]): Token[][] {
  const isEvent = (t: Token) => t.type === "arrive" || t.type === "depart";
  const events = tokens.flatMap((t, i) => (isEvent(t) ? [i] : []));
  const parts: Token[][] = [];
  let start = 0;
  events.slice(1).forEach((at, n) => {
    const previous = events[n];
    const between = tokens.slice(previous + 1, at);
    const commas = between.flatMap((t, i) => (t.type === "comma" ? [previous + 1 + i] : []));
    let cut = at;
    // "Rotterdam vertrokken 6 mrt, Hamburg aangekomen 8 mrt": from the comma on, it is about the next one,
    // unless what comes before the comma is empty ("vertrek: Rotterdam 6 mrt, aankomst: ...").
    const comma = [...commas].reverse().find((c) => tokens.slice(start, c).some((t) => t.type === "date" || t.type === "port"));
    if (comma !== undefined && tokens.slice(comma, at).some((t) => t.type === "date" || t.type === "port")) cut = comma;
    else if (comma === undefined && tokens.slice(start, previous).some((t) => t.type === "date")) {
      const lead = between.findIndex((t) => t.type === "date" || t.type === "time");
      if (lead >= 0) cut = previous + 1 + lead;
    }
    parts.push(tokens.slice(start, cut));
    start = cut;
  });
  parts.push(tokens.slice(start));
  return parts;
}

/** Of two ports in one breath: where from, and where to. */
function route(ports: Of<"port">[]): [Of<"port">, Of<"port">] | null {
  const different = ports.filter((p, i) => ports.findIndex((q) => samePort(p.ref, q.ref)) === i);
  if (different.length !== 2) return null;
  const [a, b] = different;
  return b.before === "from" || (a.before === "to" && b.before !== "to") ? [b, a] : [a, b];
}

function factsOf(s: Sentence, today: string | null): Fact[] {
  if (s.row) {
    const { type, from, to, start, end, miles, vesselId } = s.row;
    const when = ({ date, time }: Cell): When => ({ date: (date && s.dates.get(date)) ?? null, time });
    return [{ type, port: from, other: type === "stay" ? null : to, start: when(start), end: when(end), open: false, sure: true, miles, vesselId, sentence: s }];
  }
  const common = (tokens: Token[]) => ({
    miles: of(tokens, "miles")[0]?.miles ?? null,
    vesselId: of(tokens, "vessel").find((v) => v.id !== null)?.id ?? null,
    open: of(tokens, "open").length > 0,
    sure: of(tokens, "stay").length > 0,
    sentence: s,
  });
  const read = (tokens: Token[]): Fact | null => {
    const ports = of(tokens, "port");
    const event = tokens.find((t) => t.type === "arrive" || t.type === "depart")?.type as "arrive" | "depart" | undefined;
    const [first = NEVER, second = NEVER] = whens(tokens, s, event ? today : null);
    const base = { ...common(tokens), port: ports[0] ?? null, other: null, start: first, end: second };
    // "In dry dock in Rotterdam, with a crew from Hamburg": the port it lay in is the one that counts.
    const lay = ports.filter((p) => p.before === "in");
    if (base.sure && !event && lay.length === 1 && ports.length > 1 && !ports.some((p) => p.before === "to")) return read(tokens.filter((t) => t.type !== "port" || t === lay[0]));
    // More days than a start and an end: it cannot be told which are which.
    if (of(tokens, "date").length > 2) return null;
    const ends = route(ports);
    if (ends && (second.date || !event)) return first.date ? { ...base, type: "passage", port: ends[0], other: ends[1] } : null;
    if (ends) return event === "depart" ? { ...base, type: event, port: ends[0], other: ends[1] } : { ...base, type: "arrive", port: ends[1], other: ends[0] };
    if (new Set(ports.map((p) => p.ref.name)).size > 1) return null;
    // "Left for Riga", "arrived from Riga": the port is the other end.
    if (event !== "arrive" && ports[0]?.before === "to" && second.date) return { ...base, type: "passage", port: null, other: ports[0] };
    if ((event === "depart" && ports[0]?.before === "to") || (event === "arrive" && ports[0]?.before === "from")) return first.date ? { ...base, type: event, port: null, other: ports[0] } : null;
    if (event && !(event === "arrive" && second.date)) return first.date ? { ...base, type: event } : null;

    if (ports[0]?.before === "to") return null;
    const days = of(tokens, "days")[0]?.days;
    // "Dry dock from 5 to 15 February": the user can fill in the port.
    if (ports.length === 0 && !(base.sure && first.date && (second.date || days))) return null;
    if (second.date) return { ...base, type: "stay" };
    if (first.date && days) {
      // "10 days until 15 February" counts back.
      const token = of(tokens, "date")[0];
      const until = token && /\b(?:tot|t\/m|until|till|bis|hasta|jusqu\W?au|hanggang)(?: en met)?(?: de| el| le)?\s*$/.test(flatten(s.text.slice(0, token.at)));
      const other = { date: addDays(first.date, until ? -days : days), time: null };
      return { ...base, type: "stay", ...(until ? { start: other, end: first } : { end: other }) };
    }
    if (first.date) return { ...base, type: base.open ? "stay" : "seen" };
    return base.sure || days ? { ...base, type: "stay" } : null;
  };

  if (s.tokens.some((t) => t.type === "arrive" || t.type === "depart")) {
    const parts = splitEvents(s.tokens);
    const facts = parts.map(read);
    if (facts.every((f) => f !== null)) return facts;
    // "Rotterdam: arrived, left" without dates, and the like.
    return facts.filter((f) => f !== null);
  }
  // Several places in a row, each with its own dates.
  const groups: Token[][] = [[]];
  for (const t of s.tokens) t.type === "comma" ? groups.push([]) : groups[groups.length - 1].push(t);
  const whole = groups.filter((g) => of(g, "port").length > 0 && of(g, "date").length > 0);
  if (whole.length > 1 && whole.length === groups.filter((g) => of(g, "port").length > 0 || of(g, "date").length > 0).length) return whole.map(read).filter((f) => f !== null);
  const fact = read(s.tokens);
  return fact ? [fact] : [];
}

// ---- Facts to voyages ----

/** Fills in missing years: from a date nearby, or else the last time that day occurred. */
function datesOf(sentences: Pick<Sentence, "text" | "tokens" | "row">[], today: string): Sentence[] {
  let last: string | null = null;
  return sentences.map(({ text, tokens, row }) => {
    const dates = new Map<Token, string>();
    const list = of(tokens, "date");
    let guessed = false;
    const firstYear = list.findIndex((t) => t.date.year !== null);
    list.forEach((t, i) => {
      const { year } = t.date;
      let found: string;
      if (year !== null) found = iso(year, t.date);
      else if (firstYear > i) {
        // "5 feb - 15 feb 2026"
        const known = iso(list[firstYear].date.year!, list[firstYear].date);
        found = iso(list[firstYear].date.year!, t.date);
        if (found > known) found = iso(list[firstYear].date.year! - 1, t.date);
      } else if (last) {
        const lastYear = Number(last.slice(0, 4));
        found = iso(lastYear, t.date);
        // Notes run on in time: January after December is the next year.
        if (isValidIsoDate(found) && daysBetween(found, last) > 180) found = iso(lastYear + 1, t.date);
        guessed ||= firstYear < 0;
      } else {
        const thisYear = Number(today.slice(0, 4));
        found = iso(thisYear, t.date);
        if (found > today) found = iso(thisYear - 1, t.date);
        guessed = true;
      }
      if (!isValidIsoDate(found)) return;
      dates.set(t, found);
      last = found;
    });
    return { text, tokens, row, dates, guessed };
  });
}

/** Whether a sentence tells more than what was read from it. */
function tellsMore({ text, tokens }: Sentence): boolean {
  const flat = flatten(text);
  return wordsOf(text, flat).some(
    (w) => w.text.length > 2 && !/^\d+$/.test(w.text) && !FILLER.has(w.text) && !tokens.some((t) => t.type !== "stay" && w.at < t.end && t.at < w.end) && !["lag", "lagen", "gelegen", "ligt", "verblijf", "stay", "stayed", "aufenthalt", "estancia", "estuvimos", "sejour"].includes(w.text),
  );
}

const ABBREVIATION = /(?:(?:^|[\s(])\d{1,2}|\b(?:st|ca|nr|no|mv|mt|ms|m\.v|jan|feb|mrt|mar|apr|jun|jul|aug|sept?|okt|oct|nov|dec|dez|dic|ene|abr|ago|janv|fevr|avr|juil))$/;

function sentencesOf(text: string): string[] {
  return text.split(";").flatMap((line) => {
    const parts: string[] = [];
    let start = 0;
    for (const m of line.matchAll(/[.!?]\s+(?=\p{Lu})/gu)) {
      if (m[0][0] === "." && ABBREVIATION.test(flatten(line.slice(start, m.index)))) continue;
      parts.push(line.slice(start, m.index));
      start = m.index + m[0].length;
    }
    return [...parts, line.slice(start)].map((p) => p.replace(/^\s*[-*•–]\s+/, "").trim().replace(/[.,]$/, "")).filter(Boolean);
  });
}

export function readVoyageText(text: string, ports: Port[], vessels: Vessel[], today: string): VoyageText {
  const index = portIndex(ports);
  const codes = new Map<string, Port[]>();
  for (const p of ports) if (p.locode) codes.set(p.locode, [...(codes.get(p.locode) ?? []), p].sort((a, b) => b.size - a.size));
  const lines = linesOf(text).flatMap((line) => {
    const found = line.row && rowOf(line.row, index, codes, vessels);
    return found ? [{ text: line.text, ...found }] : sentencesOf(line.text).map(read);
  });
  const sentences = datesOf(joinNames(lines), today);
  function read(sentence: string): Pick<Sentence, "text" | "tokens" | "row"> {
    return { text: sentence, tokens: tokenize(sentence, index, codes, vessels), row: null };
  }
  /** A port alone on a line belongs to the period on the next one. */
  function joinNames(list: ReturnType<typeof read>[]) {
    const isName = (s: ReturnType<typeof read> | undefined) => s !== undefined && !s.row && of(s.tokens, "port").length === 1 && s.tokens.every((t) => t.type === "port" || t.type === "stay" || t.type === "comma");
    const isPeriod = (s: ReturnType<typeof read> | undefined) =>
      s !== undefined && !s.row && of(s.tokens, "date").length + of(s.tokens, "days").length === 2 && !s.tokens.some((t) => t.type === "port" || t.type === "arrive" || t.type === "depart");
    return list.flatMap((s, i) => {
      if (isName(s) && !isName(list[i - 1]) && isPeriod(list[i + 1])) return [read(`${s.text}, ${list[i + 1].text}`)];
      return isPeriod(s) && isName(list[i - 1]) && !isName(list[i - 2]) ? [] : [s];
    });
  }

  const proposals: VoyageProposal[] = [];
  const used = new Set<Sentence>();
  const propose = (kind: VoyageProposal["kind"], from: Of<"port"> | null, to: Of<"port"> | null, start: When, end: When, facts: Fact[], open = false) => {
    let [departure, arrival] = [start, end];
    if (kind === "stay" && start.date && end.date && end.date < start.date) [departure, arrival] = [end, start];
    const own = [...new Set(facts.map((f) => f.sentence))];
    own.forEach((s) => used.add(s));
    const doubts: VoyageProposal["doubts"] = [];
    if (own.some((s) => s.guessed)) doubts.push("year");
    if (from?.shared || to?.shared) doubts.push("port");
    if (from?.unlisted || to?.unlisted) doubts.push("unlisted");
    proposals.push({
      kind, from: from?.ref ?? NO_PORT, to: to?.ref ?? NO_PORT,
      departure: departure.date, departureTime: departure.time, arrival: arrival.date, arrivalTime: arrival.time, open: open && !arrival.date,
      distance: kind === "passage" ? (facts.find((f) => f.miles !== null)?.miles ?? null) : null,
      notes: own.map((s) => (s.row ? s.row.note : tellsMore(s) ? s.text : "")).filter(Boolean).join("\n"),
      vesselId: facts.find((f) => f.vesselId !== null)?.vesselId ?? null,
      source: own.map((s) => s.text).join("\n"),
      doubts,
    });
  };

  /** Where the vessel lies; `told` when the voyages or a stay already account for it. */
  let place = null as { port: Of<"port"> | null; since: When; last: When; facts: Fact[]; told: boolean; sure: boolean } | null;
  let sea = null as { from: Of<"port"> | null; to: Of<"port"> | null; start: When; facts: Fact[] } | null;
  const same = (a: Of<"port"> | null, b: Of<"port"> | null) => a !== null && b !== null && samePort(a.ref, b.ref);
  /** The end of the time in a port that no voyage accounts for: up to `end`, or as far as the text goes. */
  const closePlace = (end: When | null, fact?: Fact) => {
    if (place && !place.told) {
      const until = end ?? (place.last.date !== place.since.date ? place.last : NEVER);
      if (until.date || place.sure) propose("stay", place.port, null, place.since, until, fact ? [...place.facts, fact] : place.facts);
    }
    place = null;
  };
  const closeSea = () => {
    // Leaving at the end of a stay is told by that stay, as long as nothing says where to.
    if (sea && (sea.to || !sea.facts.every((f) => used.has(f.sentence)))) propose("passage", sea.from, sea.to, sea.start, NEVER, sea.facts);
    sea = null;
  };

  let day: string | null = null;
  let heading: Sentence | null = null;
  for (const s of sentences) {
    const facts = factsOf(s, day);
    const dates = [...s.dates.values()];
    if (dates.length > 0) {
      day = dates[dates.length - 1];
      // A line with only a date is the heading of what follows.
      heading = facts.length === 0 && of(s.tokens, "port").length === 0 ? s : null;
    } else if (facts.length > 0 && heading) {
      used.add(heading);
      if (heading.guessed) s.guessed = true;
    }
    for (const f of facts) {
      const at = place;
      if (f.type === "depart") {
        closeSea();
        const from: Of<"port"> | null = f.port ?? place?.port ?? null;
        if (place && same(place.port, from)) closePlace(f.start, f);
        else closePlace(null);
        sea = { from, to: f.other, start: f.start, facts: [f] };
      } else if (f.type === "arrive") {
        const port: Of<"port"> | null = f.port ?? sea?.to ?? null;
        if (sea) {
          propose("passage", sea.from, port, sea.start, f.start, [...sea.facts, f]);
          sea = null;
        } else if (place && (port === null || same(place.port, port))) {
          used.add(s); // moored after arriving
          continue;
        } else closePlace(null);
        place = { port, since: f.start, last: f.start, facts: [f], told: used.has(s), sure: true };
      } else if (f.type === "passage") {
        closeSea();
        if (place && same(place.port, f.port)) closePlace(f.start, f);
        else closePlace(null);
        propose("passage", f.port, f.other, f.start, f.end, [f]);
        place = { port: f.other, since: f.end, last: f.end, facts: [f], told: true, sure: true };
      } else if (f.type === "stay") {
        if (sea && f.start.date && (!sea.to || same(sea.to, f.port))) {
          propose("passage", sea.from, f.port, sea.start, f.start, [...sea.facts, f]);
          sea = null;
        }
        // Without a port it is about the place the text was at.
        const port: Of<"port"> | null = f.port ?? (sea ? null : (at?.port ?? null));
        closeSea();
        if (place && !same(place.port, port)) closePlace(null);
        propose("stay", port, null, f.start, f.end, [f], f.open);
        place = { port, since: f.end, last: f.end, facts: [f], told: true, sure: true };
      } else if (at !== null && same(at.port, f.port)) {
        // The same port on another day of the log.
        if (at.told) used.add(s);
        else {
          at.sure ||= f.sure;
          at.last = f.start;
          at.facts.push(f);
        }
      } else {
        closeSea();
        closePlace(null);
        place = { port: f.port, since: f.start, last: f.start, facts: [f], told: false, sure: f.sure };
      }
    }
  }
  closeSea();
  closePlace(null);

  const unused = sentences.filter((s) => !used.has(s) && s.tokens.some((t) => t.type === "date" || t.type === "port")).map((s) => s.text);
  proposals.sort((a, b) => (a.departure ?? "9999").localeCompare(b.departure ?? "9999"));
  return { proposals, unused };
}
