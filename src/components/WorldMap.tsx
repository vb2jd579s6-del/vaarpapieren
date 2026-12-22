import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { t } from "../i18n";
import { formatDate } from "../lib/domain/dates";
import type { Port } from "../lib/domain/ports";
import {
  CONTINENT_WORLD, fitView, limitView, MAX_WORLD, mercator, project, worldView, zoomAt, type PortVisit, type Size, type View, type VisitedPort,
} from "../lib/domain/worldMap";
import { loadLand, satelliteTile, TILE_SIZE, TILE_ZOOMS, type Land } from "../lib/mapImages";
import { countryName } from "../lib/ports";

interface Place extends VisitedPort {
  port: Port;
  key: string;
  at: { x: number; y: number };
}

const SEA = "#07191c";
const LAND = "#3d4a4c";
/** Under the satellite image, as on a road map: seen when an image is missing, so a port always lights up. */
const DRAWN_SEA = "#a5cfe8";
const DRAWN_LAND = "#f1efe6";
const RING = "#8fd8d2";
const RING_SELECTED = "#ee8bd6";

const VISITS_SHOWN = 4;
const ZOOM_STEP = 1.8;
const MOVE_MS = 500;
const SETTLE_MS = 120;

/** The lit circle around a port grows with the zoom, from a coin to a coast. */
const radius = (world: number) => Math.min(90, 14 + world / 120);

/** Fills the canvas with sea and land; the world repeats to the left and right, so the date line is no edge. */
function paintLand(ctx: CanvasRenderingContext2D, land: Land | null, view: View, { width, height }: Size, dpr: number, sea: string, ground: string) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = sea;
  ctx.fillRect(0, 0, width, height);
  if (!land) return;
  const scale = view.world / land.units;
  const left = width / 2 - view.x * view.world;
  const top = height / 2 - view.y * view.world;
  for (let k = Math.floor(-left / view.world); left + k * view.world < width; k++) {
    const x = left + k * view.world;
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, x * dpr, top * dpr);
    for (const [shapes, color] of [[land.land, ground], [land.lakes, sea]] as const) {
      ctx.fillStyle = color;
      for (const s of shapes) {
        const visible = s.right * scale + x > 0 && s.left * scale + x < width && s.bottom * scale + top > 0 && s.top * scale + top < height;
        if (visible) ctx.fill(s.path, "evenodd");
      }
    }
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

/** The grey map drawn once, larger than the window, and moved along while dragging and zooming. */
interface Sheet {
  canvas: HTMLCanvasElement;
  land: Land | null;
  view: View;
  size: Size;
  dpr: number;
}

const SHEET_MARGIN = 1.5;

/** Reuses the sheet while it covers the window and is not stretched too much; `crisp` allows no stretching. */
function sheetFor(old: Sheet | null, land: Land | null, view: View, size: Size, dpr: number, crisp: boolean): Sheet {
  if (old && old.land === land && old.dpr === dpr) {
    const stretch = view.world / old.view.world;
    const middle = project(view, old.view);
    const covers = Math.abs(middle.x) + size.width / 2 <= (old.size.width / 2) * stretch && Math.abs(middle.y) + size.height / 2 <= (old.size.height / 2) * stretch;
    if (covers && (crisp ? stretch === 1 : stretch > 0.6 && stretch < 1.8)) return old;
  }
  const canvas = old?.canvas ?? document.createElement("canvas");
  const large = { width: Math.round(size.width * SHEET_MARGIN), height: Math.round(size.height * SHEET_MARGIN) };
  const [w, h] = [Math.round(large.width * dpr), Math.round(large.height * dpr)];
  if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
  paintLand(canvas.getContext("2d")!, land, view, large, dpr, SEA, LAND);
  return { canvas, land, view, size: large, dpr };
}

