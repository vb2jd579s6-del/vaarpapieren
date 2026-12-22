/**
 * The photo of a port, over its drawn map: an aerial photo in the Netherlands, elsewhere a satellite
 * image. Decides which tiles it is made of: the sharpest ones only along the quays.
 */

import { distance, MAP_REACH, tilesAround, type LatLon } from "./globe";
import { readArea, tileKey, touches, writeArea, type MapArea, type Tile } from "./portMap";
import { isWater, rasterize } from "./harbourWater";
import { readTile, TILE_UNITS } from "./vectorTile";

const EARTH_KM = 6371;

export type PhotoSource = "pdok" | "eox";

/** PDOK's photos stop at the border; the satellite image is for everywhere else. */
export const photoSource = (country: string): PhotoSource => (country === "NL" ? "pdok" : "eox");

/** What the photo of a port covers, as stored with it. */
export interface PhotoArea extends MapArea {
  source: PhotoSource;
}

export const writePhotoArea = (area: PhotoArea): string => JSON.stringify({ ...(JSON.parse(writeArea(area)) as object), source: area.source });

/** Null when it is not what `writePhotoArea` made. */
export function readPhotoArea(text: string): PhotoArea | null {
  const area = readArea(text);
  if (!area) return null;
  const { source } = JSON.parse(text) as { source?: unknown };
  return source === "pdok" || source === "eox" ? { ...area, source } : null;
}

interface Kind {
  /** Coarser than this, the drawn map says more. */
  minZoom: number;
  maxZoom: number;
  /** On both sides of the water, as an angle on the globe. */
  reach: number;
  /** For the way to the open sea. */
  fairwayZoom: number;
  /** In metres per pixel of the screen: from `clear` on the photo gives way to the drawn map, at `blurred` it is gone. */
  coarse: { clear: number; blurred: number } | null;
}

/** The satellite image is no sharper than zoom 14: 10 metres per pixel. The aerial photo is, but larger than fits. */
export const PHOTO_KINDS: Record<PhotoSource, Kind> = {
  pdok: { minZoom: 11, maxZoom: 18, reach: 1 / EARTH_KM, fairwayZoom: 16, coarse: null },
  eox: { minZoom: 10, maxZoom: 14, reach: MAP_REACH, fairwayZoom: 14, coarse: { clear: 5, blurred: 3 } },
};

/** How much of the photo to show, from 1 to 0: close by, the satellite image is a blur over a sharp map. */
export function photoStrength(source: PhotoSource, metresPerPixel: number): number {
  const { coarse } = PHOTO_KINDS[source];
  return coarse ? Math.min(1, Math.max(0, (metresPerPixel - coarse.blurred) / (coarse.clear - coarse.blurred))) : 1;
}

/** A photo tile is drawn at 1 to 2 times this many pixels. */
export const PHOTO_PIXELS = 256;

/** Agreed with the user: the most a photo takes. A little room is left, as sizes are estimates. */
const MAX_BYTES = 57_000_000;

/** The largest zoom levels go to the tiles nearest to the port: one level up counts as so much further away. */
const FARTHER = 2.5;
/** From this level on, only along the water's edge; the coarser ones cover everything. */
const SHORE_ZOOM = 17;
const FINE_REACH = 0.7 / EARTH_KM;

/** Cells to tell water from land with, about 25 metres wide: as wide as a tile of this zoom level. */
const CELL_ZOOM = 20;

/** Tells which tiles lie at the water's edge, or next to it, from the tiles of the drawn map. */
export function shoreline(contents: (key: string) => Uint8Array | undefined): (tile: Tile) => boolean {
  const rasters = new Map<string, { wet: Uint8Array; size: number } | null>();
  /** The finest map tile here; null where there is none. */
  const rasterAt = (x: number, y: number) => {
    const home = `${x >> 6} ${y >> 6}`;
    const known = rasters.get(home);
    if (known !== undefined) return known;
    let raster: { wet: Uint8Array; size: number } | null = null;
    for (let z = 14; z >= 12 && !raster; z--) {
      const up = CELL_ZOOM - z;
      const key = tileKey({ z, x: x >> up, y: y >> up });
      raster = rasters.get(key) ?? null;
      const bytes = raster ? undefined : contents(key);
      if (!bytes) continue;
      raster = { wet: wetCells(bytes, 1 << up), size: 1 << up };
      rasters.set(key, raster);
    }
    rasters.set(home, raster);
    return raster;
  };
  return ({ z, x, y }) => {
    const cells = 1 << (CELL_ZOOM - z);
    let [wet, dry] = [false, false];
    for (let cy = (y - 1) * cells; cy < (y + 2) * cells; cy++) {
      for (let cx = (x - 1) * cells; cx < (x + 2) * cells; cx++) {
        const raster = rasterAt(cx, cy);
        if (!raster) continue;
        if (raster.wet[(cy % raster.size) * raster.size + (cx % raster.size)]) wet = true;
        else dry = true;
        if (wet && dry) return true;
      }
    }
    return false;
  };
}

