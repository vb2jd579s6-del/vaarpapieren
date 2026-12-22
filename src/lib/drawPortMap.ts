/** Draws the map of a port in the style of a road map. */

import type { LatLon, Size, View } from "./domain/globe";
import { flatPoint, flatten, nearestTo, tileKey, tilesInView, type Tile } from "./domain/portMap";
import { readTile, TILE_UNITS, type Feature, type Properties } from "./domain/vectorTile";
import { tileContents } from "./portMaps";

const EARTH_METRES = 6_371_000;

export const MAP_SEA = "#a5cfe8";
export const MAP_LAND = "#f1efe6";

interface Area {
  layer: string;
  classes?: string[];
  fill: string;
}

/** What is drawn as an area, the lowest first. */
const AREAS: Area[] = [
  { layer: "landcover", classes: ["grass", "farmland"], fill: "#e1ecd4" },
  { layer: "landcover", classes: ["wood"], fill: "#cbe3c0" },
  { layer: "landcover", classes: ["wetland"], fill: "#d7e8dc" },
  { layer: "landcover", classes: ["sand", "rock"], fill: "#f3e9cf" },
  { layer: "landcover", classes: ["ice"], fill: "#ffffff" },
  { layer: "landuse", classes: ["residential", "suburb", "neighbourhood", "quarter"], fill: "#eceae3" },
  { layer: "landuse", classes: ["industrial", "commercial", "retail", "railway", "garages", "dam", "quarry"], fill: "#e2e1e4" },
  { layer: "landuse", classes: ["military"], fill: "#ebdfd9" },
  { layer: "landuse", classes: ["pitch", "playground", "stadium", "track", "cemetery", "zoo", "theme_park"], fill: "#d5e8c9" },
  { layer: "park", fill: "#cfe6c3" },
  { layer: "water", fill: MAP_SEA },
  { layer: "aeroway", fill: "#dcdde1" },
  // Piers and squares, over the water.
  { layer: "transportation", fill: "#e6e4dd" },
  { layer: "building", fill: "#d6d3ca" },
];

interface Line {
  layer: string;
  classes?: string[];
  color: string;
  /** Width in metres, and the least in pixels. */
  metres: number;
  least: number;
  /** Not drawn when a pixel is more than this many metres. */
  until: number;
  edge?: string;
  /** In pixels. */
  dash?: number[];
}

const EDGE = "#d2cdc0";
/** What is drawn as a line, the lowest first. */
const LINES: Line[] = [
  { layer: "waterway", color: MAP_SEA, metres: 6, least: 1, until: 60 },
  { layer: "boundary", color: "#a9a49a", metres: 0, least: 1, until: 5000, dash: [6, 4] },
  { layer: "transportation", classes: ["ferry"], color: "#7fb2d6", metres: 0, least: 1, until: 80, dash: [6, 5] },
  { layer: "aeroway", color: "#dcdde1", metres: 40, least: 1, until: 60 },
  { layer: "transportation", classes: ["pier"], color: "#e6e4dd", metres: 6, least: 1.2, until: 30 },
  { layer: "transportation", classes: ["path", "track"], color: "#dcd5c4", metres: 2, least: 0.8, until: 6 },
  { layer: "transportation", classes: ["service", "minor", "raceway", "busway"], color: "#ffffff", metres: 6, least: 0.8, until: 16, edge: EDGE },
  { layer: "transportation", classes: ["tertiary"], color: "#ffffff", metres: 9, least: 1.2, until: 40, edge: EDGE },
  { layer: "transportation", classes: ["secondary"], color: "#ffffff", metres: 11, least: 1.4, until: 80, edge: EDGE },
  { layer: "transportation", classes: ["rail", "transit"], color: "#aeb0b5", metres: 2, least: 0.9, until: 60 },
  { layer: "transportation", classes: ["primary"], color: "#fbe6a8", metres: 13, least: 1.5, until: 150, edge: "#e0c680" },
  { layer: "transportation", classes: ["trunk", "motorway"], color: "#f7cb73", metres: 18, least: 1.8, until: 1000, edge: "#dba74c" },
];

interface Label {
  text: Properties;
  /** On the Mercator map, from 0 to 1. */
  x: number;
  y: number;
  water: boolean;
  /** Lower goes first. */
  order: number;
}

