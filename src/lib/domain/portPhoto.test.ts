import { describe, expect, it } from "vitest";
import { distance, fromMercator } from "./globe";
import { tileKey, type Tile } from "./portMap";
import { fitTiles, PHOTO_KINDS, photoSource, photoStrength, photoTiles, readPhotoArea, samplePhoto, shoreline, writePhotoArea, type PhotoArea } from "./portPhoto";

const port = { lat: 53.18, lon: 5.41 };
const area = (source: PhotoArea["source"], fairway: PhotoArea["fairway"] = null): PhotoArea => ({ harbour: [port], fairway, source });
const everywhere = () => true;
const kmFrom = ({ z, x, y }: Tile) => distance(port, fromMercator((x + 0.5) / 2 ** z, (y + 0.5) / 2 ** z)) * 6371;
const zooms = (tiles: Tile[]) => [...new Set(tiles.map((t) => t.z))].sort((a, b) => a - b);

/** A map tile with one square of water, from `from` to `to` in units of 4096. */
function waterTile(from: number, to: number): Uint8Array {
  const varint = (n: number): number[] => (n < 128 ? [n] : [(n & 127) | 128, ...varint(n >>> 7)]);
  const field = (id: number, body: number[]) => [...varint((id << 3) | 2), ...varint(body.length), ...body];
  const zigzag = (n: number) => (n << 1) ^ (n >> 31);
  const size = to - from;
  const geometry = [9, zigzag(from), zigzag(from), 26, zigzag(size), 0, 0, zigzag(size), zigzag(-size), 0, 15].flatMap(varint);
  const feature = [...varint(3 << 3), 3, ...field(4, geometry)];
  return new Uint8Array(field(3, [...varint(15 << 3), 2, ...field(1, [..."water"].map((c) => c.charCodeAt(0))), ...field(2, feature), ...varint(5 << 3), ...varint(4096)]));
}

describe("the photo of a port", () => {
  it("comes from PDOK in the Netherlands and from EOX elsewhere", () => {
    expect(photoSource("NL")).toBe("pdok");
    for (const country of ["BE", "DE", "GB", "BQ"]) expect(photoSource(country)).toBe("eox");
  });

  it("gives way to the drawn map where it would be a blur", () => {
    expect([20, 5, 4, 3, 1].map((metres) => photoStrength("eox", metres))).toEqual([1, 1, 0.5, 0, 0]);
    expect(photoStrength("pdok", 0.2)).toBe(1);
  });

  it("keeps what it covers, with its source", () => {
    const saved = area("pdok", [{ lat: 53.2, lon: 5.3 }]);
    expect(readPhotoArea(writePhotoArea(saved))).toEqual(saved);
    expect(readPhotoArea('{"harbour":[[1,2]],"fairway":null}')).toBeNull();
    expect(readPhotoArea('{"harbour":[[1,2]],"fairway":null,"source":"google"}')).toBeNull();
    expect(readPhotoArea("no json")).toBeNull();
  });

  it("stays within the strip and the zoom levels of its source", () => {
    const sharp = photoTiles(port, area("pdok"), everywhere);
    expect(zooms(sharp)).toEqual([11, 12, 13, 14, 15, 16, 17, 18]);
    // A tile that touches the strip has its middle at most half a diagonal further.
    for (const tile of sharp.filter((t) => t.z === 16)) expect(kmFrom(tile)).toBeLessThan(1 + 0.27);
    expect(zooms(photoTiles(port, area("eox"), everywhere))).toEqual([10, 11, 12, 13, 14]);
  });

  it("is only sharpest at the water's edge", () => {
    const none = photoTiles(port, area("pdok"), () => false);
    expect(zooms(none)).toEqual([11, 12, 13, 14, 15, 16]);
  });

  it("follows the way to the sea, but less sharp than the quays", () => {
    const far = { lat: 53.18, lon: 5.0 };
    const tiles = photoTiles(port, area("pdok", [far]), everywhere);
    const there = tiles.filter((t) => kmFrom(t) > 20);
    expect(zooms(there)).toContain(PHOTO_KINDS.pdok.fairwayZoom);
    expect(Math.max(...there.map((t) => t.z))).toBe(16);
  });

  it("leaves out the sharp tiles far from the port when it gets too large", () => {
    const harbour = Array.from({ length: 20 }, (_, i) => ({ lat: 53.18, lon: 5.41 + i * 0.015 }));
    const all = photoTiles(port, { harbour, fairway: null, source: "pdok" }, everywhere);
    const known = new Map(samplePhoto(all).map((t) => [tileKey(t), 20_000]));
    const { tiles, bytes } = fitTiles(all, known);
    expect(bytes).toBeLessThanOrEqual(57_000_000);
    expect(tiles.length).toBeLessThan(all.length);
    const reach = (z: number) => Math.max(...tiles.filter((t) => t.z === z).map(kmFrom));
    expect(reach(18)).toBeLessThan(reach(17));
    expect(reach(17)).toBeLessThan(reach(16));
    // A small port fits as a whole.
    const small = photoTiles(port, area("pdok"), everywhere);
    expect(fitTiles(small, known).tiles).toEqual(small);
  });
});

describe("the water's edge", () => {
  // The middle half of this tile is water.
  const map = new Map([["14-100-200", waterTile(1024, 3072)]]);
  const isShore = shoreline((key) => map.get(key));
  const at = (x: number, y: number): Tile => ({ z: 18, x: 1600 + x, y: 3200 + y });

  it("is where water and land meet, with a tile on both sides", () => {
    expect(isShore(at(4, 8))).toBe(true);
    expect(isShore(at(3, 8))).toBe(true);
    expect(isShore(at(1, 8))).toBe(false); // inland
    expect(isShore(at(8, 8))).toBe(false); // open water
  });
  it("is nowhere without a map", () => {
    expect(isShore({ z: 18, x: 5, y: 5 })).toBe(false);
  });
  it("uses a coarser map tile where that is all there is", () => {
    const coarse = shoreline((key) => (key === "13-50-100" ? map.get("14-100-200") : undefined));
    expect(coarse({ z: 18, x: 1608, y: 3216 })).toBe(true);
  });
});
