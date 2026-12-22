/**
 * The drawn maps of ports and the photos of them: downloading them, only on request, and reading
 * them from this computer.
 * A download has two steps: first a look at what the map would cover, and only when the user agrees
 * with its size, the map itself.
 */

import { Channel, invoke } from "@tauri-apps/api/core";
import { MAP_REACH, type LatLon } from "./domain/globe";
import { findHarbourWater } from "./domain/harbourWater";
import { forgetPhoto } from "./photoTiles";
import { fitTiles, PHOTO_KINDS, photoSource, photoTiles, readPhotoArea, samplePhoto, shoreline, writePhotoArea, type PhotoArea, type PhotoSource } from "./domain/portPhoto";
import { areaPoints, areaSize, estimateBytes, mapId, mapTiles, readArea, sampleTiles, tileKey, unpackTiles, writeArea, type MapArea, type Tile } from "./domain/portMap";

export interface SavedMap {
  area: MapArea;
  /** Of the file. */
  bytes: number;
}

export interface SavedPhoto {
  area: PhotoArea;
  /** Of the file. */
  bytes: number;
}

/** Looking for the water may take this much by itself; for more, the user is asked first. */
const FREE_BYTES = 5_000_000;

/** A map or photo that the user can agree to download. */
export interface MapPlan {
  id: string;
  /** With `source` when it is a photo. */
  area: MapArea | PhotoArea;
  /** How far it goes on both sides of the water, as an angle on the globe. */
  reach: number;
  tiles: Tile[];
  /** In square kilometres. */
  size: number;
  /** Of the file, by estimate. */
  bytes: number;
}

export const photoPlan = (plan: MapPlan): PhotoArea | null => ("source" in plan.area ? plan.area : null);

export interface PortMaps {
  /** The maps on this computer, by `mapId`, with what they cover. */
  saved: ReadonlyMap<string, SavedMap>;
  photos: ReadonlyMap<string, SavedPhoto>;
  /** Downloads that are busy, with the part that is in, from 0 to 1; null while looking for the water. */
  busy: ReadonlyMap<string, number | null>;
  /** Looking for the water has taken this many bytes; waits for the user to say whether to go on. */
  question: { id: string; bytes: number } | null;
  /** Waits for the user to agree. */
  plan: MapPlan | null;
  /** What went wrong with the last download. */
  problem: { id: string; kind: "failed" | "photoFailed" | "noFairway" | "noPhoto" } | null;
}

// Kept outside the globe, so a download goes on when the user looks at another page.
let state: PortMaps = { saved: new Map(), photos: new Map(), busy: new Map(), question: null, plan: null, problem: null };
const listeners = new Set<() => void>();

