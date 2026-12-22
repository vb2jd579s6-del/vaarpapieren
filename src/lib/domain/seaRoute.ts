/**
 * Finds the ways over water between two places: the shortest, others around an island or continent, and
 * the one that passes points of choice. For lines on the globe and an estimate, not for navigation.
 * The sea is a grid of square cells on the Mercator map, cut from the same coastline as the globe.
 */

import { distance, fromMercator, mercator, toVector, type LatLon, type Shape, type Vector } from "./globe";
import { reversedRoute, type Point, type SailedRoute } from "./voyageRoute";
import { CLOSED, WATERWAYS } from "./waterways";

/** Cells around the world: about 6 km wide in the North Sea, 10 km at the equator. */
const WIDE = 4096;
const TOP = Math.floor(mercator({ lat: 81, lon: 0 }).y * WIDE);
const HIGH = Math.ceil(mercator({ lat: -62, lon: 0 }).y * WIDE) - TOP;
const EARTH_KM = 6371;
const CELL_KM = (2 * Math.PI * EARTH_KM) / WIDE;

/** South of the grid lies Antarctica. */
const SOUTH = fromMercator(0, (TOP + HIGH) / WIDE).lat;

/** What a cell is. */
const LAND = 0;
/** Water with some land in it, too little to fill the cell: a headland or a small island. */
const EDGE = 1;
/** Water next to land and in the waterways, and water one cell further. */
const SHORE = 2;
const NEAR = 3;
const OPEN = 4;
/** Ships keep away from the coast when they can. */
const COST = [Infinity, 3, 1.6, 1.15, 1];

/** For the second route, going around something smaller does not count: Ireland, Iceland and Sicily do, Zealand does not. */
const LEAST_KM2 = 20_000;
/** A second route is shown when it is at most this long, for the shortest one. */
const hardly = (km: number) => 1.1 * km;

/** To choose from, routes may be much longer: in km, for the shortest one. Around a continent even more, as when Suez is closed. */
const longer = (km: number) => Math.max(1.25 * km, Math.min(2.2 * km, km + 800));
const longest = (km: number) => Math.max(1.9 * km, longer(km));
const MOST_CHOICES = 5;
/** Up to here, also looks past islands on the longer ways, which takes extra searches. */
const SHORT_KM = 3000;
const slightly = (km: number) => 1.25 * km;
/**
 * The largest land comes first, or a journey to Asia would only offer ways past the islands there. A way
 * around is no choice when it is more than `detour` times as long as the part it replaces.
 */
const CHOICES = [
  { km2: 1_000_000, limit: longest, detour: 3 },
  { km2: 100_000, limit: longer, detour: 3 },
  { km2: LEAST_KM2, limit: longer, detour: 3 },
  { km2: 5000, limit: longer, detour: 1.35 },
];
/** A choice has at least this part of its length to itself. */
const OWN_PART = 0.04;
/**
 * A way around that is more than this many times as long is only a choice when it is a large part of the
 * voyage: Skagen instead of Kiel, but not the north of Scotland on the way from Rotterdam to India.
 */
const LONG_DETOUR = 1.5;
const LARGE_PART = 0.33;

export interface Sea {
  cells: Uint8Array;
  /** The islands and continents to choose a side of, by a cell well inside each. */
  masses: { column: number; row: number; km2: number }[];
  latCos: Float64Array;
  latSin: Float64Array;
  lonCos: Float64Array;
  lonSin: Float64Array;
}

const around = (column: number) => ((column % WIDE) + WIDE) % WIDE;

/** Marks the cells whose middle is inside a polygon. */
function fill(cells: Uint8Array, shape: Shape, value: number) {
  const crossings = new Map<number, number[]>();
  for (const ring of shape.flat) {
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const [x0, y0, x1, y1] = [ring[j] * WIDE, ring[j + 1] * WIDE - TOP, ring[i] * WIDE, ring[i + 1] * WIDE - TOP];
      const [least, most] = y0 < y1 ? [y0, y1] : [y1, y0];
      for (let row = Math.max(0, Math.ceil(least - 0.5)); row + 0.5 < most && row < HIGH; row++) {
        const x = x0 + ((x1 - x0) * (row + 0.5 - y0)) / (y1 - y0);
        const list = crossings.get(row);
        if (list) list.push(x);
        else crossings.set(row, [x]);
      }
    }
  }
  for (const [row, list] of crossings) {
    list.sort((a, b) => a - b);
    for (let i = 0; i + 1 < list.length; i += 2) {
      for (let column = Math.max(0, Math.ceil(list[i] - 0.5)); column + 0.5 < list[i + 1] && column < WIDE; column++) cells[row * WIDE + column] = value;
    }
  }
}