/** Kinds of places: the most important first, and until how many metres per pixel they are named. */
const PLACES: Record<string, [order: number, until: number, size: number]> = {
  city: [0, 5000, 17], town: [1, 200, 15], island: [2, 120, 14], suburb: [3, 40, 14], village: [4, 60, 13], borough: [5, 40, 13], quarter: [6, 16, 13], islet: [7, 16, 12],
  neighbourhood: [8, 9, 12], hamlet: [9, 16, 12],
};
const WATER_ORDER = 2.5;

interface Drawn {
  areas: (Path2D | null)[];
  lines: (Path2D | null)[];
  labels: Label[];
}

const LAYERS = new Set([...AREAS, ...LINES].map((s) => s.layer).concat("place", "water_name"));

function fits(style: Area | Line, { properties }: Feature): boolean {
  // Borders of countries and provinces, but not those at sea.
  if (style.layer === "boundary") return Number(properties.admin_level) <= 4 && !properties.maritime;
  return !style.classes || style.classes.includes(String(properties.class));
}

function trace(features: Feature[], type: Feature["type"]): Path2D | null {
  const path = new Path2D();
  let any = false;
  for (const feature of features) {
    if (feature.type !== type) continue;
    for (const p of feature.parts) {
      any = true;
      path.moveTo(p[0], p[1]);
      for (let i = 2; i < p.length; i += 2) path.lineTo(p[i], p[i + 1]);
      if (type === "polygon") path.closePath();
    }
  }
  return any ? path : null;
}

function prepare(tile: Tile, bytes: Uint8Array): Drawn {
  const layers = readTile(bytes, LAYERS);
  const pick = (style: Area | Line, type: Feature["type"]) => trace((layers.get(style.layer) ?? []).filter((f) => fits(style, f)), type);
  const labels: Label[] = [];
  const n = 2 ** tile.z;
  for (const layer of ["place", "water_name"]) {
    for (const { properties, parts } of layers.get(layer) ?? []) {
      const points = parts[0] ?? [];
      const middle = Math.floor(points.length / 4) * 2;
      const [x, y] = [points[middle], points[middle + 1]];
      // What lies in the margin of this tile is in the next one too.
      if (!(x >= 0 && y >= 0 && x < TILE_UNITS && y < TILE_UNITS)) continue;
      const water = layer === "water_name";
      if (!water && !PLACES[String(properties.class)]) continue;
      const order = water ? WATER_ORDER : PLACES[String(properties.class)][0] + Math.min(99, Number(properties.rank ?? 99)) / 100;
      labels.push({ text: properties, x: (tile.x + x / TILE_UNITS) / n, y: (tile.y + y / TILE_UNITS) / n, water, order });
    }
  }
  return { areas: AREAS.map((s) => pick(s, "polygon")), lines: LINES.map((s) => pick(s, "line")), labels };
}

const drawn = new Map<string, { bytes: Uint8Array; tile: Drawn }>();
/** More tiles than fit in a window; the ones not seen for longest are made again when needed. */
const KEPT = 160;

function prepared(tile: Tile): Drawn | null {
  const key = tileKey(tile);
  const bytes = tileContents(key);
  if (!bytes) return null;
  let known = drawn.get(key);
  drawn.delete(key);
  if (known?.bytes !== bytes) {
    try {
      known = { bytes, tile: prepare(tile, bytes) };
    } catch (err) {
      console.error(`Could not read map tile ${key}`, err);
      known = { bytes, tile: { areas: [], lines: [], labels: [] } };
    }
  }
  drawn.set(key, known);
  if (drawn.size > KEPT) drawn.delete(drawn.keys().next().value!);
  return known.tile;
}

/** A part of the window that names keep clear of, in pixels from the middle of the globe. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A lit circle, in pixels from the middle of the globe. */
export interface Circle {
  x: number;
  y: number;
  r: number;
}

const overlaps = (a: Box, b: Box) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.y - b.y) < (a.h + b.h) / 2;