function wetCells(bytes: Uint8Array, size: number): Uint8Array {
  const layers = readTile(bytes, new Set(["water", "transportation"]));
  const wet = rasterize((layers.get("water") ?? []).filter(isWater), size);
  // A narrow pier is only a line over the water, but ships lie along it.
  for (const { parts, properties } of layers.get("transportation") ?? []) {
    if (properties.class !== "pier") continue;
    for (const p of parts) {
      for (let i = 2; i < p.length; i += 2) {
        const steps = Math.max(1, Math.ceil((Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]) / TILE_UNITS) * size));
        for (let s = 0; s <= steps; s++) {
          const [x, y] = [0, 1].map((k) => Math.floor(((p[i - 2 + k] + ((p[i + k] - p[i - 2 + k]) * s) / steps) / TILE_UNITS) * size));
          if (x >= 0 && y >= 0 && x < size && y < size) wet[y * size + x] = 0;
        }
      }
    }
  }
  return wet;
}

/** All tiles the photo could have, the ones it needs most first (see fitTiles). */
export function photoTiles(port: LatLon, { harbour, fairway, source }: PhotoArea, isShore: (tile: Tile) => boolean): Tile[] {
  const { minZoom, maxZoom, reach, fairwayZoom } = PHOTO_KINDS[source];
  const tiles = new Map<string, { tile: Tile; order: number }>();
  const add = (place: LatLon, z: number, within: number) => {
    const order = distance(port, place) * FARTHER ** (z - minZoom);
    for (const { x, y } of tilesAround(place, within, z)) {
      const tile = { z, x, y };
      const known = tiles.get(tileKey(tile));
      if (known) known.order = Math.min(known.order, order);
      else if (touches(tile, place, within) && (z < SHORE_ZOOM || isShore(tile))) tiles.set(tileKey(tile), { tile, order });
    }
  };
  for (let z = minZoom; z <= maxZoom; z++) {
    for (const place of [port, ...harbour]) add(place, z, z < SHORE_ZOOM ? reach : FINE_REACH);
    if (fairway && z <= fairwayZoom) for (const place of fairway) add(place, z, reach);
  }
  return [...tiles.values()].sort((a, b) => a.order - b.order || a.tile.z - b.tile.z).map(({ tile }) => tile);
}

/** The levels to measure: together they are nearly all of the photo. */
const SAMPLES = 24;

/** Tiles spread over the finest levels, to estimate the size with. */
export function samplePhoto(tiles: Tile[]): Tile[] {
  const levels = [...new Set(tiles.map((t) => t.z))].sort((a, b) => b - a).slice(0, 3);
  return levels.flatMap((z) => {
    const level = tiles.filter((t) => t.z === z);
    const count = Math.min(SAMPLES, level.length);
    return Array.from({ length: count }, (_, i) => level[Math.floor(((i + 0.5) * level.length) / count)]);
  });
}

/** As many of the tiles as fit, and about how large they are together; `known` are the sizes measured so far. */
export function fitTiles(tiles: Tile[], known: ReadonlyMap<string, number>, most = MAX_BYTES): { tiles: Tile[]; bytes: number } {
  const sizes = [...known.values()];
  const average = (list: number[], otherwise: number) => (list.length > 0 ? list.reduce((a, b) => a + b, 0) / list.length : otherwise);
  const overall = average(sizes, 20_000);
  const perLevel = new Map<number, number>();
  for (const z of new Set(tiles.map((t) => t.z))) perLevel.set(z, average([...known].filter(([key]) => key.startsWith(`${z}-`)).map(([, size]) => size), overall));
  let [count, bytes] = [0, 0];
  for (const tile of tiles) {
    const next = bytes + perLevel.get(tile.z)!;
    if (next > most) break;
    bytes = next;
    count++;
  }
  return { tiles: tiles.slice(0, count), bytes };
}