/** Marks the cells that the edge of a polygon touches. */
function trace(cells: Uint8Array, shape: Shape) {
  for (const ring of shape.flat) {
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const [x0, y0, x1, y1] = [ring[j] * WIDE, ring[j + 1] * WIDE - TOP, ring[i] * WIDE, ring[i + 1] * WIDE - TOP];
      const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 4) || 1;
      for (let s = 0; s < steps; s++) {
        const row = Math.floor(y0 + ((y1 - y0) * s) / steps);
        if (row >= 0 && row < HIGH) cells[row * WIDE + around(Math.floor(x0 + ((x1 - x0) * s) / steps))] = 1;
      }
    }
  }
}

const cellOf = (place: LatLon) => {
  const { x, y } = mercator(place);
  return { x: x * WIDE, y: Math.max(0, Math.min(HIGH - 0.01, y * WIDE - TOP)) };
};

const CARVED = 2;
/** Opens every cell that a line touches, so one can always go on to a next cell that shares a side. */
function carve(cells: Uint8Array, line: readonly (readonly [number, number])[]) {
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [cellOf({ lat: line[i - 1][0], lon: line[i - 1][1] }), cellOf({ lat: line[i][0], lon: line[i][1] })];
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 20) + 1;
    let [column, row] = [Math.floor(a.x), Math.floor(a.y)];
    for (let s = 0; s <= steps; s++) {
      const [c, r] = [Math.floor(a.x + ((b.x - a.x) * s) / steps), Math.floor(a.y + ((b.y - a.y) * s) / steps)];
      if (c !== column && r !== row) cells[row * WIDE + around(c)] = CARVED;
      [column, row] = [c, r];
      cells[row * WIDE + around(column)] = CARVED;
    }
  }
}

/** All cells joined to the first one, by their sides (4) or also by their corners (8). */
function flood(from: number, corners: boolean, take: (cell: number) => boolean) {
  const stack = [from];
  while (stack.length > 0) {
    const cell = stack.pop()!;
    const [column, row] = [cell % WIDE, Math.floor(cell / WIDE)];
    for (let r = Math.max(0, row - 1); r <= Math.min(HIGH - 1, row + 1); r++) {
      for (let c = column - 1; c <= column + 1; c++) {
        if (!corners && r !== row && c !== column) continue;
        const next = r * WIDE + around(c);
        if (take(next)) stack.push(next);
      }
    }
  }
}

