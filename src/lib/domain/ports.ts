/** Ports of the world with their position, from the World Port Index and Wikidata (see scripts/build-ports.py). */
export interface Port {
  /**
   * World Port Index number, or minus the Wikidata number for a port that is not in that index.
   * Two ports can share a number: use findPort, with the name.
   */
  id: number;
  name: string;
  /** Other spellings and older names. */
  otherNames: string[];
  /** ISO 3166 code. */
  country: string;
  /** Without a space, "NLRTM"; empty when unknown. */
  locode: string;
  lat: number;
  lon: number;
  /** 4 large, 3 medium, 2 small, 1 very small, 0 unknown. */
  size: number;
}

export type PortRow = [number, string, string, string, string, number, number, number];

export const portFrom = ([id, name, others, country, locode, lat, lon, size]: PortRow): Port => ({
  id, name, otherNames: others ? others.split("; ") : [], country, locode, lat, lon, size,
});

/** Letters that are not a plain letter with an accent; written the way the World Port Index does. */
const LETTERS: Record<string, string> = { ø: "o", æ: "ae", œ: "oe", ð: "d", đ: "d", þ: "th", ł: "l", ß: "ss", ı: "i", ħ: "h" };

/** Lower case without accents, so "Göteborg" and "goteborg" match, and "Rønne" and "ronne". */
export const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[øæœðđþłßıħ]/g, (c) => LETTERS[c]).trim();

/** How well `query` fits a port: lower is better, null is no match. Both sides are folded. */
function rank(port: Port, country: string, query: string): number | null {
  const names = [port.name, ...port.otherNames].map(fold);
  if (names.includes(query) || port.locode === compact(query) || String(port.id) === query) return 0;
  if (names.some((n) => n.startsWith(query))) return 1;
  if (names.some((n) => n.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(query)))) return 2;
  if (country.startsWith(query)) return 3;
  // Several words: each must be in a name or the country, as in "portland united states".
  const words = query.split(/[\s,]+/).filter(Boolean);
  const within = (text: string) => words.length > 1 && words.every((w) => text.includes(w));
  if (within(`${names[0]} ${country}`)) return 4;
  return within(`${names.join(" ")} ${country}`) ? 5 : null;
}

/** Ports that fit what was typed: best match first, then the larger ports. */
export function searchPorts(ports: Port[], text: string, countryName: (code: string) => string, limit = 20): Port[] {
  const query = fold(text);
  if (!query) return [];
  const countries = new Map<string, string>();
  const matches: [number, Port][] = [];
  for (const port of ports) {
    if (!countries.has(port.country)) countries.set(port.country, fold(countryName(port.country)));
    const r = rank(port, countries.get(port.country)!, query);
    if (r !== null) matches.push([r, port]);
  }
  return matches
    .sort(([a, p], [b, q]) => a - b || q.size - p.size || p.name.localeCompare(q.name))
    .slice(0, limit)
    .map(([, port]) => port);
}

const compact = (text: string) => text.replace(/\s/g, "").toUpperCase();

/** The port that was stored with this number and name. */
export function findPort(ports: Port[], id: number | null, name: string): Port | undefined {
  return id === null ? undefined : ports.find((p) => p.id === id && p.name === name);
}

/** All ports with this UN/LOCODE or World Port Index number; with more than one, the user has to choose. */
export function portsWithCode(ports: Port[], text: string): Port[] {
  const code = compact(text);
  if (!code) return [];
  return ports.filter((p) => p.locode === code || (p.id > 0 && String(p.id) === code)).sort((a, b) => b.size - a.size || a.name.localeCompare(b.name));
}

const EUROPE = new Set("NL BE LU DE DK SE NO FI IS FO GB IE IM JE GG FR MC ES PT GI IT MT SI HR BA ME AL GR CY BG RO MD UA PL LT LV EE CH AT CZ SK HU RS".split(" "));
export const inEurope = (port: Port) => EUROPE.has(port.country);