function draw(ctx: CanvasRenderingContext2D, sheet: Sheet, places: Place[], selected: string | null, view: View, size: Size, onReady: () => void) {
  const { land, dpr } = sheet;
  const { width, height } = size;
  const left = width / 2 - view.x * view.world;
  const top = height / 2 - view.y * view.world;

  const stretch = view.world / sheet.view.world;
  const middle = project(view, sheet.view);
  const [w, h] = [sheet.size.width * stretch, sheet.size.height * stretch];
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.drawImage(sheet.canvas, width / 2 + middle.x - w / 2, height / 2 + middle.y - h / 2, w, h);

  const r = radius(view.world);
  const circles = places
    .map((p) => ({ key: p.key, ...project(view, p.at) }))
    .map((c) => ({ key: c.key, x: c.x + width / 2, y: c.y + height / 2 }))
    .filter((c) => c.x > -r && c.x < width + r && c.y > -r && c.y < height + r);
  if (circles.length === 0) return;

  // Rings first: the light covers their inner half, so touching circles become one shape.
  ctx.lineWidth = 4;
  for (const c of [...circles].sort((a, b) => Number(a.key === selected) - Number(b.key === selected))) {
    ctx.strokeStyle = c.key === selected ? RING_SELECTED : RING;
    ctx.beginPath();
    ctx.arc(c.x, c.y, r, 0, 2 * Math.PI);
    ctx.stroke();
  }
  ctx.save();
  ctx.beginPath();
  for (const c of circles) {
    ctx.moveTo(c.x + r, c.y);
    ctx.arc(c.x, c.y, r, 0, 2 * Math.PI);
  }
  ctx.clip();

  const sharp = view.world * dpr > TILE_SIZE * 2 ** TILE_ZOOMS[0];
  const layers = (sharp ? TILE_ZOOMS : TILE_ZOOMS.slice(0, 1)).map((zoom) => {
    const count = 2 ** zoom;
    const tile = view.world / count;
    const images = new Map<string, { image: HTMLImageElement | null; x: number; y: number }>();
    for (const c of circles) {
      for (let x = Math.floor((c.x - r - left) / tile); x * tile + left < c.x + r; x++) {
        for (let y = Math.max(0, Math.floor((c.y - r - top) / tile)); y < count && y * tile + top < c.y + r; y++) {
          const key = `${x} ${y}`;
          if (!images.has(key)) images.set(key, { image: satelliteTile(zoom, ((x % count) + count) % count, y, onReady), x, y });
        }
      }
    }
    return { tile, images: [...images.values()] };
  });
  // Only what is seen: the drawn map and the coarse image are for where a sharper one is missing.
  const complete = layers.map((layer) => layer.images.every((i) => i.image));
  const first = complete.lastIndexOf(true);
  if (first < 0) paintLand(ctx, land, view, size, dpr, DRAWN_SEA, DRAWN_LAND);
  for (const { tile, images } of layers.slice(Math.max(0, first))) {
    // Half a pixel larger, against hairlines between tiles.
    for (const { image, x, y } of images) if (image) ctx.drawImage(image, left + x * tile, top + y * tile, tile + 0.5, tile + 0.5);
  }
  ctx.restore();
}

type Side = "below" | "above" | "right" | "left";

/** Where each name fits without covering another name or port; the most recent ports go first. */
function placeNames(places: { key: string; name: string; x: number; y: number }[], selected: string | null): Map<string, Side> {
  const boxes = places.map((p) => ({ key: p.key, x: p.x, y: p.y, w: 14, h: 14 }));
  const sides = new Map<string, Side>();
  for (const p of [...places].sort((a, b) => Number(b.key === selected) - Number(a.key === selected))) {
    const w = p.name.length * 8 + 6;
    const spots: [Side, number, number][] = [["below", 0, 19], ["above", 0, -19], ["right", w / 2 + 10, 0], ["left", -w / 2 - 10, 0]];
    for (const [side, dx, dy] of spots) {
      const box = { key: p.key, x: p.x + dx, y: p.y + dy, w, h: 18 };
      if (boxes.some((b) => b.key !== p.key && Math.abs(b.x - box.x) < (b.w + w) / 2 && Math.abs(b.y - box.y) < (b.h + box.h) / 2)) continue;
      boxes.push(box);
      sides.set(p.key, side);
      break;
    }
  }
  return sides;
}

