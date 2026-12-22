/**
 * Finds the water that belongs to a port, by following the quays and industry along it, and the way
 * from there to the open sea. Works on the coarse map tiles, which are asked for while searching.
 */

import { distance, fromMercator, mercator, type LatLon } from "./globe";
import { tileKey, type Tile } from "./portMap";
import { readTile, TILE_UNITS, type Feature } from "./vectorTile";

const EARTH_KM = 6371;

/** Fine enough for a river of 100 metres wide. */
const ZOOM = 12;
/** Coarse tiles, to see whether there is land far around. */
const SEA_ZOOM = 8;
/** Samples per tile, and cells of 4 by 4 samples. */
const SAMPLES = 256;
const CELLS = SAMPLES / 4;
const WORLD = CELLS * 2 ** ZOOM;

/** Water this close to the position of the port always belongs to it. */
const NEAR_KM = 2.5;
/** How far to look for water at all. */
const SEARCH_KM = 8;
/** Quays with more than this between them belong to different ports. */
const GAP_KM = 2.5;
/** From the position of the port along the water: Rotterdam to the Maasvlakte is 33 km. */
const HARBOUR_KM = 42;
/** Further than this from the port, only quays towards the sea or on broad water count: not those up every river. */
const HOME_KM = 10;
const BROAD_KM = 0.35;
/** On both sides of the fairway, so an estuary is complete. */
const FAIRWAY_KM = 4;
/** Without land within this distance, it is open sea. */
const SEA_KM = [3, 6, 9, 12];
/** The same for the coast that a port looks out on. */
const COAST_KM = [2, 5];
/** In so many directions, so an island cannot slip through. */
const SEA_SIDES = 32;
/** Stops a search that leads nowhere, such as on a lake. */
const MAX_SEARCHED = 450;

/** Samples with water per cell; so many make it wide enough for a ship. */
const WIDE = 6;

/** Gives the contents of tiles, downloading them when needed. */
export type TileSource = (tiles: Tile[]) => Promise<Map<string, Uint8Array>>;

/** Marks the samples inside the polygons. */
export function rasterize(features: Feature[], size: number, out = new Uint8Array(size * size)): Uint8Array {
  const scale = size / TILE_UNITS;
  for (const { parts } of features) {
    const rows = new Map<number, number[]>();
    for (const p of parts) {
      for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
        const [x1, y1, x2, y2] = [p[j] * scale, p[j + 1] * scale, p[i] * scale, p[i + 1] * scale];
        const [top, bottom] = [Math.min(y1, y2), Math.max(y1, y2)];
        for (let row = Math.max(0, Math.ceil(top - 0.5)); row < size && row + 0.5 < bottom; row++) {
          const x = x1 + ((row + 0.5 - y1) * (x2 - x1)) / (y2 - y1);
          const crossings = rows.get(row);
          if (crossings) crossings.push(x);
          else rows.set(row, [x]);
        }
      }
    }
    for (const [row, crossings] of rows) {
      crossings.sort((a, b) => a - b);
      for (let i = 0; i + 1 < crossings.length; i += 2) {
        const [from, to] = [Math.max(0, Math.ceil(crossings[i] - 0.5)), Math.min(size, Math.ceil(crossings[i + 1] - 0.5))];
        if (to > from) out.fill(1, row * size + from, row * size + to);
      }
    }
  }
  return out;
}

export const isWater = ({ type, properties }: Feature) => type === "polygon" && properties.class !== "swimming_pool" && properties.class !== "pond";
const isPortLand = ({ type, properties }: Feature) => type === "polygon" && ["industrial", "pier"].includes(String(properties.class));

interface Cells {
  /** Samples with water, 0 to 16. */
  water: Uint8Array;
  /** Next to industry, a pier or a dock. */
  quay: Uint8Array;
}