export function buildSea(land: Shape[], lakes: Shape[]): Sea {
  const size = WIDE * HIGH;
  const wet = new Uint8Array(size).fill(1);
  for (const shape of land) fill(wet, shape, 0);
  for (const shape of lakes) fill(wet, shape, 1);
  for (const line of WATERWAYS) carve(wet, line);
  for (const [lon, south, north] of CLOSED) {
    const [a, b] = [cellOf({ lat: north, lon }), cellOf({ lat: south, lon })];
    for (let row = Math.floor(a.y); row <= Math.floor(b.y); row++) wet[row * WIDE + Math.floor(a.x)] = wet[row * WIDE + Math.floor(a.x) + 1] = 0;
  }

  // Only what one can sail to from the Atlantic.
  const cells = new Uint8Array(size);
  const start = cellOf({ lat: 40, lon: -40 });
  const first = Math.floor(start.y) * WIDE + Math.floor(start.x);
  cells[first] = OPEN;
  flood(first, false, (cell) => wet[cell] > 0 && cells[cell] === LAND && (cells[cell] = OPEN) > 0);
  const edge = new Uint8Array(size);
  for (const shape of land) trace(edge, shape);
  for (let cell = 0; cell < size; cell++) if (edge[cell] && cells[cell] === OPEN && wet[cell] !== CARVED) cells[cell] = EDGE;
  for (const [level, land] of [[SHORE, LAND], [NEAR, SHORE]] as const) {
    for (let row = 0; row < HIGH; row++) {
      for (let column = 0; column < WIDE; column++) {
        const cell = row * WIDE + column;
        if (cells[cell] !== OPEN) continue;
        const [w, e] = [row * WIDE + around(column - 1), row * WIDE + around(column + 1)];
        const [up, down] = [row > 0 ? -WIDE : 0, row < HIGH - 1 ? WIDE : 0];
        if ([w, e, cell + up, cell + down, w + up, e + up, w + down, e + down].some((other) => cells[other] === land || cells[other] === EDGE)) cells[cell] = level;
      }
    }
  }

  const lats = Array.from({ length: HIGH }, (_, row) => (fromMercator(0, (TOP + row + 0.5) / WIDE).lat * Math.PI) / 180);
  const lons = Array.from({ length: WIDE }, (_, column) => (((column + 0.5) / WIDE) * 2 - 1) * Math.PI);
  const latCos = Float64Array.from(lats, Math.cos);

  const seen = new Uint8Array(size);
  const masses: Sea["masses"] = [];
  const inside = (column: number, row: number) => {
    for (let r = row - 3; r <= row + 3; r++) for (let c = column - 3; c <= column + 4; c++) if (r < 0 || r >= HIGH || cells[r * WIDE + around(c)] !== LAND) return false;
    return true;
  };
  for (let cell = 0; cell < size; cell++) {
    if (cells[cell] !== LAND || seen[cell]) continue;
    let area = 0;
    let middle: [column: number, row: number] | null = null;
    const take = (next: number) => {
      if (cells[next] !== LAND || seen[next]) return false;
      seen[next] = 1;
      const [column, row] = [next % WIDE, Math.floor(next / WIDE)];
      area += (CELL_KM * latCos[row]) ** 2;
      if (!middle && inside(column, row)) middle = [column, row];
      return true;
    };
    take(cell);
    flood(cell, true, take);
    if (middle && area >= CHOICES[CHOICES.length - 1].km2) masses.push({ column: middle[0], row: middle[1], km2: area });
  }
  masses.sort((a, b) => b.km2 - a.km2);
  return { cells, masses, latCos, latSin: Float64Array.from(lats, Math.sin), lonCos: Float64Array.from(lons, Math.cos), lonSin: Float64Array.from(lons, Math.sin) };
}

/** The nearest water that is joined to the sea; null when there is none within 300 km or so. */
export function nearestWater({ cells, latCos }: Sea, place: LatLon): number | null {
  const at = cellOf(place);
  const [column, row] = [Math.floor(at.x), Math.floor(at.y)];
  const most = Math.ceil(300 / (CELL_KM * latCos[row]));
  let [best, least] = [null as number | null, Infinity];
  for (let ring = 0; ring <= most && ring < least + 1; ring++) {
    for (let r = Math.max(0, row - ring); r <= Math.min(HIGH - 1, row + ring); r++) {
      const edge = Math.abs(r - row) === ring;
      for (let c = column - ring; c <= column + ring; c += edge || ring === 0 ? 1 : 2 * ring) {
        const away = Math.hypot(c + 0.5 - at.x, r + 0.5 - at.y);
        if (away < least && cells[r * WIDE + around(c)] !== LAND) [best, least] = [r * WIDE + around(c), away];
      }
    }
  }
  return best;
}

/** To the 8 cells around, and like a knight in chess: with 16 directions, lines come out nearly straight. */
const MOVES = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1], [2, 1], [1, 2], [-1, 2], [-2, 1], [-2, -1], [-1, -2], [1, -2], [2, -1]].map(([dc, dr]) => {
  // What has to be water as well, or one would slip between two cells of land.
  const [first, second] =
    dc === 0 || dr === 0 ? [[0, 0], [0, 0]] : Math.abs(dc) === 2 ? [[dc / 2, 0], [dc / 2, dr]] : Math.abs(dr) === 2 ? [[0, dr / 2], [dc, dr / 2]] : [[dc, 0], [0, dr]];
  return { dc, dr, km: Math.hypot(dc, dr) * CELL_KM, first, second };
});

const STEP_KM = 0.1;
/**
 * The state with the lowest cost first, to within a step: far quicker than exactly in order, as there can
 * be millions. More in the queue never changes the order of the states that cost less.
 */
