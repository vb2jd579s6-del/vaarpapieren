import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { t } from "../i18n";
import { between, sightOf, toVector, traceShapes, unproject, wholeRadius, type Shape, type Size, type Vector, type View } from "../lib/domain/globe";
import type { Port } from "../lib/domain/ports";
import { CLOSEST, dragMap, fitMap, mapLineAt, NUMBER, placeNames, placeNumbers, seenFrom, showsAll, zoomMap, type Box, type MapLine } from "../lib/domain/routeMap";
import { vectorsOf, type Point } from "../lib/domain/voyageRoute";
import { loadLand, type Land } from "../lib/mapImages";

export interface RouteMapProps {
  from: Port;
  to: Port;
  routes: { key: string; points: Point[] }[];
  selected: string | null;
  /** Points the user placed, shown on the map. */
  via: Point[];
  onSelect: (key: string) => void;
  /** A click on the map that is not on a line or a point. */
  onAddPoint: (point: Point) => void;
  onRemovePoint: (index: number) => void;
}

// As on the large globe.
const SEA = "#0c2a2f";
const LAND = "#4a5759";
const COURSE = "#ee8bd6";
const OTHER = "#dcebea";
const EDGE = "rgba(6, 20, 23, 0.7)";

const ZOOM_STEP = 1.8;
const MOVE_MS = 500;
/** Degrees per press of an arrow key, on the whole globe. */
const KEY_STEP = 12;
/** A press that moves less than this many pixels is a click. */
const STILL = 4;
/** Room around a line to click on it, in pixels. */
const REACH = 9;

function pathOf(shapes: Shape[], view: View, size: Size): Path2D {
  const path = new Path2D();
  if (traceShapes(path, shapes, view, sightOf(view, size))) {
    path.moveTo(view.radius, 0);
    path.arc(0, 0, view.radius, 0, 2 * Math.PI);
  }
  return path;
}

function drawGlobe(ctx: CanvasRenderingContext2D, land: Land | null, view: View, size: Size, dpr: number) {
  const { radius } = view;
  const disc = new Path2D();
  disc.arc(0, 0, radius, 0, 2 * Math.PI);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, size.width, size.height);
  ctx.translate(size.width / 2, size.height / 2);
  const glow = ctx.createRadialGradient(0, 0, radius, 0, 0, radius + 14);
  glow.addColorStop(0, "rgba(143, 216, 210, 0.2)");
  glow.addColorStop(1, "rgba(143, 216, 210, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(-size.width / 2, -size.height / 2, size.width, size.height);
  ctx.fillStyle = SEA;
  ctx.fill(disc);
  if (land) {
    ctx.fillStyle = LAND;
    ctx.fill(pathOf(land.land, view, size), "evenodd");
    ctx.fillStyle = SEA;
    ctx.fill(pathOf(land.lakes, view, size), "evenodd");
  }
  const shade = ctx.createRadialGradient(-radius * 0.25, -radius * 0.3, radius * 0.3, 0, 0, radius);
  shade.addColorStop(0, "rgba(3, 12, 14, 0)");
  shade.addColorStop(0.7, "rgba(3, 12, 14, 0.18)");
  shade.addColorStop(1, "rgba(3, 12, 14, 0.6)");
  ctx.fillStyle = shade;
  ctx.fill(disc);
}

/** The last line on top. */
function drawLines(ctx: CanvasRenderingContext2D, lines: MapLine[], selected: string | null, hovered: string | null, view: View) {
  const seen = seenFrom(view);
  ctx.lineJoin = ctx.lineCap = "round";
  for (const { key, points } of lines) {
    const path = new Path2D();
    let open = false;
    for (const { x, y, front } of points.map(seen)) {
      if (front > 0) {
        if (open) path.lineTo(x, y);
        else path.moveTo(x, y);
      }
      open = front > 0;
    }
    const width = key === selected ? 3.5 : key === hovered ? 2.75 : 1.75;
    ctx.setLineDash([]);
    ctx.strokeStyle = EDGE;
    ctx.lineWidth = width + 2.5;
    ctx.stroke(path);
    ctx.setLineDash(key === selected ? [] : [5, 5]);
    ctx.strokeStyle = key === selected ? COURSE : key === hovered ? "#ffffff" : OTHER;
    ctx.lineWidth = width;
    ctx.stroke(path);
  }
  ctx.setLineDash([]);
}

