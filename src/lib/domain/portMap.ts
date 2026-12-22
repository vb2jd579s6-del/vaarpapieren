/** The drawn map of a port: what it covers, which tiles it is made of, and where they are on the globe. */

import { distance, fromMercator, MAP_REACH, mercator, project, tilesAround, turned, turnTo, type LatLon, type Size, type View } from "./globe";

const EARTH_KM = 6371;
const RAD = Math.PI / 180;

/** The port itself, as the button shows it from close by: 4 km around the middle. */
const CLOSE_REACH = 4 / EARTH_KM;
/** From this radius of the globe, the satellite image is too coarse and the drawn map takes over. */
export const DRAWN_FROM = 6800;

const MIN_ZOOM = 5;
const MAX_ZOOM = 14;
/** A tile is drawn at 1 to 2 times this many pixels. */
const TILE_PIXELS = 512;
/** At the quays with every building, further from the water a little coarser: keeps the download small. */
const FINE_REACH = 2 / EARTH_KM;
/** The most of these finest tiles, the nearest to the port first; each is about 100 KB. */
const MAX_FINE = 160;
/** Far away the lit circle has a size in pixels (see reachOf in Globe.tsx): this part of a tile. */
const LIT_PART = 45 / TILE_PIXELS;

export interface Tile {
  z: number;
  x: number;
  y: number;
}

export const tileKey = ({ z, x, y }: Tile) => `${z}-${x}-${y}`;

/** What the map of a port covers: a strip of land on both sides of this water. */
export interface MapArea {
  /** Points spread over the water of the port, about 1 km apart. */
  harbour: LatLon[];
  /** The same for the way to the open sea; null when the user did not ask for it. */
  fairway: LatLon[] | null;
}

export const areaPoints = ({ harbour, fairway }: MapArea): LatLon[] => (fairway ? [...harbour, ...fairway] : harbour);

/** As stored with the map; rounded to about 10 metres. */
export function writeArea({ harbour, fairway }: MapArea): string {
  const write = (points: LatLon[]) => points.map(({ lat, lon }) => [Number(lat.toFixed(4)), Number(lon.toFixed(4))]);
  return JSON.stringify({ harbour: write(harbour), fairway: fairway && write(fairway) });
}

/** Null when it is not what `writeArea` made. */
export function readArea(text: string): MapArea | null {
  const read = (points: unknown): LatLon[] | null => {
    if (!Array.isArray(points) || !points.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))) return null;
    return (points as [number, number][]).map(([lat, lon]) => ({ lat, lon }));
  };
  try {
    const { harbour, fairway } = JSON.parse(text) as Record<string, unknown>;
    const water = read(harbour);
    return water?.length ? { harbour: water, fairway: read(fairway) } : null;
  } catch {
    return null;
  }
}

/** The name a map is stored under: the position, as two ports can share a number. */
export const mapId = ({ lat, lon }: LatLon) => `${Math.round(lat * 1e4)}_${Math.round(lon * 1e4)}`;

/** Whether the tile has a point within `reach` of the place. */
export function touches({ z, x, y }: Tile, place: LatLon, reach: number): boolean {
  const n = 2 ** z;
  const at = mercator(place);
  // Across the date line the tile may lie one world further.
  const shift = Math.round(at.x - (x + 0.5) / n);
  const within = (value: number, from: number) => Math.min((from + 1) / n, Math.max(from / n, value));
  return distance(place, fromMercator(within(at.x - shift, x), within(at.y, y))) <= reach;
}

/** All tiles of the map of a port, coarse first. */
export function mapTiles(port: LatLon, area: MapArea): Tile[] {
  const tiles = new Map<string, Tile>();
  const add = (place: LatLon, reach: number, z: number) => {
    for (const { x, y } of tilesAround(place, reach, z)) {
      const tile = { z, x, y };
      if (!tiles.has(tileKey(tile)) && touches(tile, place, reach)) tiles.set(tileKey(tile), tile);
    }
  };
  const strip = areaPoints(area);
  for (let z = MIN_ZOOM; z < MAX_ZOOM; z++) {
    if (z < MAX_ZOOM - 1) add(port, (LIT_PART * 2 * Math.PI * Math.cos(port.lat * RAD)) / 2 ** z, z);
    for (const place of strip) add(place, MAP_REACH, z);
  }
  const all = tiles.size;
  const near = [...area.harbour].sort((a, b) => distance(a, port) - distance(b, port));
  for (const place of near) {
    if (tiles.size - all >= MAX_FINE) break;
    add(place, FINE_REACH, MAX_ZOOM);
  }
  return [...tiles.values()].slice(0, all + MAX_FINE);
}

