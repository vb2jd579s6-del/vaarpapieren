import { beforeAll, describe, expect, it } from "vitest";
import { project, type View } from "./domain/globe";
import type { Port } from "./domain/ports";
import type { VoyageLine } from "./domain/voyageLines";
import type { Point } from "./domain/voyageRoute";
import { drawLineShip, drawnLine, drawVoyageLines, lineAt } from "./drawVoyageLines";

const view: View = { lat: 0, lon: 0, radius: 1000 };
const port = (name: string, [lat, lon]: Point): Port => ({ id: 1, name, otherNames: [], country: "XX", locode: "", lat, lon, size: 1 });
const line = (key: string, points: Point[], more: Partial<VoyageLine> = {}): VoyageLine => ({
  key, points, from: port("A", points[0]), to: port("B", points[points.length - 1]), nm: 100, voyages: [], sailed: 1, open: false, both: false, ...more,
});
/** Along the equator from west to east, or back: straight through the middle of the view. */
const east: Point[] = Array.from({ length: 21 }, (_, i): Point => [0, i - 10]);
const west = [...east].reverse();

/** Remembers what was drawn: per path its points, and how it was stroked. */
class Pen {
  spots: [number, number][] = [];
  moveTo = (x: number, y: number) => void this.spots.push([x, y]);
  lineTo = this.moveTo;
  quadraticCurveTo = (_a: number, _b: number, x: number, y: number) => void this.spots.push([x, y]);
  closePath = () => {};
}
class Context extends Pen {
  canvas = { width: 1200, height: 800 };
  globalAlpha = 1;
  lineWidth = 1;
  strokeStyle = "";
  private dashes: number[] = [];
  strokes: { spots: [number, number][]; width: number; dashes: number[]; alpha: number }[] = [];
  beginPath = () => void (this.spots = []);
  setLineDash = (dashes: number[]) => void (this.dashes = dashes);
  stroke = (path: Pen = this) => void this.strokes.push({ spots: path.spots, width: this.lineWidth, dashes: this.dashes, alpha: this.globalAlpha });
  fill = () => {};
  save = () => {};
  restore = () => {};
}
const drawing = (draw: (ctx: CanvasRenderingContext2D) => void) => {
  const ctx = new Context();
  draw(ctx as unknown as CanvasRenderingContext2D);
  return ctx.strokes;
};
beforeAll(() => void Object.assign(globalThis, { Path2D: Pen }));

describe("a line ready to draw", () => {
  it("gets thicker with each voyage that has arrived, up to a limit", () => {
    const width = (sailed: number) => drawnLine(line("a", east, { sailed })).width;
    expect(width(0)).toBe(1.5);
    expect(width(1)).toBe(1.5);
    expect(width(2)).toBeGreaterThan(width(1));
    expect(width(3)).toBeGreaterThan(width(2));
    expect(width(100)).toBe(5);
  });

  it("is dashed when open, light when nothing has arrived and aside when also sailed back", () => {
    expect(drawnLine(line("a", east))).toMatchObject({ key: "a", dashed: false, light: false, aside: false });
    expect(drawnLine(line("a", east, { open: true, sailed: 0, both: true }))).toMatchObject({ dashed: true, light: true, aside: true });
  });

  it("has its arrows at 35% and 70% of the length", () => {
    const { arrows, points } = drawnLine(line("a", east));
    expect(points).toHaveLength(east.length);
    expect(arrows.map(({ at }) => (Math.asin(at[0]) * 180) / Math.PI)).toEqual([expect.closeTo(-3, 3), expect.closeTo(4, 3)]);
  });
});

describe("drawing the lines", () => {
  it("dashes the line with its edge, but not the arrows", () => {
    const [edge, arrows, course] = drawing((ctx) => drawVoyageLines(ctx, [drawnLine(line("a", east, { open: true }))], null, view));
    expect(edge.dashes.length).toBeGreaterThan(0);
    expect(edge.width).toBeGreaterThan(course.width);
    expect(course.dashes).toEqual(edge.dashes);
    expect(arrows.dashes).toEqual([]);
    expect(arrows.spots).toHaveLength(8);
  });

  it("draws the part that possible routes share only once", () => {
    const around: Point[] = [...east.slice(0, 11), [3, 2], [3, 8], [0, 10]];
    const lines = [drawnLine(line("a", around, { open: true })), drawnLine(line("b", east, { open: true }))];
    const strokes = drawing((ctx) => drawVoyageLines(ctx, lines, null, view));
    // Up to where it leaves the other one, at 0, and again from the end.
    expect(strokes[3].spots).toHaveLength(east.length);
    expect(Math.min(...strokes[0].spots.map(([x]) => x))).toBeGreaterThan(-1);
    expect(strokes[0].spots.some(([, y]) => y < -50)).toBe(true);
    // Its first arrow would be on the shared part.
    expect(strokes[1].spots).toHaveLength(4);
  });

  it("leaves the arrows out of a short line", () => {
    expect(drawing((ctx) => drawVoyageLines(ctx, [drawnLine(line("a", [[0, 0], [0, 1]]))], null, view))[1].spots).toEqual([]);
  });

  it("draws the strong lines last and at full strength, the rest faded, and light ones more see-through", () => {
    const lines = [drawnLine(line("strong", east, { sailed: 3 })), drawnLine(line("other", east)), drawnLine(line("light", east, { sailed: 0 }))];
    const alphas = (strong: Set<string> | null) => drawing((ctx) => drawVoyageLines(ctx, lines, strong, view)).filter((_, i) => i % 3 === 0).map((s) => s.alpha);
    const [other, light, strong] = alphas(new Set(["strong"]));
    expect(strong).toBe(1);
    expect(other).toBeLessThan(0.5);
    expect(light).toBeLessThan(other);
    const [thin, lightOne, thick] = alphas(null);
    expect(thin).toBe(thick);
    expect(lightOne).toBeLessThan(thin);
  });

  it("keeps two thick lines there and back clear of each other, each to starboard", () => {
    const strokes = drawing((ctx) => drawVoyageLines(ctx, [drawnLine(line("there", east, { both: true, sailed: 9 })), drawnLine(line("back", west, { both: true, sailed: 9 }))], null, view));
    const middle = (stroke: (typeof strokes)[number]) => stroke.spots.filter(([x]) => Math.abs(x) < 100).map(([, y]) => y);
    // Down is south: to starboard when going east.
    expect(Math.min(...middle(strokes[0]))).toBeGreaterThan(strokes[0].width / 2);
    expect(Math.max(...middle(strokes[3]))).toBeLessThan(-strokes[3].width / 2);
  });

  it("is fully aside close to the port, also when the first piece is long", () => {
    const [{ spots }] = drawing((ctx) => drawVoyageLines(ctx, [drawnLine(line("a", [[0, -30], [0, 30]], { both: true, sailed: 9 }))], null, view));
    expect(spots[0]).toEqual([expect.closeTo(-500), expect.closeTo(0)]);
    expect(spots).toHaveLength(4);
    expect(spots[1][0]).toBeLessThan(-480);
    expect(spots[1][1]).toBeCloseTo(5.25);
  });

  it("leaves out the far side", () => {
    const [{ spots }] = drawing((ctx) => drawVoyageLines(ctx, [drawnLine(line("a", [[0, 60], [0, 80], [0, 100], [0, 120]]))], null, view));
    expect(spots).toHaveLength(2);
    expect(drawing((ctx) => drawVoyageLines(ctx, [drawnLine(line("a", [[0, 170], [0, 180]]))], null, view))[0].spots).toEqual([]);
  });
});

