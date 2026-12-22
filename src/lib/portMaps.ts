/** The drawn maps of ports: downloading them, only on request, and reading them from this computer. */

import { Channel, invoke } from "@tauri-apps/api/core";
import type { LatLon } from "./domain/globe";
import { findHarbourWater } from "./domain/harbourWater";
import { mapId, mapTiles, readArea, unpackTiles, writeArea, type MapArea, type Tile } from "./domain/portMap";

export interface PortMaps {
  /** The maps on this computer, by `mapId`, with what they cover. */
  saved: ReadonlyMap<string, MapArea>;
  /** Downloads that are busy, with the part that is in, from 0 to 1; null while looking for the water. */
  busy: ReadonlyMap<string, number | null>;
  /** What went wrong with the last download. */
  problem: { id: string; kind: "failed" | "noFairway" } | null;
}

// Kept outside the globe, so a download goes on when the user looks at another page.
let state: PortMaps = { saved: new Map(), busy: new Map(), problem: null };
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

/** Finds out which maps are on this computer; nothing is downloaded. */
export async function findPortMaps(): Promise<void> {
  const saved = new Map<string, MapArea>();
  for (const [id, text] of await invoke<[string, string][]>("list_port_maps")) {
    const area = readArea(text);
    if (area) saved.set(id, area);
  }
  change({ saved: new Map([...saved, ...state.saved]) });
}

function setBusy(id: string, part: number | null | undefined): void {
  const busy = new Map(state.busy);
  if (part === undefined) busy.delete(id);
  else busy.set(id, part);
  change({ busy });
}

async function fetchTiles(id: string, tiles: Tile[], contents: boolean, onProgress?: (done: number) => void): Promise<ArrayBuffer> {
  const progress = new Channel<number>();
  progress.onmessage = (done) => onProgress?.(done);
  return invoke<ArrayBuffer>("fetch_map_tiles", { id, tiles: tiles.map(({ z, x, y }) => [z, x, y]), contents, progress });
}

/**
 * Asks OpenFreeMap for the map of a port, with or without the way to the open sea. Only call this
 * when the user presses the button for it. Returns what the new map covers.
 */
export async function downloadPortMap(place: LatLon, withFairway: boolean): Promise<MapArea | null> {
  const id = mapId(place);
  if (state.busy.has(id)) return null;
  change({ problem: null });
  setBusy(id, null);
  try {
    const area: MapArea = await findHarbourWater(place, async (tiles) => unpackTiles(await fetchTiles(id, tiles, true)), withFairway);
    const known = state.saved.get(id);
    if (withFairway && !area.fairway) change({ problem: { id, kind: "noFairway" } });
    if (known && !area.fairway) {
      await invoke("cancel_port_map", { id });
      return null;
    }
    const tiles = mapTiles(place, area);
    await fetchTiles(id, tiles, false, (done) => state.busy.has(id) && setBusy(id, done / tiles.length));
    await invoke("save_port_map", { id, tiles: tiles.map(({ z, x, y }) => [z, x, y]), area: writeArea(area) });
    read.delete(id);
    change({ saved: new Map([...state.saved, [id, area]]) });
    return area;
  } catch (err) {
    console.error("Could not download the map", err);
    change({ problem: { id, kind: "failed" } });
    void invoke("cancel_port_map", { id }).catch(() => {});
    return null;
  } finally {
    setBusy(id, undefined);
  }
}

/** What the maps read so far are made of. */
const contents = new Map<string, Uint8Array>();
const read = new Map<string, "busy" | "done" | "failed">();

export const tileContents = (key: string) => contents.get(key);

/** Reads the map of a port, when that has not been done yet, and calls `onReady` when it can be drawn. */
export function readPortMap(id: string, onReady: () => void): void {
  if (read.has(id)) return;
  read.set(id, "busy");
  invoke<ArrayBuffer>("read_port_map", { id }).then(
    (buffer) => {
      for (const [key, bytes] of unpackTiles(buffer)) contents.set(key, bytes);
      read.set(id, "done");
      onReady();
    },
    (err) => {
      console.error("Could not read the map", err);
      read.set(id, "failed");
      // Not usable: offer to download it again.
      change({ saved: new Map([...state.saved].filter(([other]) => other !== id)) });
    },
  );
}