/** Share of its size that a tile takes in the file. */
const PACKED = 0.66;
/** Usual sizes of the coarse tiles, from zoom 5 on; there are only a few of them. */
const COARSE_BYTES = [200_000, 150_000, 120_000, 80_000, 110_000, 80_000, 45_000, 40_000];
const SURVEY_ZOOM = 12;
/** So many of the finer tiles say how large the others are. */
const SAMPLES = 10;

/** Tiles spread over the finest levels, to estimate the size with. */
export function sampleTiles(tiles: Tile[]): Tile[] {
  return [MAX_ZOOM - 1, MAX_ZOOM].flatMap((z) => {
    const level = tiles.filter((t) => t.z === z);
    const count = Math.min(SAMPLES, level.length);
    return Array.from({ length: count }, (_, i) => level[Math.floor(((i + 0.5) * level.length) / count)]);
  });
}

/** About how large the file with these tiles becomes; `known` are the sizes of the tiles that are in. */
export function estimateBytes(tiles: Tile[], known: ReadonlyMap<string, number>): number {
  const survey = [...known].filter(([key]) => key.startsWith(`${SURVEY_ZOOM}-`)).map(([, size]) => size);
  const usual = survey.length > 0 ? survey.reduce((a, b) => a + b, 0) / survey.length : COARSE_BYTES[SURVEY_ZOOM - MIN_ZOOM];
  // How much there is on the map here: what the coarse tile has for this part of it.
  const share = ({ z, x, y }: Tile) => {
    const up = z - SURVEY_ZOOM;
    return (known.get(tileKey({ z: SURVEY_ZOOM, x: x >> up, y: y >> up })) ?? usual) / 4 ** up;
  };
  let bytes = 0;
  for (let z = MIN_ZOOM; z <= MAX_ZOOM; z++) {
    const level = tiles.filter((t) => t.z === z);
    const measured = level.filter((t) => known.has(tileKey(t)));
    const missing = level.filter((t) => !known.has(tileKey(t)));
    const size = measured.reduce((sum, t) => sum + known.get(tileKey(t))!, 0);
    bytes += size;
    if (z <= SURVEY_ZOOM) bytes += missing.length * (z === SURVEY_ZOOM ? usual : COARSE_BYTES[z - MIN_ZOOM] / PACKED);
    else if (measured.length > 0) bytes += (size / Math.max(1, measured.reduce((sum, t) => sum + share(t), 0))) * missing.reduce((sum, t) => sum + share(t), 0);
  }
  return bytes * PACKED;
}

/** The size of the strip around these places, in square kilometres; `wide` is how far it goes, as an angle. */
export function areaSize(places: LatLon[], wide = MAP_REACH): number {
  const reach = wide * EARTH_KM;
  const step = reach / 8;
  const perDegree = EARTH_KM * RAD;
  const cells = new Set<string>();
  for (const place of places) {
    const lon = places[0].lon + ((((place.lon - places[0].lon + 180) % 360) + 360) % 360) - 180;
    const middle = (place.lat * perDegree) / step;
    for (let row = Math.floor(middle - reach / step); row <= middle + reach / step; row++) {
      const north = (row + 0.5 - middle) * step;
      if (Math.abs(north) > reach) continue;
      const half = Math.sqrt(reach ** 2 - north ** 2) / step;
      const x = (lon * perDegree * Math.cos((((row + 0.5) * step) / perDegree) * RAD)) / step;
      for (let column = Math.ceil(x - half - 0.5); column + 0.5 <= x + half; column++) cells.add(`${row} ${column}`);
    }
  }
  return cells.size * step ** 2;
}

/** From read_port_map in src-tauri/src/port_map.rs: the contents per tile. */
export function unpackTiles(buffer: ArrayBuffer): Map<string, Uint8Array> {
  const view = new DataView(buffer);
  const count = view.getUint32(0, true);
  const tiles = new Map<string, Uint8Array>();
  let at = 4 + count * 16;
  for (let i = 0; i < count; i++) {
    const [z, x, y, size] = [0, 4, 8, 12].map((n) => view.getUint32(4 + i * 16 + n, true));
    tiles.set(tileKey({ z, x, y }), new Uint8Array(buffer, at, size));
    at += size;
  }
  return tiles;
}

/** The view that shows a port from close by. */
export const closeView = ({ lat, lon }: LatLon, { width, height }: Size): View => ({ lat, lon, radius: Math.min(width, height) / 2 / CLOSE_REACH });