describe("the line under the pointer", () => {
  const north: Point[] = [[1, -10], [1, 10]];

  it("is found on the line and a few pixels next to it, not further away or past its end", () => {
    const lines = [drawnLine(line("a", east))];
    expect(lineAt(lines, view, 33, 0)).toBe("a");
    expect(lineAt(lines, view, 33, 6)).toBe("a");
    expect(lineAt(lines, view, 33, 12)).toBeNull();
    expect(lineAt(lines, view, 190, 0)).toBeNull();
    expect(lineAt([], view, 0, 0)).toBeNull();
  });

  it("is the nearest of two", () => {
    const lines = [drawnLine(line("equator", east)), drawnLine(line("north", north))];
    // One degree is over 17 pixels here, so closer by both are within reach.
    const small = { ...view, radius: 400 };
    expect(lineAt(lines, small, 0, -2)).toBe("equator");
    expect(lineAt(lines, small, 0, -5)).toBe("north");
    expect(lineAt([...lines].reverse(), small, 0, -5)).toBe("north");
  });

  it("is not one on the far side", () => {
    const lines = [drawnLine(line("a", east))];
    expect(lineAt(lines, { ...view, lon: 180 }, 0, 0)).toBeNull();
  });

  it("is the one on that side when it was sailed there and back", () => {
    const lines = [drawnLine(line("there", east, { both: true })), drawnLine(line("back", west, { both: true }))];
    expect(lineAt(lines, view, 0, 1)).toBe("there");
    expect(lineAt(lines, view, 0, -1)).toBe("back");
    // Beyond reach of the line itself, but not of the line as it is drawn.
    expect(lineAt([lines[0]], view, 0, 9)).toBe("there");
    expect(lineAt([lines[0]], view, 0, -9)).toBeNull();
  });
});

describe("the ship on a line", () => {
  const shipOn = (points: Point[], part: number, more: Partial<VoyageLine> = {}, from = view) => {
    const strokes = drawing((ctx) => drawLineShip(ctx, drawnLine(line("a", points, more)), part, from));
    if (strokes.length === 0) return null;
    const { spots } = strokes[0];
    const middle = (k: 0 | 1) => (Math.min(...spots.map((s) => s[k])) + Math.max(...spots.map((s) => s[k]))) / 2;
    return { bow: spots[0], middle: [middle(0), middle(1)] };
  };

  it("lies on the line at that part of its length, with its bow in the direction sailed", () => {
    const { x, y } = project(view, { lat: 0, lon: 5 });
    const there = shipOn(east, 0.75)!;
    expect(there.middle).toEqual([expect.closeTo(x, 0), expect.closeTo(y, 0)]);
    expect(there.bow[0]).toBeCloseTo(there.middle[0] + 8);
    const back = shipOn(west, 0.25)!;
    expect(back.middle[0]).toBeCloseTo(x, 0);
    expect(back.bow[0]).toBeCloseTo(back.middle[0] - 8);
  });

  it("lies in the port at the start and at the end", () => {
    expect(shipOn(east, 0)!.middle[0]).toBeCloseTo(project(view, { lat: 0, lon: -10 }).x, 0);
    expect(shipOn(east, 1)!.middle[0]).toBeCloseTo(project(view, { lat: 0, lon: 10 }).x, 0);
  });

  it("is kept aside with its line", () => {
    expect(shipOn(east, 0.5, { both: true })!.middle[1]).toBeCloseTo(3.5);
    expect(shipOn(west, 0.5, { both: true })!.middle[1]).toBeCloseTo(-3.5);
  });

  it("is not drawn on the far side", () => {
    expect(shipOn(east, 0.5, {}, { ...view, lon: 180 })).toBeNull();
  });
});
