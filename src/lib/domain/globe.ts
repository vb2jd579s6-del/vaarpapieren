/** The globe as seen from far away (orthographic), and the square map the images are cut from (Mercator). */

const RAD = Math.PI / 180;

/** What the globe shows: the place in the middle, in degrees, and its radius in pixels. */
export interface View {
  lat: number;
  lon: number;
  radius: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface LatLon {
  lat: number;
  lon: number;
}

/** As close as the satellite image is sharp: 2 km per pixel. */
export const MAX_RADIUS = 3400;
/** As close as a port with a downloaded map or photo can be seen: 20 centimetres per pixel. */
export const PORT_RADIUS = 5 * 6_371_000;
/** How far a map goes on both sides of the water of a port: 4 km, as an angle on the globe. */
export const MAP_REACH = 4 / 6371;
/** The radius on the continent height. */
export const CONTINENT_RADIUS = 1900;
/** Tilting further would turn the globe upside down. */
const MAX_LAT = 80;

/** The radius at which the whole globe is in view. */
export const wholeRadius = ({ width, height }: Size) => Math.max(80, Math.min(width, height) * 0.46);

const wrap = (lon: number) => ((((lon + 180) % 360) + 360) % 360) - 180;

/**
 * How far one can zoom in here. `mapped` are the places with a downloaded map around them: further in
 * than the satellite image, one of them has to stay in the window, as there is nothing to see elsewhere.
 */
export function maxRadius(place: LatLon, size: Size, mapped: readonly LatLon[]): number {
  let radius = MAX_RADIUS;
  for (const other of mapped) {
    const away = distance(place, other);
    radius = Math.max(radius, away <= MAP_REACH ? PORT_RADIUS : Math.min(PORT_RADIUS, Math.min(size.width, size.height) / 2 / away));
  }
  return radius;
}

export function limitView(view: View, size: Size, mapped: readonly LatLon[] = []): View {
  const place = { lat: Math.max(-MAX_LAT, Math.min(MAX_LAT, view.lat)), lon: wrap(view.lon) };
  const radius = Math.max(wholeRadius(size), view.radius);
  return { ...place, radius: radius <= MAX_RADIUS ? radius : Math.min(maxRadius(place, size, mapped), radius) };
}

/** Moves the middle, and stops where the zoom would have to change (see maxRadius). */
export function moveBy(view: View, lat: number, lon: number, size: Size, mapped: readonly LatLon[] = []): View {
  for (const [north, east] of [[lat, lon], [0, lon], [lat, 0]]) {
    const next = limitView({ ...view, lat: view.lat + north, lon: view.lon + east }, size, mapped);
    if (next.radius >= view.radius || view.radius <= MAX_RADIUS) return next;
  }
  return view;
}

export type Vector = readonly [number, number, number];

/** A place as a point on a ball of radius 1: x to the east, y to the north, z to longitude 0. */
export function toVector({ lat, lon }: LatLon): Vector {
  const c = Math.cos(lat * RAD);
  return [c * Math.sin(lon * RAD), Math.sin(lat * RAD), c * Math.cos(lon * RAD)];
}

/** Sines and cosines of the middle of the view, to turn many points quickly. */
export interface Turn {
  sinLon: number;
  cosLon: number;
  sinLat: number;
  cosLat: number;
}

export const turnTo = ({ lat, lon }: LatLon): Turn => ({ sinLon: Math.sin(lon * RAD), cosLon: Math.cos(lon * RAD), sinLat: Math.sin(lat * RAD), cosLat: Math.cos(lat * RAD) });

/** The point as seen by the viewer: x to the right, y up, z towards them (below 0 is the far side). */
export function turned(t: Turn, [x, y, z]: Vector): Vector {
  const depth = x * t.sinLon + z * t.cosLon;
  return [x * t.cosLon - z * t.sinLon, y * t.cosLat - depth * t.sinLat, y * t.sinLat + depth * t.cosLat];
}

/** Pixels from the middle of the globe, y down; `front` is 1 in the middle, 0 at the edge, below 0 behind. */
export function project(view: View, place: LatLon): { x: number; y: number; front: number } {
  const [x, y, z] = turned(turnTo(view), toVector(place));
  return { x: x * view.radius, y: -y * view.radius, front: z };
}

/** The place at these pixels from the middle; null next to the globe. */
export function unproject(view: View, px: number, py: number): LatLon | null {
  const [x, y] = [px / view.radius, -py / view.radius];
  const rest = 1 - x * x - y * y;
  if (rest < 0) return null;
  const z = Math.sqrt(rest);
  const t = turnTo(view);
  const depth = z * t.cosLat - y * t.sinLat;
  return { lat: Math.asin(Math.max(-1, Math.min(1, y * t.cosLat + z * t.sinLat))) / RAD, lon: wrap(view.lon + Math.atan2(x, depth) / RAD) };
}

/** Turns the globe along with a drag of dx, dy pixels. */
export function dragBy(view: View, dx: number, dy: number, size: Size, mapped: readonly LatLon[] = []): View {
  const perPixel = 1 / view.radius / RAD;
  return moveBy(view, dy * perPixel, (-dx * perPixel) / Math.max(0.25, Math.cos(view.lat * RAD)), size, mapped);
}

/** Zooms by `factor` while the place under the cursor stays there; px and py are from the middle. */
export function zoomAt(view: View, factor: number, px: number, py: number, size: Size, mapped: readonly LatLon[] = []): View {
  const under = unproject(view, px, py);
  let next = limitView({ ...view, radius: view.radius * factor }, size, mapped);
  if (!under) return next;
  for (let i = 0; i < 4; i++) {
    const now = project(next, under);
    if (now.front <= 0) break;
    next = dragBy(next, px - now.x, py - now.y, size, mapped);
  }
  return next;
}

/** Angle between two places in radians. */
export function distance(a: LatLon, b: LatLon): number {
  const [p, q] = [toVector(a), toVector(b)];
  return Math.acos(Math.max(-1, Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2])));
}

