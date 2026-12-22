import { describe, expect, it } from "vitest";
import { readTile } from "./vectorTile";

const varint = (n: number): number[] => (n < 128 ? [n] : [(n % 128) + 128, ...varint(Math.floor(n / 128))]);
const field = (id: number, wire: number, body: number[]) => [...varint(id * 8 + wire), ...body];
const part = (id: number, body: number[]) => field(id, 2, [...varint(body.length), ...body]);
const text = (id: number, value: string) => part(id, [...new TextEncoder().encode(value)]);
const zig = (n: number) => varint(n < 0 ? -2 * n - 1 : 2 * n);
const feature = (type: number, tags: number[], geometry: number[]) => part(2, [...part(2, tags), ...field(3, 0, [type]), ...part(4, geometry)]);

describe("map tile", () => {
  // Two basins in one feature, in a layer of 2048 units, and a layer that is not wanted.
  const basins = [...varint(9), ...zig(10), ...zig(20), ...varint(18), ...zig(30), ...zig(0), ...zig(0), ...zig(-40), 15, ...varint(9), ...zig(100), ...zig(300), ...varint(10), ...zig(-1), ...zig(-1), 15];
  const water = part(3, [
    ...text(1, "water"), ...feature(3, [0, 0, 1, 1, 2, 2], basins),
    ...text(3, "class"), ...text(3, "rank"), ...text(3, "id"),
    ...part(4, text(1, "dök")), ...part(4, field(6, 0, zig(-3))), ...part(4, field(4, 0, varint(2 ** 40 + 5))),
    ...field(5, 0, varint(2048)), ...field(15, 0, [2]),
  ]);
  const other = part(3, [...text(1, "poi"), ...feature(1, [], [9, 2, 2])]);

  it("reads shapes and properties, in units of 4096", () => {
    const layers = readTile(new Uint8Array([...other, ...water]), new Set(["water"]));
    expect([...layers.keys()]).toEqual(["water"]);
    expect(layers.get("water")).toEqual([
      { type: "polygon", properties: { class: "dök", rank: -3, id: 2 ** 40 + 5 }, parts: [[20, 40, 80, 40, 80, -40], [280, 560, 278, 558]] },
    ]);
  });
  it("takes an empty tile as a map without anything on it, and refuses a broken one", () => {
    expect(readTile(new Uint8Array(), new Set(["water"])).size).toBe(0);
    expect(() => readTile(new Uint8Array(water.slice(0, 30)), new Set(["water"]))).toThrow();
  });
});
