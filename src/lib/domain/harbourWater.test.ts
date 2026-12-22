import { describe, expect, it } from "vitest";
import { distance, type LatLon } from "./globe";
import { findHarbourWater, rasterize, thin, type TileSource } from "./harbourWater";
import { tileKey } from "./portMap";

const KM = 6371;
/** A made-up coast on the equator. In tiles of zoom 12, counted from longitude 0: about 9.8 km each. */
const T = 360 / 4096;
const at = (x: number, y: number): LatLon => ({ lat: -y * T, lon: x * T });
type Box = [left: number, top: number, right: number, bottom: number];
/** Sea in the west, a river to it, a lock and a dock on the river, and a lake without a way out. */
const WATER: Box[] = [[-60, -60, -3, 60], [-3, 0.45, 6, 0.52], [0.3, 0.3, 0.4, 0.435], [8, 8, 8.5, 8.5]];
const INDUSTRY: Box[] = [[0, 0.52, 1.2, 0.6], [1.35, 0.4, 1.5, 0.45], [4, 0.52, 4.4, 0.6]];

const varint = (n: number): number[] => (n < 128 ? [n] : [(n % 128) + 128, ...varint(Math.floor(n / 128))]);
const field = (id: number, wire: number, body: number[]) => [...varint(id * 8 + wire), ...body];
const part = (id: number, body: number[]) => field(id, 2, [...varint(body.length), ...body]);
const text = (id: number, value: string) => part(id, [...new TextEncoder().encode(value)]);
const zig = (n: number) => varint(n < 0 ? -2 * n - 1 : 2 * n);

/** A layer of boxes, as far as they are in this tile. */
function layer(name: string, kind: string, boxes: Box[], z: number, x: number, y: number): number[] {
  const scale = 2 ** (12 - z);
  const [tx, ty] = [(x - 2 ** (z - 1)) * scale, (y - 2 ** (z - 1)) * scale];
  const units = (value: number, from: number) => Math.round(Math.max(-0.02, Math.min(1.02, (value - from) / scale)) * 4096);
  const features = boxes.flatMap(([l, t, r, b]) => {
    const [x1, y1, x2, y2] = [units(l, tx), units(t, ty), units(r, tx), units(b, ty)];
    if (x1 >= x2 || y1 >= y2) return [];
    const shape = [9, ...zig(x1), ...zig(y1), 26, ...zig(x2 - x1), ...zig(0), ...zig(0), ...zig(y2 - y1), ...zig(x1 - x2), ...zig(0), 15];
    return part(2, [...part(2, [0, 0]), ...field(3, 0, [3]), ...part(4, shape)]);
  });
  return part(3, [...text(1, name), ...features, ...text(3, "class"), ...part(4, text(1, kind)), ...field(5, 0, varint(4096))]);
}

const source: TileSource = (tiles) =>
  Promise.resolve(new Map(tiles.map((t) => [tileKey(t), new Uint8Array([...layer("water", "river", WATER, t.z, t.x, t.y), ...layer("landuse", "industrial", INDUSTRY, t.z, t.x, t.y)])])));

const kmTo = (place: LatLon, points: LatLon[]) => Math.min(...points.map((p) => distance(place, p))) * KM;

describe("water of a port", () => {
  const port = at(0.35, 0.28);

  it("runs along the quays, over a short gap, and stops where they stop", async () => {
    const { harbour, fairway } = await findHarbourWater(port, source, false);
    expect(fairway).toBeNull();
    expect(kmTo(at(0.35, 0.35), harbour)).toBeLessThan(1.1); // the dock, behind its lock
    expect(kmTo(at(1.4, 0.48), harbour)).toBeLessThan(1.1); // past the gap
    expect(kmTo(at(4.2, 0.48), harbour)).toBeGreaterThan(15); // another port
    expect(kmTo(at(-3.5, 0.48), harbour)).toBeGreaterThan(15); // the sea
  });
  it("goes on to the open sea when asked, all the way without a gap", async () => {
    const { harbour, fairway } = await findHarbourWater(port, source, true);
    const all = [...harbour, ...fairway!];
    for (let x = -4; x < 0.35; x += 0.1) expect(kmTo(at(x, 0.485), all)).toBeLessThan(1.6);
    const west = Math.min(...fairway!.map((p) => p.lon));
    expect(west / T).toBeLessThan(-4);
    expect(west / T).toBeGreaterThan(-7);
    expect(kmTo(at(3, 0.485), fairway!)).toBeGreaterThan(15); // not up the river
  });
  it("has no way to sea from a lake, and is just the place itself without water", async () => {
    const lake = await findHarbourWater(at(8.25, 8.25), source, true);
    expect(lake.fairway).toBeNull();
    expect(lake.harbour.length).toBeGreaterThan(5);
    expect(await findHarbourWater(at(20, 20), source, true)).toEqual({ harbour: [at(20, 20)], fairway: null });
  });
});

describe("helpers", () => {
  it("fill a polygon with a hole in it", () => {
    const parts = [[0, 0, 4096, 0, 4096, 4096, 0, 4096], [1024, 1024, 1024, 3072, 3072, 3072, 3072, 1024]];
    expect([...rasterize([{ type: "polygon", properties: {}, parts }], 4)]).toEqual([1, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 1, 1, 1]);
  });
  it("leave out points without leaving a gap", () => {
    for (const lat of [0, 53, 78]) {
      const places = Array.from({ length: 400 }, (_, i) => ({ lat: lat + Math.floor(i / 20) * 0.003, lon: 5 + (i % 20) * 0.006 }));
      const kept = thin(places, 1);
      expect(kept.length).toBeLessThan(places.length / 2);
      for (const place of places) expect(kmTo(place, kept)).toBeLessThanOrEqual(1.0001);
    }
  });
});