function visitText({ arrived, left }: PortVisit): string {
  if (arrived && left) return `${formatDate(arrived)} – ${formatDate(left)}`;
  return arrived ? `${t.voyages.arrival} ${formatDate(arrived)}` : `${t.voyages.departure} ${formatDate(left)}`;
}

/** The world in grey, lit up around every port the user has been to. */
export function WorldMap({ visited }: { visited: VisitedPort[] }) {
  const m = t.voyages.map;
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<Size | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [land, setLand] = useState<Land | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  /** Goes up when a satellite tile has arrived, to draw again. */
  const [ready, setReady] = useState(0);
  const animation = useRef(0);
  const sheet = useRef<Sheet | null>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);

  const places = useMemo(
    () => visited.flatMap((v): Place[] => (v.port ? [{ ...v, port: v.port, key: `${v.port.id} ${v.port.name}`, at: mercator(v.port.lat, v.port.lon) }] : [])),
    [visited],
  );
  const unplaced = visited.filter((v) => !v.port).map((v) => v.ref.name);

  useEffect(() => {
    loadLand().then(setLand, (err) => console.error("Could not read the map", err));
    return () => cancelAnimationFrame(animation.current);
  }, []);

  useEffect(() => {
    const el = frame.current!;
    const observer = new ResizeObserver(() => el.clientWidth > 0 && setSize({ width: el.clientWidth, height: el.clientHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Opens on all visited ports together; after that a resize keeps the view.
  useEffect(() => {
    if (size) setView((v) => (v ? limitView(v, size) : fitView(places.map((p) => p.at), size)));
  }, [size, places]);

  const redraw = useCallback(() => setReady((n) => n + 1), []);
  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx || !size || !view) return;
    const dpr = window.devicePixelRatio || 1;
    const [w, h] = [Math.round(size.width * dpr), Math.round(size.height * dpr)];
    if (el.width !== w || el.height !== h) [el.width, el.height] = [w, h];
    const show = (crisp: boolean) => {
      sheet.current = sheetFor(sheet.current, land, view, size, dpr, crisp);
      draw(ctx, sheet.current, places, selected, view, size, redraw);
    };
    show(false);
    // Once the map stands still, the coastlines are drawn sharp again.
    const settled = setTimeout(() => sheet.current?.view.world !== view.world && show(true), SETTLE_MS);
    return () => clearTimeout(settled);
  }, [land, places, selected, view, size, ready, redraw]);

  const zoomBy = useCallback((factor: number, dx: number, dy: number) => {
    cancelAnimationFrame(animation.current);
    const el = frame.current!;
    setView((v) => v && zoomAt(v, factor, dx, dy, { width: el.clientWidth, height: el.clientHeight }));
  }, []);

  // Not through React, which cannot stop the page from scrolling along.
  useEffect(() => {
    const el = frame.current!;
    const fromMiddle = (e: { clientX: number; clientY: number }) => {
      const box = el.getBoundingClientRect();
      return [e.clientX - box.left - box.width / 2, e.clientY - box.top - box.height / 2] as const;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const lines = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
      zoomBy(Math.exp(-e.deltaY * lines * (e.ctrlKey ? 0.01 : 0.002)), ...fromMiddle(e));
    };
    // Pinching on a trackpad: WebKit has events of its own for it.
    let last = 1;
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      last = 1;
    };
    const onGesture = (e: Event) => {
      e.preventDefault();
      const { scale, clientX, clientY } = e as Event & { scale: number; clientX: number; clientY: number };
      zoomBy(scale / last, ...fromMiddle({ clientX, clientY }));
      last = scale;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("gesturestart", onGestureStart);
    el.addEventListener("gesturechange", onGesture);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", onGestureStart);
      el.removeEventListener("gesturechange", onGesture);
    };
  }, [zoomBy]);

  const moveTo = (target: View) => {
    cancelAnimationFrame(animation.current);
    if (!view || !size) return;
    const goal = limitView(target, size);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return setView(goal);
    const from = view;
    const dx = goal.x - from.x - Math.round(goal.x - from.x);
    const begin = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, Math.max(0, now - begin) / MOVE_MS);
      const e = p < 0.5 ? 4 * p ** 3 : 1 - (2 - 2 * p) ** 3 / 2;
      const world = from.world * (goal.world / from.world) ** e;
      setView(limitView({ world, x: from.x + dx * e, y: from.y + (goal.y - from.y) * e }, size));
      if (p < 1) animation.current = requestAnimationFrame(step);
    };
    animation.current = requestAnimationFrame(step);
  };

  const choose = (place: Place) => {
    setSelected(place.key);
    if (view && view.world < CONTINENT_WORLD * 0.7) moveTo({ ...place.at, world: CONTINENT_WORLD });
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button, .map-card")) return;
    cancelAnimationFrame(animation.current);
    drag.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent) => {
    const from = drag.current;
    if (!from || !size) return;
    const [dx, dy] = [e.clientX - from.x, e.clientY - from.y];
    drag.current = { x: e.clientX, y: e.clientY };
    setView((v) => v && limitView({ ...v, x: v.x - dx / v.world, y: v.y - dy / v.world }, size));
  };
  const onPointerEnd = () => {
    drag.current = null;
  };

  const markers =
    view && size
      ? places
          .map((place) => ({ place, key: place.key, name: place.port.name, ...project(view, place.at) }))
          .filter((p) => Math.abs(p.x) < size.width / 2 && Math.abs(p.y) < size.height / 2)
      : [];
  const names = placeNames(markers, selected);
  const chosen = places.find((p) => p.key === selected);

  return (
    <div className="world-map-page">
      <div
        ref={frame}
        className="world-map"
        role="group"
        aria-label={m.label}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
      >
        <canvas ref={canvas} aria-hidden="true" />
        {markers.map((p) => (
          <button
            key={p.key}
            className={`map-port${p.key === selected ? " selected" : ""}`}
            style={{ transform: `translate(-50%, -50%) translate(${p.x}px, ${p.y}px)` }}
            aria-label={`${p.name}, ${countryName(p.place.port.country)}`}
            aria-pressed={p.key === selected}
            title={p.name}
            onClick={() => choose(p.place)}
          >
            <i aria-hidden="true" />
            {names.has(p.key) && <span className={names.get(p.key)}>{p.name}</span>}
          </button>
        ))}

        <div className="map-buttons">
          <button className="icon-btn" aria-label={m.zoomIn} title={m.zoomIn} disabled={view !== null && view.world >= MAX_WORLD} onClick={() => zoomBy(ZOOM_STEP, 0, 0)}>
            +
          </button>
          <button
            className="icon-btn"
            aria-label={m.zoomOut}
            title={m.zoomOut}
            disabled={view !== null && size !== null && view.world <= worldView(size).world}
            onClick={() => zoomBy(1 / ZOOM_STEP, 0, 0)}
          >
            −
          </button>
          <button className="btn btn-small" onClick={() => size && moveTo(worldView(size))}>
            {m.world}
          </button>
          {places.length > 0 && (
            <button className="btn btn-small" onClick={() => size && moveTo(fitView(places.map((p) => p.at), size))}>
              {m.myPorts}
            </button>
          )}
        </div>

        {chosen && (
          <div className="map-card">
            <header>
              <strong>{chosen.port.name}</strong>
              <button className="icon-btn small" aria-label={m.close} onClick={() => setSelected(null)}>
                ✕
              </button>
            </header>
            <span className="muted">
              {countryName(chosen.port.country)} · {m.visits(chosen.visits.length)}
            </span>
            <ul>
              {chosen.visits.slice(0, VISITS_SHOWN).map((v, i) => (
                <li key={i}>
                  {visitText(v)} <span className="muted">{v.vessel}</span>
                </li>
              ))}
            </ul>
            {chosen.visits.length > VISITS_SHOWN && <span className="muted">{m.more(chosen.visits.length - VISITS_SHOWN)}</span>}
          </div>
        )}
        <p className="map-credits">{m.credits("NASA Earth Observatory", "Natural Earth")}</p>
      </div>
      {unplaced.length > 0 && <p className="field-hint">{m.notOnMap(unplaced.join(", "))}</p>}
    </div>
  );
}
