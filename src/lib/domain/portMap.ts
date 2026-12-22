/** The drawn map of a port: which tiles it is made of, and where they are on the globe. */

import { distance, fromMercator, mercator, project, tilesAround, turned, turnTo, type LatLon, type Size, type View } from "./globe";

const EARTH_KM = 6371;
const RAD = Math.PI / 180;

/** The circle around a port that its map covers, as an angle on the globe: 15 km. */
export const MAP_REACH = 15 / EARTH_KM;
/** The port itself, as the button shows it from close by: 4 km around the middle. */
const CLOSE_REACH = 4 / EARTH_KM;
/** From this radius of the globe, the satellite image is too coarse and the drawn map takes over. */
export const DRAWN_FROM = 6800;

const MIN_ZOOM = 5;
const MAX_ZOOM = 14;
/** A tile is drawn at 1 to 2 times this many pixels. */
const TILE_PIXELS = 512;
/** Close to the port with every building, further out a little coarser: keeps the download small. */
const FINE_REACH: Record<number, number> = { 13: 10 / EARTH_KM, 14: 6 / EARTH_KM };
/** Far away the lit circle has a size in pixels (see reachOf in Globe.tsx): this part of a tile. */
const LIT_PART = 45 / TILE_PIXELS;

export interface Tile {
  z: number;
  x: number;
  y: number;
}

export const tileKey = ({ z, x, y }: Tile) => `${z}-${x}-${y}`;

/** The name a map is stored under: the position, as two ports can share a number. */
export const mapId = ({ lat, lon }: LatLon) => `${Math.round(lat * 1e4)}_${Math.round(lon * 1e4)}`;

/** Whether the tile has a point within `reach` of the place. */
function touches({ z, x, y }: Tile, place: LatLon, reach: number): boolean {
  const n = 2 ** z;
  const at = mercator(place);
  // Across the date line the tile may lie one world further.
  const shift = Math.round(at.x - (x + 0.5) / n);
  const within = (value: number, from: number) => Math.min((from + 1) / n, Math.max(from / n, value));
  return distance(place, fromMercator(within(at.x - shift, x), within(at.y, y))) <= reach;
}

/** All tiles to download for a port, coarse first. */
export function mapTiles(place: LatLon): Tile[] {
  const tiles: Tile[] = [];
  for (let z = MIN_ZOOM; z <= MAX_ZOOM; z++) {
    const lit = (LIT_PART * 2 * Math.PI * Math.cos(place.lat * RAD)) / 2 ** z;
    const reach = FINE_REACH[z] ?? Math.max(MAP_REACH, lit);
    for (const { x, y } of tilesAround(place, reach, z)) if (touches({ z, x, y }, place, reach)) tiles.push({ z, x, y });
  }
  return tiles;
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

export function flatten(view: View, port: LatLon): Flat {
  // Exact in the middle of the window, or around the port while that is still far from there.
  const place = distance(view, port) < MAP_REACH ? view : port;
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

/** The tiles to draw for a port, coarse first. Where the wanted tile is missing, a coarser one that covers it. */
export function tilesInView(flat: Flat, port: LatLon, reach: number, size: Size, has: (key: string) => boolean): Tile[] {
  const n = 2 ** flat.zoom;
  const found = new Map<string, Tile>();
  for (const { x, y } of tilesAround(port, reach, flat.zoom)) {
    const corners = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([i, j]) => flatPoint(flat, (x + i) / n, (y + j) / n));
    const [xs, ys] = [corners.map((c) => c.x), corners.map((c) => c.y)];
    if (Math.min(...xs) > size.width / 2 || Math.max(...xs) < -size.width / 2 || Math.min(...ys) > size.height / 2 || Math.max(...ys) < -size.height / 2) continue;
    for (let tile: Tile = { z: flat.zoom, x, y }; tile.z >= MIN_ZOOM; tile = { z: tile.z - 1, x: tile.x >> 1, y: tile.y >> 1 }) {
      if (!has(tileKey(tile))) continue;
      found.set(tileKey(tile), tile);
      break;
    }
  }
  return [...found.values()].sort((a, b) => a.z - b.z);
}

