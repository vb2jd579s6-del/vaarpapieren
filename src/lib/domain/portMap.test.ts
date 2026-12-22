import { describe, expect, it } from "vitest";
import rows from "../../assets/ports.json";
import { between, distance, dragBy, limitView, MAP_REACH, MAX_RADIUS, maxRadius, mercator, PORT_RADIUS, project, zoomAt, type LatLon, type View } from "./globe";
import { areaView, closeView, flatPoint, flatten, mapId, mapTiles, nearestTo, readArea, tileKey, tilesInView, unpackTiles, writeArea } from "./portMap";
import { portFrom, type PortRow } from "./ports";

const size = { width: 1200, height: 700 };
const singapore = { lat: 1.264, lon: 103.84 };
const alone = (port: LatLon) => mapTiles(port, { harbour: [port], fairway: null });

describe("tiles of a port", () => {
  it("stay within what OpenFreeMap allows at a time, for every port in the list", () => {
    const counts = (rows as unknown as PortRow[]).map((row) => alone(portFrom(row)).length);
    expect(Math.max(...counts)).toBeLessThan(3000);
    expect(Math.min(...counts)).toBeGreaterThan(10);
  });
  it("are each asked for once, with whole numbers, across the date line too", () => {
    for (const place of [singapore, { lat: -16.8, lon: 179.99 }, { lat: 78.2, lon: 15.6 }]) {
      const tiles = alone(place);
      expect(new Set(tiles.map(tileKey)).size).toBe(tiles.length);
      for (const { z, x, y } of tiles) expect(x >= 0 && y >= 0 && x < 2 ** z && y < 2 ** z).toBe(true);
    }
    expect(new Set(alone({ lat: -16.8, lon: 179.99 }).filter((t) => t.z === 5).map((t) => t.x))).toEqual(new Set([31, 0]));
  });
  it("follow the water: fine at the quays, coarser along the way to sea, and not too many", () => {
    const row = (from: number, to: number): LatLon[] => Array.from({ length: Math.round((to - from) * 60) }, (_, i) => ({ lat: 51.9, lon: from + i / 60 }));
    const port = { lat: 51.9, lon: 4.5 };
    const area = { harbour: row(4, 4.6), fairway: row(2, 4) };
    const tiles = mapTiles(port, area);
    const has = (z: number, place: LatLon) => tiles.some((t) => t.z === z && t.x === Math.floor(mercator(place).x * 2 ** z) && t.y === Math.floor(mercator(place).y * 2 ** z));
    expect([has(14, port), has(13, { lat: 51.93, lon: 4.1 }), has(13, { lat: 51.9, lon: 2.1 })]).toEqual([true, true, true]);
    expect([has(14, { lat: 51.9, lon: 2.1 }), has(13, { lat: 52, lon: 4.1 })]).toEqual([false, false]);
    expect(tiles.filter((t) => t.z === 14).length).toBeLessThanOrEqual(160);
    expect(tiles.length).toBeLessThan(1000);
  });
  it("keep what they cover, and refuse something else", () => {
    const area = { harbour: [{ lat: 51.9, lon: 4.5 }], fairway: [{ lat: 52, lon: 4 }] };
    expect(readArea(writeArea(area))).toEqual(area);
    expect(readArea(writeArea({ ...area, fairway: null }))).toEqual({ ...area, fairway: null });
    for (const bad of ["", "{}", '{"harbour":[]}', '{"harbour":[[1,"2"]]}']) expect(readArea(bad)).toBeNull();
  });
  it("are read back from one piece", () => {
    const bytes = new Uint8Array(4 + 32 + 3);
    const view = new DataView(bytes.buffer);
    [2, 14, 3, 7, 2, 5, 1, 2, 1].forEach((n, i) => view.setUint32(i * 4, n, true));
    bytes.set([8, 9, 10], 36);
    expect(unpackTiles(bytes.buffer)).toEqual(new Map([["14-3-7", new Uint8Array([8, 9])], ["5-1-2", new Uint8Array([10])]]));
  });
  it("have a name that is safe as a file name", () => {
    expect(mapId({ lat: -4.05, lon: 39.63 })).toBe("-40500_396300");
  });
});