function change(next: Partial<PortMaps>): void {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

export const portMaps = () => state;

export function onPortMaps(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Finds out which maps and photos are on this computer; nothing is downloaded. */
export async function findPortMaps(): Promise<void> {
  const saved = new Map<string, SavedMap>();
  for (const [id, text, bytes] of await invoke<[string, string, number][]>("list_port_maps", { photos: false })) {
    const area = readArea(text);
    if (area) saved.set(id, { area, bytes });
  }
  const photos = new Map<string, SavedPhoto>();
  for (const [id, text, bytes] of await invoke<[string, string, number][]>("list_port_maps", { photos: true })) {
    const area = readPhotoArea(text);
    if (area) photos.set(id, { area, bytes });
  }
  change({ saved: new Map([...saved, ...state.saved]), photos: new Map([...photos, ...state.photos]) });
}

function setBusy(id: string, part: number | null | undefined): void {
  const busy = new Map(state.busy);
  if (part === undefined) busy.delete(id);
  else busy.set(id, part);
  change({ busy });
}

/** Downloads that the user stopped, until they have really ended. */
const stopped = new Set<string>();
/** Answers the question whether to go on. */
let answer: ((goOn: boolean) => void) | null = null;

export function answerQuestion(goOn: boolean): void {
  const { question } = state;
  if (!question) return;
  change({ question: null });
  if (!goOn) stopPortMap(question.id);
  answer?.(goOn);
  answer = null;
}

/** Stops looking for the water of a port, or downloading its map; nothing is kept. */
export function stopPortMap(id: string): void {
  if (!state.busy.has(id)) return;
  stopped.add(id);
  if (state.question?.id === id) answerQuestion(false);
  void invoke("cancel_port_map", { id }).catch(() => {});
}

/** When the user leaves the globe: only a download that was agreed to goes on. */
export function leavePortMaps(): void {
  cancelPortMap();
  for (const [id, part] of state.busy) if (part === null) stopPortMap(id);
}

async function fetchTiles(id: string, source: "map" | PhotoSource, tiles: Tile[], contents: boolean, onProgress: (done: number, bytes: number) => void): Promise<ArrayBuffer> {
  if (stopped.has(id)) throw new Error("Stopped");
  const progress = new Channel<[done: number, bytes: number]>();
  progress.onmessage = ([done, bytes]) => onProgress(done, bytes);
  return invoke<ArrayBuffer>("fetch_map_tiles", { id, source, tiles: tiles.map(({ z, x, y }) => [z, x, y]), contents, progress });
}

function failed(id: string, err: unknown, kind: "failed" | "photoFailed" = "failed"): void {
  if (!stopped.has(id)) {
    console.error("Could not download the map or photo", err);
    change({ problem: { id, kind } });
  }
  void invoke("cancel_port_map", { id }).catch(() => {});
}

/** Forgets the plan, and the tiles that were fetched for it. */
export function cancelPortMap(): void {
  const { plan } = state;
  if (!plan) return;
  change({ plan: null });
  void invoke("cancel_port_map", { id: plan.id }).catch(() => {});
}

/**
 * Finds out what the map of a port would cover, with or without the way to the open sea, and how
 * large it would be. Asks OpenFreeMap for the coarse tiles that takes, so only call this when the
 * user presses the button for it.
 */
export async function planPortMap(place: LatLon, withFairway: boolean): Promise<MapPlan | null> {
  const id = mapId(place);
  if (state.busy.has(id)) return null;
  cancelPortMap();
  change({ problem: null });
  setBusy(id, null);
  try {
    const known = new Map<string, number>();
    let [taken, agreed] = [0, false];
    const source = async (tiles: Tile[]) => {
      if (taken > FREE_BYTES && !agreed && !stopped.has(id)) {
        agreed = await new Promise<boolean>((resolve) => {
          answerQuestion(false); // of another port
          answer = resolve;
          change({ question: { id, bytes: taken } });
        });
      }
      const contents = unpackTiles(await fetchTiles(id, "map", tiles, true, (_, bytes) => (taken = bytes)));
      for (const [key, bytes] of contents) known.set(key, bytes.length);
      return contents;
    };
    const area: MapArea = await findHarbourWater(place, source, withFairway);
    if (withFairway && !area.fairway) {
      change({ problem: { id, kind: "noFairway" } });
      if (state.saved.has(id)) {
        await invoke("cancel_port_map", { id });
        return null;
      }
    }
    const tiles = mapTiles(place, area);
    await source(sampleTiles(tiles).filter((tile) => !known.has(tileKey(tile))));
    if (stopped.has(id)) throw new Error("Stopped");
    cancelPortMap(); // another port may have been planned in the meantime
    const plan: MapPlan = { id, area, reach: MAP_REACH, tiles, size: areaSize(areaPoints(area)), bytes: estimateBytes(tiles, known) };
    change({ plan });
    return plan;
  } catch (err) {
    failed(id, err);
    return null;
  } finally {
    stopped.delete(id);
    setBusy(id, undefined);
  }
}

/** PDOK's answer outside the Netherlands: a white tile, always the same and smaller than any real one. */
const BLANK_BYTES = 1700;

/**
 * Finds out how large the photo of a port would be, by asking for a few of its tiles. Needs the
 * drawn map of the port, which tells where the water and the quays are. Only call this when the user
 * presses the button for it.
 */
export async function planPortPhoto(place: LatLon, country: string, withFairway: boolean): Promise<MapPlan | null> {
  const id = mapId(place);
  const map = state.saved.get(id);
  if (!map || state.busy.has(id)) return null;
  if (state.plan?.id !== id) cancelPortMap();
  change({ problem: null, plan: null });
  setBusy(id, null);
  try {
    await new Promise<void>((resolve, reject) => {
      if (read.get(id) === "done") return resolve();
      readPortMap(id, resolve, reject);
    });
    const area: PhotoArea = { harbour: map.area.harbour, fairway: withFairway ? map.area.fairway : null, source: photoSource(country) };
    const wanted = photoTiles(place, area, shoreline(tileContents));
    const sample = samplePhoto(wanted);
    const known = new Map([...unpackTiles(await fetchTiles(id, area.source, sample, true, () => {}))].map(([key, bytes]) => [key, bytes.length]));
    if (stopped.has(id)) throw new Error("Stopped");
    cancelPortMap(); // another port may have been planned in the meantime
    if ([...known.values()].every((size) => size < BLANK_BYTES)) {
      change({ problem: { id, kind: "noPhoto" } });
      void invoke("cancel_port_map", { id }).catch(() => {});
      return null;
    }
    const { reach } = PHOTO_KINDS[area.source];
    const plan: MapPlan = { id, area, reach, ...fitTiles(wanted, known), size: areaSize([place, ...areaPoints(area)], reach) };
    change({ plan });
    return plan;
  } catch (err) {
    failed(id, err, "photoFailed");
    return null;
  } finally {
    stopped.delete(id);
    setBusy(id, undefined);
  }
}

/** Downloads the map or photo as planned, after the user has seen its size and agreed. */
export async function downloadPlan(): Promise<MapPlan | null> {
  const { plan } = state;
  if (!plan) return null;
  const { id, area, tiles } = plan;
  const photo = photoPlan(plan);
  const source = photo?.source ?? "map";
  setBusy(id, 0);
  change({ plan: null, problem: null });
  try {
    await fetchTiles(id, source, tiles, false, (done) => state.busy.has(id) && setBusy(id, done / tiles.length));
    const bytes = await invoke<number>("save_port_map", { id, source, tiles: tiles.map(({ z, x, y }) => [z, x, y]), area: photo ? writePhotoArea(photo) : writeArea(area) });
    if (photo) {
      forgetPhoto(id);
      change({ photos: new Map([...state.photos, [id, { area: photo, bytes }]]) });
    } else {
      read.delete(id);
      change({ saved: new Map([...state.saved, [id, { area, bytes }]]) });
    }
    return plan;
  } catch (err) {
    failed(id, err, photo ? "photoFailed" : "failed");
    return null;
  } finally {
    stopped.delete(id);
    setBusy(id, undefined);
  }
}

/** Removes a map from this computer, after the user confirmed it. */
export async function removePortMap(id: string): Promise<void> {
  await invoke("remove_port_map", { id, photo: false });
  read.delete(id);
  change({ saved: new Map([...state.saved].filter(([other]) => other !== id)) });
}

/** The same for a photo. */
export async function removePortPhoto(id: string): Promise<void> {
  await invoke("remove_port_map", { id, photo: true });
  forgetPhoto(id);
  change({ photos: new Map([...state.photos].filter(([other]) => other !== id)) });
}

/** What the maps read so far are made of. */
const contents = new Map<string, Uint8Array>();
const read = new Map<string, "busy" | "done" | "failed">();
/** Who waits for a map to be read. */
const waiting = new Map<string, { onReady: () => void; onFail?: (err: unknown) => void }[]>();

export const tileContents = (key: string) => contents.get(key);

/** Reads the map of a port, when that has not been done yet, and calls `onReady` when it can be drawn. */
export function readPortMap(id: string, onReady: () => void, onFail?: (err: unknown) => void): void {
  if (read.get(id) === "busy" && onFail) waiting.get(id)?.push({ onReady, onFail });
  if (read.has(id)) return;
  read.set(id, "busy");
  waiting.set(id, [{ onReady, onFail }]);
  const finish = (state: "done" | "failed", tell: (one: { onReady: () => void; onFail?: (err: unknown) => void }) => void) => {
    read.set(id, state);
    const all = waiting.get(id) ?? [];
    waiting.delete(id);
    all.forEach(tell);
  };
  invoke<ArrayBuffer>("read_port_map", { id }).then(
    (buffer) => {
      for (const [key, bytes] of unpackTiles(buffer)) contents.set(key, bytes);
      finish("done", (one) => one.onReady());
    },
    (err) => {
      console.error("Could not read the map", err);
      finish("failed", (one) => one.onFail?.(err));
      // Not usable: offer to download it again.
      change({ saved: new Map([...state.saved].filter(([other]) => other !== id)) });
    },
  );
}
