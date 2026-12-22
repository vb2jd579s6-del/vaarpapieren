import { describe, expect, it } from "vitest";
import { withoutPoint, withPoint } from "./routePoints";
import type { Point } from "./voyageRoute";

const west = { lat: 50, lon: 0 };
const east = { lat: 50, lon: 20 };

describe("points on a route", () => {
  it("puts a point between the ones it lies between, whatever the order of clicking", () => {
    let via: Point[] = [];
    for (const lon of [10, 15, 5, 12]) via = withPoint(west, east, via, [51, lon]);
    expect(via.map(([, lon]) => lon)).toEqual([5, 10, 12, 15]);
    via = [];
    for (const lon of [10, 15, 5, 12]) via = withPoint(east, west, via, [51, lon]);
    expect(via.map(([, lon]) => lon)).toEqual([15, 12, 10, 5]);
  });

  it("keeps a way around in its order", () => {
    // Up in the west, over the top, down in the east.
    const via: Point[] = [[58, 0], [58, 20]];
    expect(withPoint(west, east, via, [59, 10])).toEqual([[58, 0], [59, 10], [58, 20]]);
    expect(withPoint(west, east, via, [54, 21])).toEqual([[58, 0], [58, 20], [54, 21]]);
    expect(withPoint(west, east, via, [54, -1])).toEqual([[54, -1], [58, 0], [58, 20]]);
  });

  it("knows the short way across the date line", () => {
    const [japan, california] = [{ lat: 35, lon: 141 }, { lat: 35, lon: -122 }];
    expect(withPoint(japan, california, [[45, 175]], [45, -170])).toEqual([[45, 175], [45, -170]]);
    expect(withPoint(japan, california, [[45, -170]], [45, 175])).toEqual([[45, 175], [45, -170]]);
  });

  it("rounds as routes are stored, and leaves out a second click on the same place", () => {
    const via = withPoint(west, east, [], [51.23456, 9.87654]);
    expect(via).toEqual([[51.235, 9.877]]);
    expect(withPoint(west, east, via, [51.2349, 9.8768])).toEqual(via);
  });

  it("takes a point away", () => {
    const via: Point[] = [[51, 5], [51, 10]];
    expect(withoutPoint(via, [51, 5])).toEqual([[51, 10]]);
    expect(withoutPoint(via, [52, 5])).toEqual(via);
    expect(via).toHaveLength(2);
  });
});
