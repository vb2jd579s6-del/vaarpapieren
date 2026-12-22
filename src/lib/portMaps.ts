/** The drawn maps of ports: downloading them, only on request, and reading them from this computer. */

import { Channel, invoke } from "@tauri-apps/api/core";
import type { LatLon } from "./domain/globe";
import { mapId, mapTiles, unpackTiles } from "./domain/portMap";

export interface PortMaps {
  /** The maps on this computer, by `mapId`. */
  saved: ReadonlySet<string>;
  /** Downloads that are busy, with the part that is in, from 0 to 1. */
  busy: ReadonlyMap<string, number>;
  /** The last download that failed. */
  failed: string | null;
}

// Kept outside the globe, so a download goes on when the user looks at another page.
let state: PortMaps = { saved: new Set(), busy: new Map(), failed: null };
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
  const ids = await invoke<string[]>("list_port_maps");
  change({ saved: new Set([...state.saved, ...ids]) });
}

function setBusy(id: string, part: number | null): void {
  const busy = new Map(state.busy);
  if (part === null) busy.delete(id);
  else busy.set(id, part);
  change({ busy });
}

/** Asks OpenFreeMap for the map of a port. Only call this when the user presses the button for it. */
export async function downloadPortMap(place: LatLon): Promise<boolean> {
  const id = mapId(place);
  if (state.busy.has(id)) return false;
  change({ failed: null });
  setBusy(id, 0);
  const tiles = mapTiles(place).map(({ z, x, y }) => [z, x, y]);
  const progress = new Channel<number>();
  progress.onmessage = (done) => state.busy.has(id) && setBusy(id, done / tiles.length);
  try {
    await invoke("download_port_map", { id, tiles, progress });
    read.delete(id);
    change({ saved: new Set([...state.saved, id]) });
    return true;
  } catch (err) {
    console.error("Could not download the map", err);
    change({ failed: id });
    return false;
  } finally {
    setBusy(id, null);
  }
}

/** What the maps read so far are made of. */
const contents = new Map<string, Uint8Array>();
const read = new Map<string, "busy" | "done" | "failed">();

export const tileContents = (key: string) => contents.get(key);

/** Whether the map of a port can be drawn; if not, starts reading it and calls `onReady` later. */
export function readPortMap(id: string, onReady: () => void): boolean {
  const status = read.get(id);
  if (status) return status === "done";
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
      change({ saved: new Set([...state.saved].filter((other) => other !== id)) });
    },
  );
  return false;
}