function toCells(bytes: Uint8Array): Cells {
  const layers = readTile(bytes, new Set(["water", "landuse", "transportation"]));
  const pick = (layer: string, keep: (f: Feature) => boolean) => (layers.get(layer) ?? []).filter(keep);
  const wet = rasterize(pick("water", isWater), SAMPLES);
  const water = new Uint8Array(CELLS * CELLS);
  for (let i = 0; i < wet.length; i++) if (wet[i]) water[(i >> 10) * CELLS + ((i & 255) >> 2)]++;
  const land = rasterize([...pick("landuse", isPortLand), ...pick("transportation", isPortLand), ...pick("water", (f) => f.properties.class === "dock")], CELLS);
  const quay = new Uint8Array(CELLS * CELLS);
  for (let y = 0; y < CELLS; y++) {
    for (let x = 0; x < CELLS; x++) {
      if (!land[y * CELLS + x]) continue;
      for (let v = Math.max(0, y - 2); v <= Math.min(CELLS - 1, y + 2); v++) for (let u = Math.max(0, x - 2); u <= Math.min(CELLS - 1, x + 2); u++) quay[v * CELLS + u] = 1;
    }
  }
  return { water, quay };
}

/** Cells to visit, the cheapest first; costs are small whole numbers. */
class Queue {
  private buckets: number[][] = [];
  private at = 0;
  add(cell: number, cost: number): void {
    (this.buckets[cost] ??= []).push(cell);
  }
  next(): { cell: number; cost: number } | null {
    for (; this.at < this.buckets.length; this.at++) {
      const cell = this.buckets[this.at]?.pop();
      if (cell !== undefined) return { cell, cost: this.at };
    }
    return null;
  }
}

/** Steps to the 8 cells around; the lengths are 2 and 3, close to 1 and the root of 2. */
const STEPS = [[1, 0, 2], [-1, 0, 2], [0, 1, 2], [0, -1, 2], [1, 1, 3], [1, -1, 3], [-1, 1, 3], [-1, -1, 3]] as const;

export interface HarbourWater {
  /** Points spread over the water of the port. */
  harbour: LatLon[];
  /** The same for the way to the open sea; null when that was not found. */
  fairway: LatLon[] | null;
}