/** The view that shows these places together, with the strip around them. */
export function areaView(places: LatLon[], size: Size): View {
  const [lats, lons] = [places.map((p) => p.lat), places.map((p) => places[0].lon + ((((p.lon - places[0].lon + 180) % 360) + 360) % 360) - 180)];
  const middle = { lat: (Math.min(...lats) + Math.max(...lats)) / 2, lon: (Math.min(...lons) + Math.max(...lons)) / 2 };
  const high = ((Math.max(...lats) - Math.min(...lats)) / 2) * RAD + MAP_REACH;
  const wide = ((Math.max(...lons) - Math.min(...lons)) / 2) * RAD * Math.cos(middle.lat * RAD) + MAP_REACH;
  return { ...middle, radius: 0.92 * Math.min(size.width / 2 / wide, size.height / 2 / high) };
}

/** The place on the map nearest to the middle of the window, or that middle itself when it is on the map. */
export function nearestTo(view: LatLon, places: LatLon[]): LatLon {
  let [nearest, least] = [places[0], Infinity];
  for (const place of places) {
    const away = distance(view, place);
    if (away < least) [nearest, least] = [place, away];
  }
  return least < MAP_REACH ? view : nearest;
}

/**
 * From the Mercator map (0 to 1) to pixels from the middle of the globe. So close by, the globe is
 * flat: x and y grow evenly from `middle`, which is at `at`.
 */
export interface Flat {
  middle: { x: number; y: number };
  at: { x: number; y: number };
  /** Pixels on the globe for the whole width and height of the map. */
  right: { x: number; y: number };
  down: { x: number; y: number };
  zoom: number;
}

/** Exact at `place`, see nearestTo. */
export function flatten(view: View, { lat, lon }: LatLon): Flat {
  const place = { lat, lon };
  const turn = turnTo(view);
  const [sinLat, cosLat, sinLon, cosLon] = [Math.sin(place.lat * RAD), Math.cos(place.lat * RAD), Math.sin(place.lon * RAD), Math.cos(place.lon * RAD)];
  const world = 2 * Math.PI * cosLat * view.radius;
  const east = turned(turn, [cosLon, 0, -sinLon]);
  const north = turned(turn, [-sinLat * sinLon, cosLat, -sinLat * cosLon]);
  const { x, y } = project(view, place);
  return {
    middle: mercator(place),
    at: { x, y },
    right: { x: east[0] * world, y: -east[1] * world },
    down: { x: -north[0] * world, y: north[1] * world },
    zoom: Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.floor(Math.log2(world / TILE_PIXELS)))),
  };
}

/** Pixels from the middle of the globe for a point on the Mercator map. */
export function flatPoint({ middle, at, right, down }: Flat, x: number, y: number): { x: number; y: number } {
  let dx = x - middle.x;
  dx -= Math.round(dx); // the short way around the date line
  const dy = y - middle.y;
  return { x: at.x + right.x * dx + down.x * dy, y: at.y + right.y * dx + down.y * dy };
}

/** The tiles to draw in the window, coarse first. Where the wanted tile is missing, a coarser one that covers it. */
export function tilesInView(flat: Flat, size: Size, has: (key: string) => boolean, zoom = flat.zoom, minZoom = MIN_ZOOM): Tile[] {
  const { middle, at, right, down } = flat;
  const n = 2 ** zoom;
  // The window on the Mercator map, by turning flatPoint around.
  const scale = right.x * down.y - right.y * down.x;
  const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([i, j]) => {
    const [px, py] = [(i * size.width) / 2 - at.x, (j * size.height) / 2 - at.y];
    return { x: (middle.x + (px * down.y - py * down.x) / scale) * n, y: (middle.y + (py * right.x - px * right.y) / scale) * n };
  });
  const [xs, ys] = [corners.map((c) => c.x), corners.map((c) => c.y)];
  const found = new Map<string, Tile>();
  const left = Math.floor(Math.min(...xs));
  for (let column = left; column <= Math.min(left + n - 1, Math.floor(Math.max(...xs))); column++) {
    for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= Math.min(n - 1, Math.floor(Math.max(...ys))); y++) {
      for (let tile: Tile = { z: zoom, x: ((column % n) + n) % n, y }; tile.z >= minZoom; tile = { z: tile.z - 1, x: tile.x >> 1, y: tile.y >> 1 }) {
        if (!has(tileKey(tile))) continue;
        found.set(tileKey(tile), tile);
        break;
      }
    }
  }
  return [...found.values()].sort((a, b) => a.z - b.z);
}