/**
 * The view on all places together, no closer than the continent height. When they are spread around
 * the whole globe, it shows the side of the first one.
 */
export function fitView(places: LatLon[], size: Size): View {
  const radius = wholeRadius(size);
  if (places.length === 0) return { lat: 25, lon: 5, radius };
  const sum = places.map(toVector).reduce(([a, b, c], [x, y, z]) => [a + x, b + y, c + z] as const, [0, 0, 0] as Vector);
  const length = Math.hypot(...sum);
  const middle = length < 1e-6 ? places[0] : { lat: Math.asin(sum[1] / length) / RAD, lon: Math.atan2(sum[0], sum[2]) / RAD };
  const widest = Math.max(...places.map((p) => distance(middle, p)));
  if (widest > 75 * RAD) return limitView({ ...places[0], radius }, size);
  return limitView({ ...middle, radius: Math.min(CONTINENT_RADIUS, (Math.min(size.width, size.height) * 0.36) / Math.max(1e-6, Math.sin(widest))) }, size);
}

/** Between two views: turns the short way around, and goes straight at a place that is far closer by. */
export function between(a: View, b: View, part: number): View {
  const radius = a.radius * (b.radius / a.radius) ** part;
  const zooms = Math.abs(Math.log(b.radius / a.radius)) > 0.01;
  const turn = zooms ? (1 / a.radius - 1 / radius) / (1 / a.radius - 1 / b.radius) : part;
  return { lat: a.lat + (b.lat - a.lat) * turn, lon: wrap(a.lon + wrap(b.lon - a.lon) * turn), radius };
}

