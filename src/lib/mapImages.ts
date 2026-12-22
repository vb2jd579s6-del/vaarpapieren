/** The parts of the globe: coastlines and satellite tiles, made by scripts/build-map.py. */

import { toShape, type Shape } from "./domain/globe";

export interface Land {
  land: Shape[];
  lakes: Shape[];
}

let land: Promise<Land> | null = null;

/** Read only once the globe is opened. */
export function loadLand(): Promise<Land> {
  land ??= import("../assets/land.json").then(({ default: { units, land, lakes } }) => ({
    land: land.map((rings) => toShape(rings, units)),
    lakes: lakes.map((rings) => toShape(rings, units)),
  }));
  return land;
}

export const TILE_SIZE = 512;
/** Zoom levels of the tiles, coarse first. */
export const TILE_ZOOMS = [3, 5] as const;

const tiles = new Map<string, HTMLImageElement>();

/** A satellite tile when it is there; otherwise starts loading it and calls `onReady` later. */
export function satelliteTile(zoom: number, x: number, y: number, onReady: () => void): HTMLImageElement | null {
  const key = `${zoom}/${x}-${y}`;
  let image = tiles.get(key);
  if (!image) {
    image = new Image();
    image.src = `${import.meta.env.BASE_URL}satellite/${key}.webp`;
    tiles.set(key, image);
  }
  if (image.complete) return image.naturalWidth > 0 ? image : null;
  image.addEventListener("load", onReady, { once: true });
  return null;
}