class Queue {
  /** For every step of the cost the last item, and for every item the one before it at the same step, or -1. */
  private last = new Int32Array(1 << 16).fill(-1);
  private before = new Int32Array(1 << 16);
  private items = new Int32Array(1 << 16);
  private count = 0;
  private free = -1;
  private at = 0;
  push(cost: number, item: number) {
    const step = Math.max(this.at, Math.floor(cost / STEP_KM));
    if (step >= this.last.length) {
      const last = new Int32Array(2 * step).fill(-1);
      last.set(this.last);
      this.last = last;
    }
    let place = this.free;
    if (place >= 0) this.free = this.before[place];
    else {
      place = this.count++;
      if (place === this.items.length) {
        const [before, items] = [new Int32Array(2 * place), new Int32Array(2 * place)];
        before.set(this.before);
        items.set(this.items);
        [this.before, this.items] = [before, items];
      }
    }
    this.items[place] = item;
    this.before[place] = this.last[step];
    this.last[step] = place;
  }
  /** -1 when there is nothing left that costs at most this much. */
  pop(most: number): number {
    const { last, before } = this;
    const end = Math.min(last.length - 1, Math.floor(most / STEP_KM));
    while (this.at <= end && last[this.at] < 0) this.at++;
    if (this.at > end) return -1;
    const place = last[this.at];
    last[this.at] = before[place];
    before[place] = this.free;
    this.free = place;
    return this.items[place];
  }
}

/** Sides are kept per cell in 16 bits. */
const MOST_SIDES = 0xffff;

/**
 * On which side of every island and continent a way goes. Each has a line from its middle to the far
 * north; two ways with the same ends pass it on different sides when one crosses that line an odd
 * number of times and the other does not. Every combination that is met gets a number.
 */
class Sides {
  private readonly known = new Map([["", 0]]);
  private readonly sets: number[][] = [[]];
  private readonly next = new Map<number, number>();
  private readonly pairs = new Map<number, number>();
  /** The masses whose line lies between a column and the next one. */
  private readonly lines = new Map<number, { index: number; row: number }[]>();
  private readonly masses: Sea["masses"];
  constructor(masses: Sea["masses"]) {
    this.masses = masses;
    masses.forEach(({ column, row }, index) => {
      this.lines.set(column, [...(this.lines.get(column) ?? []), { index, row }]);
      for (let c = column - 1; c <= column + 2; c++) this.near[around(c)] = 1;
    });
  }
  /** Whether a step to a column at most two further can change anything. */
  private readonly near = new Uint8Array(WIDE);
  /** After a step to a column at most two further. */
  step(sides: number, column: number, row: number, dc: number, dr: number): number {
    if (dc === 0 || this.near[column] === 0) return sides;
    const left = dc > 0 ? column : column + dc;
    for (let i = 0; i < Math.abs(dc); i++) {
      const lines = this.lines.get(around(left + i));
      if (!lines) continue;
      for (const line of lines) {
        if (2 * row + dr >= 2 * line.row) continue;
        const to = this.toggle(sides, line.index);
        // Out of numbers: this mass no longer counts, which at worst hides a choice.
        if (to <= MOST_SIDES) sides = to;
      }
    }
    return sides;
  }
  private toggle(sides: number, index: number): number {
    const key = sides * 1000 + index;
    let to = this.next.get(key);
    if (to === undefined) {
      const set = this.sets[sides];
      const other = set.includes(index) ? set.filter((i) => i !== index) : [...set, index].sort((a, b) => a - b);
      const name = other.join();
      to = this.known.get(name);
      if (to === undefined) {
        to = this.sets.push(other) - 1;
        this.known.set(name, to);
      }
      this.next.set(key, to);
    }
    return to;
  }
  /** Of a way there and one back joined together. */
  joined(a: number, b: number): number {
    const key = a * (MOST_SIDES + 1) + b;
    let to = this.pairs.get(key);
    if (to === undefined) {
      to = a;
      for (const index of this.sets[b]) to = this.toggle(to, index);
      this.pairs.set(key, to);
    }
    return to;
  }
  /** The same for all combinations that only differ in smaller masses. */
  among(sides: number, km2: number): string {
    return this.sets[sides].filter((index) => this.masses[index].km2 >= km2).join();
  }
}

/** One row of cells, for as far as a search got. */
interface Row {
  cost: Float32Array;
  move: Uint8Array;
  sides: Uint16Array;
  done: Uint8Array;
}

/** The cheapest ways from a cell to all others that can be on a way to `to` that is not too long (A*). */
interface Reached {
  from: number;
  rows: (Row | undefined)[];
  /** To `to`; infinite when it cannot be reached. */
  cost: number;
}

/**
 * `limit`: the most a way may cost, given the cheapest. With `other`, the search from the other end, only
 * cells are looked at that are on a way within the limit. A higher limit never changes what a lower one finds.
 */