function paintTile(ctx: CanvasRenderingContext2D, parts: Drawn, pixel: number, perPixel: number): void {
  // Half a pixel larger, so tiles meet. What lies further out is in the next tile too.
  ctx.beginPath();
  ctx.rect(-pixel / 2, -pixel / 2, TILE_UNITS + pixel, TILE_UNITS + pixel);
  ctx.clip();
  parts.areas.forEach((path, i) => {
    if (!path) return;
    ctx.fillStyle = AREAS[i].fill;
    ctx.fill(path);
  });
  ctx.lineJoin = "round";
  const stroke = (edges: boolean) =>
    parts.lines.forEach((path, i) => {
      const { color, edge, metres, least, until, dash } = LINES[i];
      const width = Math.max(least, metres / perPixel);
      // An edge only helps on a road that is wide enough to see it.
      if (!path || perPixel > until || (edges && (!edge || width < 2))) return;
      ctx.strokeStyle = edges ? edge! : color;
      ctx.lineWidth = (edges ? width + 1.6 : width) * pixel;
      ctx.lineCap = dash ? "butt" : "round";
      ctx.setLineDash((dash ?? []).map((d) => d * pixel));
      ctx.stroke(path);
    });
  stroke(true);
  stroke(false);
}

/**
 * Draws what has been read of the map around a port, with the middle of the globe at 0, 0. The
 * caller has clipped the canvas to the lit part, which is made of `circles`. `taken` are the ports,
 * with their names. Returns what draws the names of places, for after the clip: they may stick out.
 */
export function drawPortMap(ctx: CanvasRenderingContext2D, area: LatLon[], view: View, size: Size, circles: Circle[], language: string, taken: Box[]): () => void {
  const flat = flatten(view, nearestTo(view, area));
  const perPixel = EARTH_METRES / view.radius;
  const labels: Label[] = [];
  /** Puts the canvas in the units of a tile, for `paint`, which also gets the size of a pixel. */
  const within = (tile: Tile, paint: (pixel: number) => void) => {
    const unit = 1 / (2 ** tile.z * TILE_UNITS);
    const corner = flatPoint(flat, tile.x / 2 ** tile.z, tile.y / 2 ** tile.z);
    ctx.save();
    ctx.transform(flat.right.x * unit, flat.right.y * unit, flat.down.x * unit, flat.down.y * unit, corner.x, corner.y);
    paint(1 / (Math.hypot(flat.right.x, flat.right.y) * unit));
    ctx.restore();
  };
  const tiles = tilesInView(flat, size, (key) => tileContents(key) !== undefined);
  for (const z of new Set(tiles.map((t) => t.z))) {
    const level = tiles.filter((t) => t.z === z);
    // The land under all of them first: under one at a time, it shows as a hairline between them.
    ctx.fillStyle = MAP_LAND;
    for (const tile of level) within(tile, (pixel) => ctx.fillRect(-pixel / 2, -pixel / 2, TILE_UNITS + pixel, TILE_UNITS + pixel));
    for (const tile of level) {
      const parts = prepared(tile);
      if (!parts) continue;
      labels.push(...parts.labels);
      within(tile, (pixel) => paintTile(ctx, parts, pixel, perPixel));
    }
  }
  const room = ({ x, y, w, h }: Box) =>
    Math.abs(x) + w / 2 < size.width / 2 && Math.abs(y) + h / 2 < size.height / 2 && circles.some((c) => Math.hypot(x - c.x, y - c.y) < c.r);
  return () => drawLabels(ctx, labels, (l) => flatPoint(flat, l.x, l.y), room, perPixel, language, taken);
}

function drawLabels(ctx: CanvasRenderingContext2D, labels: Label[], where: (l: Label) => { x: number; y: number }, room: (box: Box) => boolean, perPixel: number, language: string, taken: Box[]) {
  const named = new Set<string>();
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = 3;
  for (const label of labels.sort((a, b) => a.order - b.order)) {
    const [, until, pixels] = label.water ? [0, 200, 13] : PLACES[String(label.text.class)];
    if (perPixel > until) continue;
    const text = String(label.text[`name:${language}`] ?? label.text["name:latin"] ?? label.text.name ?? "");
    if (!text || named.has(text)) continue;
    const { x, y } = where(label);
    ctx.font = `${label.water ? "italic 500" : "600"} ${pixels}px Barlow, sans-serif`;
    const box = { x, y, w: ctx.measureText(text).width + 8, h: pixels + 6 };
    if (!room(box) || taken.some((other) => overlaps(box, other))) continue;
    named.add(text);
    taken.push(box);
    ctx.strokeStyle = label.water ? "rgba(165, 207, 232, 0.9)" : "rgba(255, 255, 255, 0.9)";
    ctx.fillStyle = label.water ? "#2f6d93" : "#454a4d";
    ctx.strokeText(text, x, y);
    ctx.fillText(text, x, y);
  }
  ctx.restore();
}