/** Mercator, from 0 to 1, with y 0 in the far north: how land.json and the satellite tiles are cut. */
export function mercator({ lat, lon }: LatLon): { x: number; y: number } {
  const limited = Math.max(-85.05, Math.min(85.05, lat));
  return { x: (lon + 180) / 360, y: 0.5 - Math.log(Math.tan(Math.PI / 4 + (limited * RAD) / 2)) / (2 * Math.PI) };
}

export const fromMercator = (x: number, y: number): LatLon => ({ lon: x * 360 - 180, lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / RAD });

/** A polygon ready to draw. */
export interface Shape {
  /** Per ring: x, y, z of each point, on a ball of radius 1. */
  rings: Float32Array[];
  /** Per ring: the points on the Mercator map, x, y from 0 to 1. */
  flat: Float32Array[];
  /** A circle on the globe with the whole polygon in it. */
  middle: Vector;
  reach: number;
}

/** From land.json: rings as [x, y, dx, dy, ...] in whole units. */
export function toShape(encoded: number[][], units: number): Shape {
  const flat = encoded.map((ring) => {
    const out = new Float32Array(ring.length);
    let [x, y] = [0, 0];
    for (let i = 0; i < ring.length; i += 2) {
      out[i] = (x += ring[i]) / units;
      out[i + 1] = (y += ring[i + 1]) / units;
    }
    return out;
  });
  const sum = [0, 0, 0];
  const rings = flat.map((points) => {
    const out = new Float32Array((points.length / 2) * 3);
    for (let i = 0; i < points.length / 2; i++) {
      const v = toVector(fromMercator(points[2 * i], points[2 * i + 1]));
      out.set(v, 3 * i);
      for (const k of [0, 1, 2]) sum[k] += v[k];
    }
    return out;
  });
  const length = Math.hypot(sum[0], sum[1], sum[2]) || 1;
  const middle: Vector = [sum[0] / length, sum[1] / length, sum[2] / length];
  let near = 1;
  for (const ring of rings) for (let i = 0; i < ring.length; i += 3) near = Math.min(near, ring[i] * middle[0] + ring[i + 1] * middle[1] + ring[i + 2] * middle[2]);
  return { rings, flat, middle, reach: Math.acos(Math.max(-1, near)) };
}

