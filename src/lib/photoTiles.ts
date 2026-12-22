/** The tiles of the photos on this computer: read when they come into view, as a whole photo is too large to keep. */

import { invoke } from "@tauri-apps/api/core";
import { unpackTiles } from "./domain/portMap";
import { PHOTO_PIXELS } from "./domain/portPhoto";

/** What to draw; null for a tile without a photo, such as across the border. */
type Picture = CanvasImageSource | null;

/** Per photo: the tiles it has; null while that is read. */
const indexes = new Map<string, Set<string> | null>();
const pictures = new Map<string, Picture | "busy">();
/** A few windows full; the ones not seen for longest are read again when needed. */
const KEPT = 500;

let asked: { id: string; keys: Set<string>; onReady: () => void } | null = null;

export function forgetPhoto(id: string): void {
  indexes.delete(id);
  for (const name of pictures.keys()) if (name.startsWith(`${id}/`)) pictures.delete(name);
}

/** Whether the photo has this tile, and it has been read. Otherwise starts reading it and calls `onReady` later. */
export function hasPhotoTile(id: string, key: string, onReady: () => void): boolean {
  const index = indexes.get(id);
  if (index === undefined) {
    indexes.set(id, null);
    invoke<[number, number, number][]>("list_photo_tiles", { id }).then(
      (tiles) => {
        indexes.set(id, new Set(tiles.map((tile) => tile.join("-"))));
        onReady();
      },
      (err) => {
        console.error("Could not read the photo", err);
        indexes.set(id, new Set());
      },
    );
  }
  if (!index?.has(key)) return false;
  const name = `${id}/${key}`;
  const picture = pictures.get(name);
  if (picture !== undefined) {
    if (picture === "busy") return false;
    pictures.delete(name);
    pictures.set(name, picture);
    return true;
  }
  pictures.set(name, "busy");
  if (asked && asked.id !== id) send();
  if (!asked) {
    asked = { id, keys: new Set(), onReady };
    queueMicrotask(send);
  }
  asked.keys.add(key);
  return false;
}

export function photoPicture(id: string, key: string): Picture {
  const picture = pictures.get(`${id}/${key}`);
  return picture === "busy" || picture === undefined ? null : picture;
}

/** Reads what one drawing asked for in one go. */
function send(): void {
  if (!asked) return;
  const { id, keys, onReady } = asked;
  asked = null;
  invoke<ArrayBuffer>("read_photo_tiles", { id, tiles: [...keys].map((key) => key.split("-").map(Number)) })
    .then((buffer) => Promise.all([...unpackTiles(buffer)].map(async ([key, bytes]) => {
      const picture = await decode(bytes);
      if (indexes.has(id)) pictures.set(`${id}/${key}`, picture);
    })))
    .catch((err) => console.error("Could not read the photo", err))
    .finally(() => {
      for (const key of keys) if (pictures.get(`${id}/${key}`) === "busy") pictures.set(`${id}/${key}`, null);
      for (const name of pictures.keys()) {
        if (pictures.size <= KEPT) break;
        if (pictures.get(name) !== "busy") pictures.delete(name);
      }
      onReady();
    });
}

/** Where the aerial photo stops, at the border and out at sea, it is plain white; from this share on, that is left out. */
const WHITE = 250;
const WHITE_SHARE = 0.03;
/** Next to it, the white runs into the photo: so many pixels, as far as they are this light. */
const EDGE = 6;
const EDGE_WHITE = 190;

async function decode(bytes: Uint8Array): Promise<Picture> {
  if (bytes.length === 0) return null;
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "image/jpeg" }));
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = PHOTO_PIXELS;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0, PHOTO_PIXELS, PHOTO_PIXELS);
  const pixels = ctx.getImageData(0, 0, PHOTO_PIXELS, PHOTO_PIXELS);
  const { data } = pixels;
  const isWhite = (i: number) => data[i] >= WHITE && data[i + 1] >= WHITE && data[i + 2] >= WHITE;
  let white = 0;
  for (let i = 0; i < data.length; i += 4) if (isWhite(i)) white++;
  const share = white / (data.length / 4);
  if (share < WHITE_SHARE) return image;
  if (share === 1) return null;
  let edge: number[] = [];
  for (let i = 0; i < data.length; i += 4) {
    if (!isWhite(i)) continue;
    data[i + 3] = 0;
    edge.push(i);
  }
  for (let step = 0; step < EDGE; step++) {
    const next: number[] = [];
    for (const i of edge) {
      const x = (i / 4) % PHOTO_PIXELS;
      for (const j of [x > 0 ? i - 4 : -1, x < PHOTO_PIXELS - 1 ? i + 4 : -1, i - 4 * PHOTO_PIXELS, i + 4 * PHOTO_PIXELS]) {
        if (j < 0 || j >= data.length || data[j + 3] === 0 || Math.min(data[j], data[j + 1], data[j + 2]) < EDGE_WHITE) continue;
        data[j + 3] = 0;
        next.push(j);
      }
    }
    edge = next;
  }
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}
