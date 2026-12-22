import { describe, expect, it } from "vitest";
import { distance, toVector, type LatLon, type Vector } from "./globe";
import { pointAt, straightLine } from "./routes";

const placeOf = ([x, y, z]: Vector): LatLon => ({ lat: (Math.asin(y) * 180) / Math.PI, lon: (Math.atan2(x, z) * 180) / Math.PI });

describe("lines over the globe", () => {
  it("falls back on a straight line from port to port", () => {
    const east = { lat: 0, lon: 40 };
    const line = straightLine({ lat: 0, lon: 0 }, east);
    expect(line.map(placeOf).every((p) => Math.abs(p.lat) < 1e-6)).toBe(true);
    expect(distance(placeOf(line[line.length - 1]), east)).toBeLessThan(1e-6);
  });

  it("finds a point at part of the length", () => {
    const line = straightLine({ lat: 0, lon: 0 }, { lat: 0, lon: 100 });
    expect(placeOf(pointAt(line, 0.35).at).lon).toBeCloseTo(35, 1);
    expect(placeOf(pointAt(line, 0.7).at).lon).toBeCloseTo(70, 1);
    expect(pointAt(line, 0).at).toEqual(toVector({ lat: 0, lon: 0 }));
  });
});
