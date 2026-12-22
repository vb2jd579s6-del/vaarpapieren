/** Ports of the world with their position, from the World Port Index (see scripts/build-ports.py). */
export interface Port {
  /** World Port Index number. */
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

/** Lower case without accents, so "Göteborg" and "goteborg" match. */
export const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

/** How well `query` fits a port: lower is better, null is no match. Both sides are folded. */
function rank(port: Port, country: string, query: string): number | null {
  const names = [port.name, ...port.otherNames].map(fold);
  if (names.includes(query) || port.locode.toLowerCase() === query.replace(/\s/g, "")) return 0;
  if (names.some((n) => n.startsWith(query))) return 1;
  if (names.some((n) => n.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(query)))) return 2;
  if (country.startsWith(query)) return 3;
  // Several words: each must be in a name or the country, as in "portland united states".
  const words = query.split(/[\s,]+/).filter(Boolean);
  const all = `${names.join(" ")} ${country}`;
  return words.length > 1 && words.every((w) => all.includes(w)) ? 4 : null;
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