function reach(sea: Sea, sides: Sides, from: number, to: number, limit: (cost: number) => number, other?: Reached): Reached {
  const { cells, latCos, latSin, lonCos, lonSin } = sea;
  const [toColumn, toRow] = [to % WIDE, Math.floor(to / WIDE)];
  const ahead = (column: number, row: number) => {
    const cos = latSin[row] * latSin[toRow] + latCos[row] * latCos[toRow] * (lonCos[column] * lonCos[toColumn] + lonSin[column] * lonSin[toColumn]);
    return EARTH_KM * Math.acos(cos > 1 ? 1 : cos < -1 ? -1 : cos);
  };
  const rows: Reached["rows"] = [];
  const rowAt = (row: number) =>
    (rows[row] ??= { cost: new Float32Array(WIDE).fill(Infinity), move: new Uint8Array(WIDE), sides: new Uint16Array(WIDE), done: new Uint8Array(WIDE) });
  const queue = new Queue();
  rowAt(Math.floor(from / WIDE)).cost[from % WIDE] = 0;
  queue.push(ahead(from % WIDE, Math.floor(from / WIDE)), from);
  let goal = Infinity;
  let most = other ? limit(other.cost) : Infinity;
  for (let cell = queue.pop(most); cell >= 0; cell = queue.pop(most)) {
    const column = cell % WIDE;
    const row = (cell - column) / WIDE;
    const here = rowAt(row);
    if (here.done[column]) continue;
    here.done[column] = 1;
    const base = here.cost[column];
    if (cell === to) {
      goal = base;
      most = Math.min(most, limit(base));
    }
    const kindHere = cells[cell];
    for (let m = 0; m < 16; m++) {
      const move = MOVES[m];
      const r = row + move.dr;
      if (r < 0 || r >= HIGH) continue;
      const c = (column + move.dc + WIDE) % WIDE;
      const kind = cells[r * WIDE + c];
      // Out on the open sea there is no land this close.
      if (kindHere !== OPEN) {
        const { first, second } = move;
        if (kind === LAND || cells[(row + first[1]) * WIDE + around(column + first[0])] === LAND || cells[(row + second[1]) * WIDE + around(column + second[0])] === LAND) continue;
      }
      const cost = Math.fround(base + move.km * ((latCos[row] + latCos[r]) / 2) * ((COST[kindHere] + COST[kind]) / 2));
      const there = rows[r] ?? rowAt(r);
      if (cost >= there.cost[c] || there.done[c]) continue;
      if (other) {
        // One more km, as adding up from the other end rounds differently.
        const rest = other.rows[r];
        if (!rest?.done[c] || cost + rest.cost[c] > most + 1) continue;
      }
      const total = cost + ahead(c, r);
      if (total > most) continue;
      there.cost[c] = cost;
      there.move[c] = m;
      there.sides[c] = sides.step(here.sides[column], column, row, move.dc, move.dr);
      queue.push(total, r * WIDE + c);
    }
  }
  return { from, rows, cost: goal };
}

/** The cells from where the search began to this one. */
function wayTo({ from, rows }: Reached, to: number): number[] {
  const way = [to];
  for (let cell = to; cell !== from; ) {
    const [column, row] = [cell % WIDE, Math.floor(cell / WIDE)];
    const { dc, dr } = MOVES[rows[row]!.move[column]];
    cell = (row - dr) * WIDE + around(column - dc);
    way.push(cell);
  }
  return way.reverse();
}

/** How far along a way every cell is, in km. */
function along({ latCos }: Sea, way: number[]): number[] {
  let km = 0;
  return way.map((cell, i) => {
    if (i === 0) return 0;
    const [row, before] = [Math.floor(cell / WIDE), Math.floor(way[i - 1] / WIDE)];
    const across = Math.abs((cell % WIDE) - (way[i - 1] % WIDE));
    return (km += Math.hypot(Math.min(across, WIDE - across), row - before) * CELL_KM * ((latCos[row] + latCos[before]) / 2));
  });
}

/** Ways less than a block of cells apart sail together. */
const BLOCK = 4;

/**
 * What a way has to itself next to another: how many km, and how many times longer that is than what the
 * other sails instead. The 50 km are for where they part and meet, which is only known to the block.
 */
