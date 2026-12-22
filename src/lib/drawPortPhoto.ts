/** Draws the photo of a port over its drawn map. */

import { metresPerPixel } from "./domain/berths";
import { project, type LatLon, type Size, type View } from "./domain/globe";
import { areaPoints, flatPoint, flatten, nearestTo, tileKey, tilesInView } from "./domain/portMap";
import { PHOTO_KINDS, PHOTO_PIXELS, photoStrength, type PhotoArea } from "./domain/portPhoto";
import { hasPhotoTile, photoPicture } from "./photoTiles";

/**
 * With the middle of the globe at 0, 0, and only in the strip that the photo is for; `dpr` are the
 * pixels of the screen per pixel of the window. Where the photo has nothing, the map stays visible.
 */
export function drawPortPhoto(ctx: CanvasRenderingContext2D, id: string, port: LatLon, area: PhotoArea, view: View, size: Size, dpr: number, onReady: () => void): void {
  const strength = photoStrength(area.source, metresPerPixel(view));
  if (strength === 0) return;
  const strip = [port, ...areaPoints(area)];
  const flat = flatten(view, nearestTo(view, strip));
  const { minZoom, maxZoom, reach } = PHOTO_KINDS[area.source];
  const zoom = Math.min(maxZoom, Math.floor(Math.log2((Math.hypot(flat.right.x, flat.right.y) * dpr) / PHOTO_PIXELS)));
  if (zoom < minZoom) return;
  const wide = reach * view.radius;
  const shape = new Path2D();
  for (const point of strip) {
    const { x, y, front } = project(view, point);
    if (front <= 0 || Math.abs(x) > size.width / 2 + wide || Math.abs(y) > size.height / 2 + wide) continue;
    shape.moveTo(x + wide, y);
    shape.arc(x, y, wide, 0, 2 * Math.PI);
  }
  ctx.save();
  ctx.clip(shape);
  ctx.globalAlpha *= strength;
  for (const tile of tilesInView(flat, size, (key) => hasPhotoTile(id, key, onReady), zoom, minZoom)) {
    const picture = photoPicture(id, tileKey(tile));
    if (!picture) continue;
    const n = 2 ** tile.z;
    const corner = flatPoint(flat, tile.x / n, tile.y / n);
    const scale = 1 / (n * PHOTO_PIXELS);
    // Half a pixel larger, against hairlines between the tiles.
    const more = 0.5 / (Math.hypot(flat.right.x, flat.right.y) * scale);
    ctx.save();
    ctx.transform(flat.right.x * scale, flat.right.y * scale, flat.down.x * scale, flat.down.y * scale, corner.x, corner.y);
    ctx.drawImage(picture, 0, 0, PHOTO_PIXELS + more, PHOTO_PIXELS + more);
    ctx.restore();
  }
  ctx.restore();
}