/** Whether a place is inside the polygon. */
export function contains(shape: Shape, place: LatLon): boolean {
  const { x, y } = mercator(place);
  let inside = false;
  for (const p of shape.flat) {
    for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
      if (p[i + 1] > y !== p[j + 1] > y && x < ((p[j] - p[i]) * (y - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) inside = !inside;
    }
  }
  return inside;
}

export interface Pen {
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
}

/** Points closer together than this many pixels are drawn as one. */
const FINEST = 0.7;

/**
 * Draws a ring around the middle of the globe (0, 0). What lies on the far side is moved to the edge
 * of the globe and follows it, so the visible part stays closed.
 */
export function traceRing(pen: Pen, ring: Float32Array, t: Turn, radius: number): void {
  let [atX, atY, atEdge, edge] = [0, 0, false, 0];
  for (let n = 0; n <= ring.length; n += 3) {
    const i = n === ring.length ? 0 : n; // ends where it began, along the edge if need be
    const [x0, y0, z0] = [ring[i], ring[i + 1], ring[i + 2]];
    const depth = x0 * t.sinLon + z0 * t.cosLon;
    const x = x0 * t.cosLon - z0 * t.sinLon;
    const y = y0 * t.cosLat - depth * t.sinLat;
    if (y0 * t.sinLat + depth * t.cosLat >= 0) {
      const [px, py] = [x * radius, -y * radius];
      if (n === 0) pen.moveTo(px, py);
      else if (!atEdge && n < ring.length && Math.abs(px - atX) + Math.abs(py - atY) < FINEST) continue;
      else pen.lineTo(px, py);
      [atX, atY, atEdge] = [px, py, false];
      continue;
    }
    const angle = Math.atan2(y, x);
    if (!atEdge) {
      if (n === 0) pen.moveTo(Math.cos(angle) * radius, -Math.sin(angle) * radius);
      else pen.lineTo(Math.cos(angle) * radius, -Math.sin(angle) * radius);
      [atEdge, edge] = [true, angle];
      continue;
    }
    let way = angle - edge;
    way -= Math.round(way / (2 * Math.PI)) * 2 * Math.PI;
    if (Math.abs(way) < 0.01 && n < ring.length) continue;
    const steps = Math.ceil(Math.abs(way) / 0.06);
    for (let s = 1; s <= steps; s++) pen.lineTo(Math.cos(edge + (way * s) / steps) * radius, -Math.sin(edge + (way * s) / steps) * radius);
    edge = angle;
  }
}

/**
 * Draws all polygons that can be seen, to be filled with the even-odd rule. `sight` is how far from the
 * middle the window reaches, as an angle. True when the whole disc of the globe has to be added to
 * the path: moving the far side to the edge turns a polygon around the point right behind the globe
 * inside out.
 */
export function traceShapes(pen: Pen, shapes: Shape[], view: View, sight: number): boolean {
  const t = turnTo(view);
  const centre = toVector(view);
  const behind = { lat: -view.lat, lon: wrap(view.lon + 180) };
  let invert = false;
  for (const shape of shapes) {
    const [a, b, c] = shape.middle;
    const angle = Math.acos(Math.max(-1, Math.min(1, a * centre[0] + b * centre[1] + c * centre[2])));
    if (angle - shape.reach > sight) continue;
    for (const ring of shape.rings) traceRing(pen, ring, t, view.radius);
    if (Math.PI - angle <= shape.reach && contains(shape, behind)) invert = !invert;
  }
  return invert;
}

/** How far from the middle the window reaches, as an angle: a quarter turn when the edge is in view. */
export function sightOf({ radius }: View, { width, height }: Size): number {
  const corner = Math.hypot(width, height) / 2 / radius;
  return corner >= 1 ? Math.PI / 2 : Math.asin(corner);
}

/** A circle on the globe around a place, `reach` as an angle, as a ring to trace. */
export function circleRing(place: LatLon, reach: number, steps = 60): Float32Array {
  const [x, y, z] = toVector(place);
  // Two directions square to the place and to each other: east and north.
  const flat = Math.hypot(x, z) || 1e-9;
  const east = [z / flat, 0, -x / flat];
  const north = [-y * (x / flat), flat, -y * (z / flat)];
  const ring = new Float32Array(steps * 3);
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * 2 * Math.PI;
    const [c, e, n] = [Math.cos(reach), Math.sin(reach) * Math.cos(a), Math.sin(reach) * Math.sin(a)];
    ring.set([x * c + east[0] * e + north[0] * n, y * c + east[1] * e + north[1] * n, z * c + east[2] * e + north[2] * n], i * 3);
  }
  return ring;
}

/** The map tiles (x-y at `zoom`) that a circle around a place touches. */
export function tilesAround(place: LatLon, reach: number, zoom: number): { x: number; y: number }[] {
  const count = 2 ** zoom;
  const degrees = reach / RAD;
  const wide = Math.min(180, degrees / Math.max(0.05, Math.cos(Math.min(89, Math.abs(place.lat) + degrees) * RAD)));
  const top = Math.max(0, Math.floor(mercator({ lat: place.lat + degrees, lon: 0 }).y * count));
  const bottom = Math.min(count - 1, Math.floor(mercator({ lat: place.lat - degrees, lon: 0 }).y * count));
  const left = Math.floor(((place.lon - wide + 180) / 360) * count);
  const right = Math.min(left + count - 1, Math.floor(((place.lon + wide + 180) / 360) * count));
  const tiles: { x: number; y: number }[] = [];
  for (let x = left; x <= right; x++) for (let y = top; y <= bottom; y++) tiles.push({ x: ((x % count) + count) % count, y });
  return tiles;
}