function apart(sea: Sea, way: number[], other: number[]): { own: number; detour: number } {
  const blocks = new Map<number, number>();
  const key = (column: number, row: number) => row * WIDE + ((column + WIDE / BLOCK) % (WIDE / BLOCK));
  const blockOf = (cell: number) => [Math.floor((cell % WIDE) / BLOCK), Math.floor(cell / WIDE / BLOCK)] as const;
  const [km, otherKm] = [along(sea, way), along(sea, other)];
  other.forEach((cell, i) => blocks.set(key(...blockOf(cell)), otherKm[i]));
  const beside = (cell: number) => {
    const [column, row] = blockOf(cell);
    for (const dr of [0, -1, 1]) for (const dc of [0, -1, 1]) if (blocks.has(key(column + dc, row + dr))) return blocks.get(key(column + dc, row + dr))!;
    return null;
  };
  let [own, detour, last, lastOther] = [0, 0, 0, 0];
  let away = false;
  way.forEach((cell, i) => {
    const at = beside(cell);
    if (at === null) {
      away = true;
      return;
    }
    if (away) {
      own += km[i] - km[last];
      detour = Math.max(detour, (km[i] - km[last]) / (Math.abs(at - lastOther) + 50));
    }
    [away, last, lastOther] = [false, i, at];
  });
  return { own, detour };
}

const unit = ([x, y, z]: readonly number[]): Vector => {
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
};
const angleOf = (a: Vector, b: Vector) => 2 * Math.asin(Math.min(1, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 2));
function onTheWay(a: Vector, b: Vector, part: number): Vector {
  const angle = angleOf(a, b);
  if (angle < 1e-9) return a;
  const [p, q] = [Math.sin((1 - part) * angle) / Math.sin(angle), Math.sin(part * angle) / Math.sin(angle)];
  return unit([a[0] * p + b[0] * q, a[1] * p + b[1] * q, a[2] * p + b[2] * q]);
}
const placeOf = ([x, y, z]: Vector): LatLon => ({ lat: (Math.asin(Math.max(-1, Math.min(1, y))) * 180) / Math.PI, lon: (Math.atan2(x, z) * 180) / Math.PI });

/** Whether one can go straight from one to the other without coming next to land. */
function isClear(sea: Sea, a: Vector, b: Vector): boolean {
  const steps = Math.ceil((angleOf(a, b) * EARTH_KM) / 3);
  for (let i = 0; i <= steps; i++) {
    const place = placeOf(onTheWay(a, b, i / steps));
    if (place.lat < SOUTH) return false;
    const at = cellOf(place);
    if (sea.cells[Math.floor(at.y) * WIDE + around(Math.floor(at.x))] < NEAR) return false;
  }
  return true;
}

/** Pulls the line tight: straight over open water, where the cells only made it look like stairs. */
function pull(sea: Sea, line: Vector[]): Vector[] {
  const straight = (a: Vector, b: Vector) => isClear(sea, a, b);
  const out = [line[0]];
  let i = 0;
  while (i < line.length - 1) {
    let [good, step] = [i + 1, 2];
    while (i + step < line.length && straight(line[i], line[i + step])) [good, step] = [i + step, step * 2];
    for (let less = step >> 1; less >= 1; less >>= 1) if (good + less < line.length && straight(line[i], line[good + less])) good += less;
    out.push(line[good]);
    i = good;
  }
  return out;
}

/** Points at most this far apart, so that the line follows the globe. */
function dense(line: Vector[], km: number): Vector[] {
  return line.flatMap((p, i) => {
    if (i === 0) return [p];
    const steps = Math.max(1, Math.ceil((angleOf(line[i - 1], p) * EARTH_KM) / km));
    return Array.from({ length: steps }, (_, s) => (s === steps - 1 ? p : onTheWay(line[i - 1], p, (s + 1) / steps)));
  });
}

/** Cuts the corners off, but never far, and hardly at all next to land. */
function round(sea: Sea, line: Vector[], km: number): Vector[] {
  const out = [line[0]];
  for (let i = 1; i < line.length - 1; i++) {
    const cut = (other: Vector, km: number) => onTheWay(line[i], other, Math.min(0.3, km / EARTH_KM / Math.max(1e-9, angleOf(line[i], other))));
    const [before, after] = [cut(line[i - 1], km), cut(line[i + 1], km)];
    if (isClear(sea, before, after)) out.push(before, after);
    else out.push(cut(line[i - 1], km / 5), cut(line[i + 1], km / 5));
  }
  return [...out, line[line.length - 1]];
}