const portKey = (port: Port) => `${port.id} ${port.name}`;
const at = ({ x, y }: { x: number; y: number }) => ({ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` });

/** The + and − in the corner, see .map-buttons. */
const buttonsBox = ({ width, height }: Size): Box => ({ x: width / 2 - 49, y: 29 - height / 2, w: 82, h: 42 });

/** A small map to choose a route on. */
export function RouteMap({ from, to, routes, selected, via, onSelect, onAddPoint, onRemovePoint }: RouteMapProps) {
  const m = t.voyages.route;
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<Size | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [land, setLand] = useState<Land | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const animation = useRef(0);
  /** Where an animation is going, or else the view as it is. */
  const goal = useRef<View | null>(null);
  const press = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);
  const numbered = useRef<ReadonlyMap<string, Vector>>(new Map());

  const lines = useMemo(() => routes.map(({ key, points }) => ({ key, points: vectorsOf(points), text: points.join(" ") })), [routes]);
  const ends = `${portKey(from)} > ${portKey(to)}`;

  const show = useCallback((change: (view: View) => View) => {
    cancelAnimationFrame(animation.current);
    setView((v) => (v ? (goal.current = change(v)) : v));
  }, []);

  const moveTo = useCallback((begin: View, target: View) => {
    cancelAnimationFrame(animation.current);
    goal.current = target;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return setView(target);
    const start = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, Math.max(0, now - start) / MOVE_MS);
      setView(p < 1 ? between(begin, target, p < 0.5 ? 4 * p ** 3 : 1 - (2 - 2 * p) ** 3 / 2) : target);
      if (p < 1) animation.current = requestAnimationFrame(step);
    };
    animation.current = requestAnimationFrame(step);
  }, []);

  useEffect(() => {
    loadLand().then(setLand, (err) => console.error("Could not read the coastlines", err));
    return () => cancelAnimationFrame(animation.current);
  }, []);

  useEffect(() => {
    const el = frame.current!;
    const observer = new ResizeObserver(() => el.clientWidth > 0 && setSize({ width: el.clientWidth, height: el.clientHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  /** What was on the map before, to tell what is new. */
  const known = useRef<{ ends: string; lines: typeof lines; points: Vector[]; size: Size } | null>(null);
  const now = useRef<View | null>(null);
  useEffect(() => {
    now.current = view;
  });
  // The view stays as the user put it, except for other ports, or a line that would not be seen.
  useEffect(() => {
    if (!size) return;
    const points = [toVector(from), toVector(to), ...vectorsOf(via), ...lines.flatMap((line) => line.points)];
    const before = known.current;
    known.current = { ends, lines, points, size };
    const current = goal.current;
    if (!current || !now.current || before?.ends !== ends) {
      cancelAnimationFrame(animation.current);
      setView((goal.current = fitMap(points, size)));
      return;
    }
    const added = lines.filter((line) => !before.lines.some((b) => b.text === line.text));
    const unseen = added.some((line) => !line.points.some((point) => showsAll(current, [point], size)));
    if (unseen || (showsAll(current, before.points, before.size) && !showsAll(current, points, size))) moveTo(now.current, fitMap(points, size));
    else if (before.size !== size) show((v) => zoomMap(v, 1, 0, 0, size));
  }, [ends, from, to, lines, via, size, moveTo, show]);

  // The chosen one on top, and else the first.
  const stacked = useMemo(() => [...lines].reverse().sort((a, b) => Number(a.key === selected) - Number(b.key === selected)), [lines, selected]);

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx || !size || !view) return;
    const dpr = window.devicePixelRatio || 1;
    const [w, h] = [Math.round(size.width * dpr), Math.round(size.height * dpr)];
    if (el.width !== w || el.height !== h) [el.width, el.height] = [w, h];
    drawGlobe(ctx, land, view, size, dpr);
    drawLines(ctx, stacked, selected, hovered, view);
  }, [land, stacked, selected, hovered, view, size]);

  const zoomBy = useCallback((factor: number, dx: number, dy: number) => {
    const el = frame.current!;
    show((v) => zoomMap(v, factor, dx, dy, { width: el.clientWidth, height: el.clientHeight }));
  }, [show]);

  const fromMiddle = (e: { clientX: number; clientY: number }) => {
    const box = frame.current!.getBoundingClientRect();
    return [e.clientX - box.left - box.width / 2, e.clientY - box.top - box.height / 2] as const;
  };

  // Not through React, which cannot stop the page from scrolling along.
  useEffect(() => {
    const el = frame.current!;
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

  const lineAt = (e: PointerEvent) => (view ? mapLineAt([...stacked].reverse(), view, ...fromMiddle(e), REACH) : null);
  const onButton = (e: PointerEvent) => (e.target as Element).closest("button") !== null;

  const onPointerDown = (e: PointerEvent) => {
    // A second finger: not a click any more.
    if (press.current) press.current.moved = true;
    if (press.current || e.button !== 0 || onButton(e)) return;
    press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent) => {
    const from = press.current;
    if (!from) return setHovered(onButton(e) ? ((e.target as Element).closest<HTMLElement>("[data-line]")?.dataset.line ?? null) : lineAt(e));
    if (from.id !== e.pointerId || !size) return;
    const [dx, dy] = [e.clientX - from.x, e.clientY - from.y];
    if (!from.moved && Math.hypot(dx, dy) < STILL) return;
    press.current = { id: from.id, x: e.clientX, y: e.clientY, moved: true };
    show((v) => dragMap(v, dx, dy, size));
  };
  const onPointerUp = (e: PointerEvent) => {
    const from = press.current;
    if (from?.id !== e.pointerId) return;
    press.current = null;
    if (from.moved || !view) return;
    const key = lineAt(e);
    if (key !== null) return onSelect(key);
    const place = unproject(view, ...fromMiddle(e));
    if (place) onAddPoint([Math.round(place.lat * 1000) / 1000, Math.round(place.lon * 1000) / 1000]);
  };
  const onPointerCancel = (e: PointerEvent) => {
    if (press.current?.id === e.pointerId) press.current = null;
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget || !size || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "+" || e.key === "=") zoomBy(ZOOM_STEP, 0, 0);
    else if (e.key === "-") zoomBy(1 / ZOOM_STEP, 0, 0);
    else {
      const [east, north] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key] ?? [0, 0];
      if (!east && !north) return;
      const step = (KEY_STEP * Math.PI * wholeRadius(size)) / 180;
      show((v) => dragMap(v, -east * step, north * step, size));
    }
    e.preventDefault();
  };

  const seen = view && seenFrom(view);
  const inWindow = ({ x, y, front }: { x: number; y: number; front: number }) => front > 0.03 && size !== null && Math.abs(x) < size.width / 2 && Math.abs(y) < size.height / 2;
  const points = seen ? vectorsOf(via).map((v, index) => ({ index, ...seen(v) })).filter(inWindow) : [];
  const ports = seen ? (portKey(from) === portKey(to) ? [from] : [from, to]).map((port) => ({ name: port.name, spot: seen(toVector(port)) })).filter((p) => inWindow(p.spot)) : [];
  const taken = size ? [buttonsBox(size), ...points.map(({ x, y }) => ({ x, y, w: 20, h: 20 }))] : [];
  const names = view && size ? placeNames(ports, lines, view, size, taken) : [];
  const numbers = view && size ? placeNumbers(lines, view, size, [...taken, ...names.map((n) => n.box), ...ports.map(({ spot }) => ({ x: spot.x, y: spot.y, w: 14, h: 14 }))], numbered.current) : null;
  useEffect(() => {
    if (numbers) numbered.current = numbers;
  });

  return (
    <div
      ref={frame}
      className={`route-map${hovered !== null ? " on-line" : ""}`}
      role="group"
      tabIndex={0}
      aria-label={m.map}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onPointerLeave={() => setHovered(null)}
    >
      <canvas ref={canvas} aria-hidden="true" />
      {ports.map(({ name, spot }, i) => (
        <div key={name} className="route-port" style={at(spot)}>
          <i aria-hidden="true" />
          <span className={names[i].side}>{name}</span>
        </div>
      ))}
      {routes.map(({ key }, i) => {
        const place = numbers?.get(key);
        return (
          place && (
            <button
              key={key}
              type="button"
              data-line={key}
              className="route-number"
              style={{ ...at(seen!(place)), width: NUMBER, height: NUMBER }}
              aria-label={m.option(i + 1)}
              aria-pressed={key === selected}
              title={m.option(i + 1)}
              onFocus={() => setHovered(key)}
              onBlur={() => setHovered(null)}
              onClick={() => onSelect(key)}
            >
              {i + 1}
            </button>
          )
        );
      })}
      {points.map((point) => (
        <button
          key={point.index}
          type="button"
          className="route-point"
          style={at(point)}
          aria-label={via.length > 1 ? `${m.removePoint} ${point.index + 1}` : m.removePoint}
          title={m.removePoint}
          onClick={() => {
            // The button goes, and the focus with it.
            frame.current?.focus({ preventScroll: true });
            onRemovePoint(point.index);
          }}
        >
          <i aria-hidden="true" />
        </button>
      ))}
      <div className="map-buttons">
        <button type="button" className="icon-btn" aria-label={t.voyages.globe.zoomIn} title={t.voyages.globe.zoomIn} disabled={view !== null && view.radius >= CLOSEST} onClick={() => zoomBy(ZOOM_STEP, 0, 0)}>
          +
        </button>
        <button type="button" className="icon-btn" aria-label={t.voyages.globe.zoomOut} title={t.voyages.globe.zoomOut} disabled={view !== null && size !== null && view.radius <= wholeRadius(size)} onClick={() => zoomBy(1 / ZOOM_STEP, 0, 0)}>
          −
        </button>
      </div>
    </div>
  );
}