export async function findHarbourWater(port: LatLon, source: TileSource, withFairway: boolean): Promise<HarbourWater> {
  const loaded = new Map<number, Cells>();
  const seaTiles = new Map<string, Uint8Array>();
  const n = 2 ** ZOOM;
  const wrap = (x: number) => ((x % WORLD) + WORLD) % WORLD;
  const idOf = (x: number, y: number) => y * WORLD + wrap(x);
  const placeOf = (id: number) => fromMercator(((id % WORLD) + 0.5) / WORLD, (Math.floor(id / WORLD) + 0.5) / WORLD);
  const start = mercator(port);
  const [startX, startY] = [Math.floor(start.x * WORLD), Math.floor(start.y * WORLD)];
  const cellKm = (2 * Math.PI * EARTH_KM * Math.cos((port.lat * Math.PI) / 180)) / WORLD;
  const steps = (km: number) => Math.round((2 * km) / cellKm);

  const load = async (keys: number[]) => {
    const missing = [...new Set(keys)].filter((key) => !loaded.has(key)).map((key): Tile => ({ z: ZOOM, x: key % n, y: Math.floor(key / n) }));
    if (missing.length === 0) return;
    const contents = await source(missing);
    for (const tile of missing) loaded.set(tile.y * n + tile.x, toCells(contents.get(tileKey(tile)) ?? new Uint8Array()));
  };
  const tileOf = (id: number) => Math.floor(Math.floor(id / WORLD) / CELLS) * n + Math.floor((id % WORLD) / CELLS);
  const inTile = (id: number) => (Math.floor(id / WORLD) % CELLS) * CELLS + ((id % WORLD) % CELLS);
  const waterAt = (id: number) => loaded.get(tileOf(id))!.water[inTile(id)];
  const quayAt = (id: number) => loaded.get(tileOf(id))!.quay[inTile(id)] === 1;

  /** Whether the cell is in a square of water that is `BROAD_KM` wide. */
  const side = Math.ceil(BROAD_KM / cellKm);
  const isBroad = (cell: number): boolean => {
    const [x, y] = [cell % WORLD, Math.floor(cell / WORLD)];
    for (let top = y - side + 1; top <= y; top++) {
      for (let left = x - side + 1; left <= x; left++) {
        let full = true;
        for (let i = 0; i < side * side && full; i++) {
          const other = idOf(left + (i % side), top + Math.floor(i / side));
          full = !loaded.has(tileOf(other)) || waterAt(other) >= 14;
        }
        if (full) return true;
      }
    }
    return false;
  };

  /** Follows the water from the given cells. `visit` says how to go on from a cell: a factor on the cost, or null to stop there. */
  const spread = async (from: Iterable<readonly [cell: number, cost: number]>, visit: (cell: number, cost: number, before: number | undefined) => Promise<number | null> | number | null, least: number) => {
    const queue = new Queue();
    const best = new Map<number, number>();
    const before = new Map<number, number>();
    const done = new Set<number>();
    for (const [cell, cost] of from) {
      best.set(cell, cost);
      queue.add(cell, cost);
    }
    for (let item = queue.next(); item; item = queue.next()) {
      const { cell, cost } = item;
      if (done.has(cell)) continue;
      done.add(cell);
      const answer = visit(cell, cost, before.get(cell));
      const factor = answer instanceof Promise ? await answer : answer;
      if (factor === null) continue;
      const [x, y] = [cell % WORLD, Math.floor(cell / WORLD)];
      for (const [dx, dy, length] of STEPS) {
        if (y + dy < 0 || y + dy >= WORLD) continue;
        const next = idOf(x + dx, y + dy);
        if (done.has(next)) continue;
        if (!loaded.has(tileOf(next))) {
          if (loaded.size >= MAX_SEARCHED) continue;
          await load([tileOf(next)]);
        }
        if (waterAt(next) < least) continue;
        const total = cost + length * factor;
        if (total >= (best.get(next) ?? Infinity)) continue;
        best.set(next, total);
        before.set(next, cell);
        queue.add(next, total);
      }
    }
    return { done, before };
  };

  // The water near the port: all of it nearby, or else the nearest.
  const around = Math.ceil(SEARCH_KM / cellKm);
  const nearTiles: number[] = [];
  for (let y = Math.floor((startY - around) / CELLS); y <= Math.floor((startY + around) / CELLS); y++) {
    for (let x = Math.floor((startX - around) / CELLS); x <= Math.floor((startX + around) / CELLS); x++) if (y >= 0 && y < n) nearTiles.push(y * n + (((x % n) + n) % n));
  }
  await load(nearTiles);
  const found: { cell: number; km: number }[] = [];
  for (let dy = -around; dy <= around; dy++) {
    for (let dx = -around; dx <= around; dx++) {
      const km = Math.hypot(dx, dy) * cellKm;
      if (km > SEARCH_KM || startY + dy < 0 || startY + dy >= WORLD) continue;
      const cell = idOf(startX + dx, startY + dy);
      if (waterAt(cell) >= WIDE) found.push({ cell, km });
    }
  }
  if (found.length === 0) return { harbour: [port], fairway: null };
  found.sort((a, b) => a.km - b.km);
  const near = found.filter((f) => f.km <= Math.max(NEAR_KM, found[0].km + 0.5));
  // Not the lakes and canals next to it: only stretches of water of some size.
  const nearby = new Set(near.map((f) => f.cell));
  const stretches: number[][] = [];
  for (const { cell } of near) {
    if (!nearby.delete(cell)) continue;
    const stretch = [cell];
    for (let i = 0; i < stretch.length; i++) {
      for (const [dx, dy] of STEPS) {
        const next = idOf((stretch[i] % WORLD) + dx, Math.floor(stretch[i] / WORLD) + dy);
        if (nearby.delete(next)) stretch.push(next);
      }
    }
    stretches.push(stretch);
  }
  const largest = Math.max(...stretches.map((s) => s.length));
  const seeds = stretches.filter((s) => s.length >= largest / 5).flat();

  /** Whether there is only water at these distances around the place. */
  const isOpen = async (place: LatLon, distances: readonly number[]): Promise<boolean> => {
    for (const km of distances) {
      for (let i = 0; i < SEA_SIDES; i++) {
        const angle = (i / SEA_SIDES) * 2 * Math.PI;
        const lat = place.lat + ((km * Math.cos(angle)) / EARTH_KM) * (180 / Math.PI);
        const { x, y } = mercator({ lat, lon: place.lon + ((km * Math.sin(angle)) / EARTH_KM / Math.cos((lat * Math.PI) / 180)) * (180 / Math.PI) });
        const count = 2 ** SEA_ZOOM;
        const [sx, sy] = [(((x % 1) + 1) % 1) * count, y * count];
        const tile: Tile = { z: SEA_ZOOM, x: Math.floor(sx), y: Math.floor(sy) };
        const key = tileKey(tile);
        let wet = seaTiles.get(key);
        if (!wet) {
          const bytes = (await source([tile])).get(key) ?? new Uint8Array();
          wet = rasterize((readTile(bytes, new Set(["water"])).get("water") ?? []).filter(isWater), SAMPLES);
          seaTiles.set(key, wet);
        }
        if (!wet[Math.floor((sy % 1) * SAMPLES) * SAMPLES + Math.floor((sx % 1) * SAMPLES)]) return false;
      }
    }
    return true;
  };

  // The nearest open water, to tell which way the sea is.
  let coast = Infinity;
  let sea: LatLon | null = null;
  const degrees = 180 / Math.PI / EARTH_KM;
  for (let dy = -HARBOUR_KM; dy <= HARBOUR_KM; dy += 3) {
    for (let dx = -HARBOUR_KM; dx <= HARBOUR_KM; dx += 3) {
      const km = Math.hypot(dx, dy);
      const place = { lat: port.lat + dy * degrees, lon: port.lon + (dx * degrees) / Math.cos((port.lat * Math.PI) / 180) };
      if (km < coast && km <= HARBOUR_KM && (await isOpen(place, COAST_KM))) [coast, sea] = [km, place];
    }
  }
  const isSeaward = (cell: number) => sea !== null && distance(placeOf(cell), sea) * EARTH_KM < coast;

  // Along the water, from quay to quay.
  const sinceQuay = new Map<number, number>();
  const [gap, home, far] = [steps(GAP_KM), steps(HOME_KM), steps(HARBOUR_KM)];
  const quays: number[] = [];
  const costs = new Map<number, number>();
  await spread(seeds.map((cell) => [cell, 0] as const), (cell, cost, before) => {
    costs.set(cell, cost);
    const isQuay = quayAt(cell) && (cost <= home || isSeaward(cell) || isBroad(cell));
    if (isQuay) quays.push(cell);
    const since = isQuay || before === undefined ? 0 : sinceQuay.get(before)! + cost - costs.get(before)!;
    sinceQuay.set(cell, since);
    return since > gap || cost > far ? null : 1;
  }, WIDE);
  const harbour = thin([...seeds, ...quays].map(placeOf), 1);
  if (!withFairway) return { harbour, fairway: null };

  // The way out prefers wide water, but may squeeze through a lock.
  let end: number | null = null;
  const out = await spread(seeds.map((cell) => [cell, 0] as const), (cell) => {
    if (end !== null) return null;
    const water = waterAt(cell);
    const factor = water >= 14 ? 1 : water >= 8 ? 2 : water >= 4 ? 15 : 60;
    if (water < 16 || (cell % WORLD) % 8 !== 0 || Math.floor(cell / WORLD) % 8 !== 0) return factor;
    return isOpen(placeOf(cell), SEA_KM).then((open) => {
      if (open) end = cell;
      return open ? null : factor;
    });
  }, 1);
  if (end === null) return { harbour, fairway: null };
  const way: number[] = [];
  for (let cell: number | undefined = end; cell !== undefined; cell = out.before.get(cell)) way.push(cell);
  const beside = steps(FAIRWAY_KM);
  const wide = await spread(way.map((cell) => [cell, 0] as const), (_, cost) => (cost > beside ? null : 1), WIDE);
  return { harbour, fairway: thin([...way, ...wide.done].map(placeOf), 1.5) };
}

/** Leaves out points, so that every point has one within `km` that stayed. */
export function thin(places: LatLon[], km: number): LatLon[] {
  const reach = km / EARTH_KM;
  const kept: LatLon[] = [];
  const grid = new Map<string, LatLon[]>();
  const step = (reach * 180) / Math.PI;
  for (const place of places) {
    const wide = step / Math.max(0.05, Math.cos((place.lat * Math.PI) / 180));
    const row = Math.floor(place.lat / step);
    // Rows of the same width everywhere: the columns only have to be right within a row and its neighbours.
    const column = Math.floor(place.lon / (wide * 1.05));
    let near = false;
    for (let r = row - 1; r <= row + 1 && !near; r++) for (let c = column - 2; c <= column + 2 && !near; c++) near = (grid.get(`${r} ${c}`) ?? []).some((other) => distance(place, other) <= reach);
    if (near) continue;
    kept.push(place);
    const key = `${row} ${column}`;
    const cell = grid.get(key);
    if (cell) cell.push(place);
    else grid.set(key, [place]);
  }
  return kept;
}