/** Leaves out the points that are less than this far from the line without them (Douglas-Peucker). */
function sparse(line: Vector[], km: number): Vector[] {
  const keep = new Set([0, line.length - 1]);
  const parts: [number, number][] = [[0, line.length - 1]];
  while (parts.length > 0) {
    const [first, last] = parts.pop()!;
    const [a, b] = [line[first], line[last]];
    const [ab, angle] = [[b[0] - a[0], b[1] - a[1], b[2] - a[2]], angleOf(a, b)];
    let [furthest, most] = [0, km / EARTH_KM];
    for (let i = first + 1; i < last; i++) {
      const p = line[i];
      const part = angle < 1e-9 ? 0 : ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / (ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2);
      const away = angleOf(p, onTheWay(a, b, Math.max(0, Math.min(1, part))));
      if (away > most) [furthest, most] = [i, away];
    }
    if (furthest === 0) continue;
    keep.add(furthest);
    parts.push([first, furthest], [furthest, last]);
  }
  return line.filter((_, i) => keep.has(i));
}

const pointOf = ({ lat, lon }: LatLon): Point => [Math.round(lat * 1000) / 1000, Math.round(lon * 1000) / 1000];
const NM = 1.852;
/** In nautical miles, over the globe. */
const lengthOf = (points: readonly Point[]) =>
  points.slice(1).reduce((sum, [lat, lon], i) => sum + angleOf(toVector({ lat: points[i][0], lon: points[i][1] }), toVector({ lat, lon })), 0) * (EARTH_KM / NM);

/** The line to draw along these cells, from place to place. */
function drawn(sea: Sea, way: number[], from: LatLon, to: LatLon): Point[] {
  const tight = pull(sea, dense(pull(sea, way.map((cell) => toVector(middleOf(cell)))), 12).reverse()).reverse();
  // The first and last cell give way to the place itself.
  const line = [toVector(from), ...tight.slice(1, -1), toVector(to)];
  const points = dense(sparse(round(sea, round(sea, line, 15), 6), 0.7), 150).map((p) => pointOf(placeOf(p)));
  return [pointOf(from), ...points.slice(1, -1), pointOf(to)];
}

const middleOf = (cell: number) => fromMercator(((cell % WIDE) + 0.5) / WIDE, (TOP + Math.floor(cell / WIDE) + 0.5) / WIDE);

/** Every way is worked out in one direction, so that there and back are the same line. */
const isTurned = (from: LatLon, to: LatLon) => from.lat > to.lat || (from.lat === to.lat && from.lon > to.lon);

/** A way that can be chosen: the cheapest of all that pass every mass on the same side as it does. */
interface Choice {
  sides: number;
  cost: number;
  way: () => number[];
}

/** From cell to cell, the cheapest first; empty when there is no way. Only ways that are the cheapest to some cell and on from there. */
function choices(sea: Sea, sides: Sides, a: number, b: number, limit: (cost: number) => number): Choice[] {
  const there = reach(sea, sides, a, b, limit);
  if (there.cost === Infinity) return [];
  const back = reach(sea, sides, b, a, limit, there);
  const most = limit(there.cost);
  const found = new Map<number, { cell: number; cost: number }>();
  there.rows.forEach((row, r) => {
    const other = back.rows[r];
    if (!row || !other) return;
    for (let c = 0; c < WIDE; c++) {
      if (!row.done[c] || !other.done[c]) continue;
      const cost = row.cost[c] + other.cost[c];
      if (cost > most) continue;
      const both = sides.joined(row.sides[c], other.sides[c]);
      const best = found.get(both);
      if (!best) found.set(both, { cell: r * WIDE + c, cost });
      else if (cost < best.cost) [best.cell, best.cost] = [r * WIDE + c, cost];
    }
  });
  const usual = there.rows[Math.floor(b / WIDE)]!.sides[b % WIDE];
  found.delete(usual);
  const others = [...found].map(([both, { cell, cost }]): Choice => ({ sides: both, cost, way: () => [...wayTo(there, cell), ...wayTo(back, cell).reverse().slice(1)] }));
  return [{ sides: usual, cost: there.cost, way: () => wayTo(there, b) }, ...others.sort((p, q) => p.cost - q.cost)];
}

/**
 * The ways over water, shortest first: the shortest, and when there is a second one that is hardly longer,
 * that one too. `wide` also gives the other clearly different ones, up to about twice as long. Empty when
 * there is no way at all.
 */
