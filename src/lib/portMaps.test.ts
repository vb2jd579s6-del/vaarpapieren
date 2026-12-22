import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Tile } from "./domain/portMap";

const calls: string[] = [];
const sources: string[] = [];
/** Of the tiles of a photo. */
let tileSize = 10_000;
let sent = 0;
/** What each request for tiles takes, in bytes; and whether it is still waiting for an answer. */
let cost = 0;
let hold: Promise<void> | null = null;

vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage: (message: [number, number]) => void = () => {};
  },
  invoke: async (command: string, args: { id: string; source: string; photo: boolean; tiles: [number, number, number][]; progress: { onmessage: (m: [number, number]) => void } }) => {
    calls.push(command);
    if (command === "cancel_port_map") sent = 0;
    if (command === "save_port_map") return 1234;
    if (command === "read_port_map") return new ArrayBuffer(4);
    if (command === "fetch_map_tiles") sources.push(args.source);
    if (command !== "fetch_map_tiles") return null;
    if (hold) await hold;
    sent += cost;
    args.progress.onmessage([args.tiles.length, sent]);
    if (args.source === "map") return new ArrayBuffer(4);
    // As pack in port_map.rs: every tile with this many bytes.
    const view = new DataView(new ArrayBuffer(4 + args.tiles.length * (16 + tileSize)));
    view.setUint32(0, args.tiles.length, true);
    args.tiles.forEach((tile, i) => [...tile, tileSize].forEach((n, k) => view.setUint32(4 + i * 16 + k * 4, n, true)));
    return view.buffer;
  },
}));
vi.mock("./domain/harbourWater", async (original) => ({
  ...(await original<typeof import("./domain/harbourWater")>()),
  findHarbourWater: async (port: { lat: number; lon: number }, source: (tiles: Tile[]) => Promise<unknown>) => {
    for (let i = 0; i < 4; i++) await source([{ z: 12, x: i, y: 0 }]);
    return { harbour: [port], fairway: null };
  },
}));

const { answerQuestion, downloadPlan, leavePortMaps, photoPlan, planPortMap, planPortPhoto, portMaps, removePortMap, removePortPhoto, stopPortMap } = await import("./portMaps");
const place = { lat: 51.45, lon: 6.76 };
const id = "514500_67600";
const until = (ready: () => boolean) => vi.waitFor(() => expect(ready()).toBe(true));

describe("downloading the map of a port", () => {
  beforeEach(() => {
    calls.length = 0;
    [sent, cost, hold] = [0, 1000, null];
  });

  it("shows the size first, and downloads only after that", async () => {
    const plan = await planPortMap(place, false);
    expect(plan).toMatchObject({ id });
    expect(portMaps()).toMatchObject({ plan, question: null });
    expect(calls).not.toContain("save_port_map");
    await downloadPlan();
    expect(calls).toContain("save_port_map");
    expect(portMaps().saved.get(id)?.bytes).toBe(1234);
    await removePortMap(id);
    expect(portMaps().saved.size).toBe(0);
  });
  it("asks before the search takes more than 5 MB, once, and goes on when told to", async () => {
    cost = 3_000_000;
    const planning = planPortMap(place, false);
    await until(() => portMaps().question !== null);
    expect(portMaps().question).toEqual({ id, bytes: 6_000_000 });
    const before = calls.length;
    await new Promise((r) => setTimeout(r, 20));
    expect(calls.length).toBe(before); // nothing is fetched while waiting
    answerQuestion(true);
    expect(await planning).not.toBeNull();
    expect(portMaps().question).toBeNull();
    leavePortMaps();
    expect(portMaps().plan).toBeNull();
  });
  it("stops at the question, while fetching, and when leaving, without an error", async () => {
    cost = 6_000_000;
    let planning = planPortMap(place, false);
    await until(() => portMaps().question !== null);
    answerQuestion(false);
    expect(await planning).toBeNull();

    // Stopped while a request that goes over the limit is on its way: no question after that.
    planning = planPortMap(place, false);
    stopPortMap(id);
    expect(await planning).toBeNull();
    expect(portMaps().question).toBeNull();

    let release = () => {};
    for (const stop of [() => stopPortMap(id), leavePortMaps]) {
      cost = 1000;
      hold = new Promise((r) => (release = r));
      planning = planPortMap(place, false);
      await until(() => calls.includes("fetch_map_tiles"));
      stop();
      release();
      expect(await planning).toBeNull();
      expect(portMaps()).toMatchObject({ problem: null, plan: null, question: null });
      expect(portMaps().busy.size).toBe(0);
    }
    expect(calls).toContain("cancel_port_map");
    hold = null;
    expect(await planPortMap(place, false)).not.toBeNull(); // and it can start again
    leavePortMaps();
  });
});

describe("downloading the photo of a port", () => {
  beforeEach(async () => {
    [sent, cost, hold, tileSize] = [0, 1000, null, 10_000];
    await planPortMap(place, false);
    await downloadPlan();
    calls.length = 0;
    sources.length = 0;
  });

  it("needs the map of the port, for where the water is", async () => {
    await removePortMap(id);
    expect(await planPortPhoto(place, "NL", false)).toBeNull();
    expect(sources).toEqual([]);
  });
  it("shows the size first, from a few tiles, and downloads only after that", async () => {
    const plan = await planPortPhoto(place, "NL", false);
    expect(sources).toEqual(["pdok"]);
    expect(photoPlan(plan!)).toMatchObject({ source: "pdok", fairway: null });
    expect(plan!.bytes).toBe(plan!.tiles.length * tileSize);
    expect(calls).not.toContain("save_port_map");
    await downloadPlan();
    expect(calls).toContain("save_port_map");
    expect(portMaps().photos.get(id)).toMatchObject({ bytes: 1234, area: { source: "pdok" } });
    // The map and the photo are removed apart from each other.
    await removePortPhoto(id);
    expect(portMaps().photos.size).toBe(0);
    expect(portMaps().saved.size).toBe(1);
  });
  it("comes from the satellite outside the Netherlands", async () => {
    await planPortPhoto(place, "DE", false);
    expect(sources).toEqual(["eox"]);
    leavePortMaps();
    expect(portMaps().plan).toBeNull();
  });
  it("says so when there is only white, and can be stopped", async () => {
    tileSize = 1651;
    expect(await planPortPhoto(place, "NL", false)).toBeNull();
    expect(portMaps().problem).toEqual({ id, kind: "noPhoto" });
    tileSize = 10_000;
    let release = () => {};
    hold = new Promise((r) => (release = r));
    const planning = planPortPhoto(place, "NL", false);
    await until(() => sources.length === 2);
    stopPortMap(id);
    release();
    expect(await planning).toBeNull();
    expect(portMaps()).toMatchObject({ plan: null, problem: null });
  });
});
