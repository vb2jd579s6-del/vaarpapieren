/** The parts of the world map: coastlines and satellite tiles, made by scripts/build-map.py. */

/** One polygon with the box around it, to skip what is out of sight. */
export interface Shape {
  path: Path2D;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface Land {
  /** Width of the world in the units of the shapes. */
  units: number;
  land: Shape[];
  lakes: Shape[];
}

function toShape(rings: number[][]): Shape {
  const shape = { path: new Path2D(), left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
  for (const ring of rings) {
    let [x, y] = [0, 0];
    for (let i = 0; i < ring.length; i += 2) {
      x += ring[i];
      y += ring[i + 1];
      if (i === 0) shape.path.moveTo(x, y);
      else shape.path.lineTo(x, y);
      shape.left = Math.min(shape.left, x);
      shape.right = Math.max(shape.right, x);
      shape.top = Math.min(shape.top, y);
      shape.bottom = Math.max(shape.bottom, y);
    }
    shape.path.closePath();
  }
  return shape;
}

let land: Promise<Land> | null = null;

/** Read only once the map is opened. */
export function loadLand(): Promise<Land> {
  land ??= import("../assets/land.json").then((m) => ({ units: m.default.units, land: m.default.land.map(toShape), lakes: m.default.lakes.map(toShape) }));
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