describe("map on the globe", () => {
  it("lies where the globe has it", () => {
    for (const port of [singapore, { lat: 60, lon: -179.99 }]) {
      for (const view of [closeView(port, size), { lat: port.lat + 2, lon: port.lon - 1, radius: 7000 }]) {
        const flat = flatten(view, nearestTo(view, [port]));
        for (const [north, east] of [[0, 0], [0.02, 0.03], [-0.03, 0.01]]) {
          const place = { lat: port.lat + north, lon: port.lon + east };
          const { x, y } = mercator(place);
          const [on, expected] = [flatPoint(flat, x, y), project(view, place)];
          expect(Math.hypot(on.x - expected.x, on.y - expected.y)).toBeLessThan(0.5);
        }
      }
    }
  });
  it("uses a coarser tile where the fine one is missing, and only what is in the window", () => {
    const flat = flatten(closeView(singapore, size), singapore);
    const all = tilesInView(flat, size, () => true);
    expect(all.length).toBeGreaterThan(0);
    expect(all.length).toBeLessThanOrEqual(16);
    expect(all.every((t) => t.z === flat.zoom)).toBe(true);
    const missing = tileKey(all[0]);
    const some = tilesInView(flat, size, (key) => key !== missing);
    expect(some[0]).toEqual({ z: all[0].z - 1, x: all[0].x >> 1, y: all[0].y >> 1 });
    expect(tilesInView(flat, size, () => false)).toEqual([]);
  });
});

describe("view of the whole way", () => {
  it("shows every place, across the date line too", () => {
    for (const places of [[{ lat: 53.7, lon: -0.9 }, { lat: 53.55, lon: 0.3 }], [{ lat: -17, lon: 179.8 }, { lat: -16.5, lon: -179.9 }]]) {
      const view = areaView(places, size);
      for (const place of places) {
        const at = project(view, place);
        expect(Math.abs(at.x) < size.width / 2 && Math.abs(at.y) < size.height / 2).toBe(true);
      }
      expect(limitView(view, size, places).radius).toBeGreaterThan(MAX_RADIUS);
    }
  });
});

describe("zooming in on a port", () => {
  const far: View = { lat: 30, lon: 60, radius: 3000 };
  it("goes further than the satellite image only near a port with a map", () => {
    expect(maxRadius(singapore, size, [])).toBe(MAX_RADIUS);
    expect(maxRadius(singapore, size, [singapore])).toBe(PORT_RADIUS);
    expect(limitView({ ...far, radius: 1e6 }, size, [singapore]).radius).toBe(MAX_RADIUS);
  });
  it("reaches the port under the cursor, which stays there", () => {
    let view: View = { lat: 0, lon: 101, radius: 3000 };
    const start = project(view, singapore);
    for (let i = 0; i < 40; i++) view = zoomAt(view, 1.3, start.x, start.y, size, [singapore]);
    expect(view.radius).toBe(PORT_RADIUS);
    expect(Math.hypot(project(view, singapore).x - start.x, project(view, singapore).y - start.y)).toBeLessThan(2);
  });
  it("does not lose the port when dragging, and does not zoom out by itself", () => {
    let view = closeView(singapore, size);
    const { radius } = view;
    for (let i = 0; i < 200; i++) view = dragBy(view, 60, 25, size, [singapore]);
    expect(view.radius).toBe(radius);
    expect(distance(view, singapore)).toBeLessThanOrEqual(MAP_REACH);
    expect(distance(view, singapore)).toBeGreaterThan(MAP_REACH * 0.5);
  });
  it("flies straight at the port", () => {
    const from: View = { lat: 10, lon: 95, radius: 1900 };
    const offsets = [0, 0.25, 0.5, 0.75, 1].map((p) => {
      const at = project(between(from, closeView(singapore, size), p), singapore);
      return Math.hypot(at.x, at.y);
    });
    for (let i = 1; i < offsets.length; i++) expect(offsets[i]).toBeLessThan(offsets[i - 1] + 1);
    expect(offsets[4]).toBeCloseTo(0);
  });
});