export function findSeaRoutes(sea: Sea, from: LatLon, to: LatLon, wide: boolean): SailedRoute[] {
  if (isTurned(from, to)) return findSeaRoutes(sea, to, from, wide).map(reversedRoute);
  const [a, b] = [nearestWater(sea, from), nearestWater(sea, to)];
  if (a === null || b === null) return [];
  const sides = new Sides(wide ? sea.masses : sea.masses.filter(({ km2 }) => km2 >= LEAST_KM2));
  const [first, ...others] = choices(sea, sides, a, b, wide ? longest : hardly);
  if (!first) return [];

  const taken: { choice: Choice; way: number[]; route: SailedRoute }[] = [];
  const add = (choice: Choice, way: number[]) => {
    const points = drawn(sea, way, from, to);
    taken.push({ choice, way, route: { points, via: [], nm: lengthOf(points) } });
  };
  add(first, first.way());

  // The same second one, wide or not.
  const usual = sides.among(first.sides, LEAST_KM2);
  const second = others.find((other) => sides.among(other.sides, LEAST_KM2) !== usual);
  if (second && second.cost <= hardly(first.cost)) {
    add(second, second.way());
    if (taken[1].route.nm > hardly(taken[0].route.nm)) taken.pop();
  }

  const choose = (offered: Choice[], { km2, limit, detour }: (typeof CHOICES)[number]) => {
    const seen = new Set(taken.map(({ choice }) => sides.among(choice.sides, km2)));
    for (const other of offered) {
      if (taken.length >= MOST_CHOICES || other.cost > limit(first.cost)) return;
      const name = sides.among(other.sides, km2);
      if (seen.has(name)) continue;
      seen.add(name);
      const mine = other.way();
      const next = taken.map(({ choice, way }) => ({ shorter: choice.cost <= other.cost, ...apart(sea, mine, way) })).sort((p, q) => p.own - q.own);
      const [own, times] = [next[0].own / along(sea, mine)[mine.length - 1], next.find(({ shorter }) => shorter)!.detour];
      if (own >= (times > LONG_DETOUR ? LARGE_PART : OWN_PART) && times <= detour) add(other, mine);
    }
  };
  if (wide) {
    for (const kind of CHOICES) choose(others, kind);
    // Past an island as well as around the land: both ways past Zealand after sailing around Skagen.
    if (first.cost <= SHORT_KM) {
      for (const { way } of taken.slice(1)) {
        const middle = way[Math.floor(way.length / 2)];
        const [before, after] = [choices(sea, sides, a, middle, slightly), choices(sea, sides, middle, b, slightly)];
        const both = before.flatMap((p) => after.map((q): Choice => ({ sides: sides.joined(p.sides, q.sides), cost: p.cost + q.cost, way: () => [...p.way(), ...q.way().slice(1)] })));
        choose(both.sort((p, q) => p.cost - q.cost), CHOICES[CHOICES.length - 1]);
      }
    }
  }
  return taken.map(({ route }) => route).sort((p, q) => p.nm - q.nm);
}

/** The shortest way over water; null when there is none. */
function shortest(sea: Sea, from: LatLon, to: LatLon): Point[] | null {
  if (isTurned(from, to)) return shortest(sea, to, from)?.reverse() ?? null;
  const [a, b] = [nearestWater(sea, from), nearestWater(sea, to)];
  if (a === null || b === null) return null;
  const there = reach(sea, new Sides([]), a, b, (cost) => cost);
  return there.cost === Infinity ? null : drawn(sea, wayTo(there, b), from, to);
}

/** The shortest way over water that passes these points in this order, on land the water nearest to them; null when there is none. */
export function findSeaRouteVia(sea: Sea, from: LatLon, to: LatLon, via: readonly Point[]): SailedRoute | null {
  const stops = [from];
  for (const [lat, lon] of via) {
    const cell = nearestWater(sea, { lat, lon });
    if (cell === null) return null;
    const at = cellOf({ lat, lon });
    stops.push(cell === Math.floor(at.y) * WIDE + around(Math.floor(at.x)) ? { lat, lon } : middleOf(cell));
  }
  stops.push(to);
  const points = [pointOf(from)];
  for (let i = 1; i < stops.length; i++) {
    if (distance(stops[i - 1], stops[i]) < 1e-6) continue;
    const leg = shortest(sea, stops[i - 1], stops[i]);
    if (!leg) return null;
    points.push(...leg.slice(1));
  }
  return { points, via: [...via], nm: lengthOf(points) };
}
