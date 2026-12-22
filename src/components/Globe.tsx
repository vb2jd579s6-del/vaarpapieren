import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { language, t } from "../i18n";
import { getDb } from "../lib/db/connection";
import { addBerth, deleteBerth, updateBerth, type BerthInput } from "../lib/db/berths";
import { getSetting, setSetting, SETTING_KEYS } from "../lib/db/settings";
import { updateVessel } from "../lib/db/vessels";
import { berthsPerVisit, isWithin, MAX_BREADTH, MAX_LENGTH, metresPerPixel, parseHeading, parseMetres, shifted, shipView, type Berth } from "../lib/domain/berths";
import { formatDate, parseDisplayDate, todayIso } from "../lib/domain/dates";
import type { Port } from "../lib/domain/ports";
import {
  between, circleRing, CONTINENT_RADIUS, distance, dragBy, fitView, fromMercator, limitView, MAP_REACH, maxRadius, moveBy, project, sightOf, tilesAround, toVector, traceRing, traceShapes, turned, turnTo,
  wholeRadius, zoomAt, type LatLon, type Shape, type Size, type Turn, type View,
} from "../lib/domain/globe";
import { areaPoints, areaView, closeView, DRAWN_FROM, mapId, type MapArea } from "../lib/domain/portMap";
import { PHOTO_KINDS, photoSource, photoStrength, type PhotoSource } from "../lib/domain/portPhoto";
import { pointAt } from "../lib/domain/routes";
import { partSailed, SHIP_MS, shipPart } from "../lib/domain/underWay";
import type { Vessel } from "../lib/domain/vessels";
import type { PortVisit, VisitedPort } from "../lib/domain/visitedPorts";
import { openPairs, pairKey, voyageLines, type VoyageLine } from "../lib/domain/voyageLines";
import { parseTime, type Voyage } from "../lib/domain/voyages";
import { drawPortMap, MAP_LAND, MAP_SEA, type Box, type Circle } from "../lib/drawPortMap";
import { drawPortPhoto } from "../lib/drawPortPhoto";
import { drawLineShip, drawnLine, drawVoyageLines, lineAt, type DrawnLine } from "../lib/drawVoyageLines";
import { loadLand, satelliteTile, TILE_SIZE, TILE_ZOOMS, type Land } from "../lib/mapImages";
import { answerQuestion, cancelPortMap, downloadPlan, findPortMaps, leavePortMaps, onPortMaps, photoPlan, planPortMap, planPortPhoto, portMaps, readPortMap, stopPortMap, type SavedPhoto } from "../lib/portMaps";
import { countryName } from "../lib/ports";
import { useVoyageLines } from "../lib/useVoyageLines";
import { BerthForm, checkBerth, draftSize, hasSize, type BerthDraft, type BerthErrors } from "./BerthForm";
import { ConfirmDialog } from "./ConfirmDialog";
import { RouteCard } from "./RouteCard";
import { RouteDialog } from "./RouteDialog";
import { Ships, type Ship } from "./Ships";

interface Place extends VisitedPort {
  port: Port;
  key: string;
  /** What its drawn map covers, when that is on this computer. */
  area: MapArea | undefined;
  photo: SavedPhoto | undefined;
  /** The same as points, or that of the photo when there is no map: along this water, a strip lights up. */
  strip: LatLon[];
}

const placeKey = (port: Port) => `${port.id} ${port.name}`;

const SEA = "#0c2a2f";
const LAND = "#4a5759";
const RING = "#8fd8d2";
const RING_SELECTED = "#ee8bd6";

const VISITS_SHOWN = 4;
const ZOOM_STEP = 1.8;
const MOVE_MS = 700;
/** Degrees per press of an arrow key, on the whole globe. */
const KEY_STEP = 12;

/** The lit circle around a port, as an angle on the globe; it grows with the zoom, from a coin to a coast. */
const reachOf = (radius: number) => Math.min(45, 7 + radius / 38) / radius;

/** The land or lakes in view as one path, with the globe's middle at 0, 0. */
function pathOf(shapes: Shape[], view: View, size: Size): Path2D {
  const path = new Path2D();
  if (traceShapes(path, shapes, view, sightOf(view, size))) {
    path.moveTo(view.radius, 0);
    path.arc(0, 0, view.radius, 0, 2 * Math.PI);
  }
  return path;
}

/** Per zoom level, pieces of 1/PIECES of the world: small enough to be flat on the globe. */
const PIECES: Record<(typeof TILE_ZOOMS)[number], number> = { 3: 128, 5: 256 };

/** Lays a satellite tile on the globe piece by piece, only where it touches one of the places. */
function drawTile(ctx: CanvasRenderingContext2D, image: HTMLImageElement, zoom: (typeof TILE_ZOOMS)[number], tile: { x: number; y: number }, near: readonly LatLon[], reach: number, turn: Turn, radius: number) {
  const pieces = PIECES[zoom] / 2 ** zoom;
  const cut = TILE_SIZE / pieces;
  // A piece reaches at most this far from its own middle.
  const enough = Math.cos(Math.min(Math.PI, reach + (Math.SQRT1_2 * 2 * Math.PI) / PIECES[zoom]));
  const centres = near.map(toVector);
  const at = (i: number, j: number) => toVector(fromMercator((tile.x + i / pieces) / 2 ** zoom, (tile.y + j / pieces) / 2 ** zoom));
  for (let j = 0; j < pieces; j++) {
    for (let i = 0; i < pieces; i++) {
      const [mx, my, mz] = at(i + 0.5, j + 0.5);
      if (!centres.some(([x, y, z]) => x * mx + y * my + z * mz > enough)) continue;
      const [a, b, c, d] = [turned(turn, at(i, j)), turned(turn, at(i + 1, j)), turned(turn, at(i, j + 1)), turned(turn, at(i + 1, j + 1))];
      if (a[2] < 0 && b[2] < 0 && c[2] < 0 && d[2] < 0) continue;
      const [ux, uy] = [((b[0] - a[0] + d[0] - c[0]) / 2) * radius, (-(b[1] - a[1] + d[1] - c[1]) / 2) * radius];
      const [vx, vy] = [((c[0] - a[0] + d[0] - b[0]) / 2) * radius, (-(c[1] - a[1] + d[1] - b[1]) / 2) * radius];
      const [x, y] = [((a[0] + b[0] + c[0] + d[0]) / 4) * radius, (-(a[1] + b[1] + c[1] + d[1]) / 4) * radius];
      ctx.save();
      ctx.transform(ux / cut, uy / cut, vx / cut, vy / cut, x - (ux + vx) / 2, y - (uy + vy) / 2);
      // Slightly larger, against hairlines between the pieces.
      const more = (0.7 * cut) / Math.max(1, Math.min(Math.hypot(ux, uy), Math.hypot(vx, vy)));
      ctx.drawImage(image, i * cut, j * cut, cut, cut, -more / 2, -more / 2, cut + more, cut + more);
      ctx.restore();
    }
  }
}

function draw(ctx: CanvasRenderingContext2D, land: Land | null, places: Place[], selected: string | null, photos: boolean, view: View, size: Size, dpr: number, onReady: () => void) {
  const { radius } = view;
  const disc = new Path2D();
  disc.arc(0, 0, radius, 0, 2 * Math.PI);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, size.width, size.height);
  ctx.translate(size.width / 2, size.height / 2);

  // A thin glow, so the globe stands out from the page.
  const glow = ctx.createRadialGradient(0, 0, radius, 0, 0, radius + 14);
  glow.addColorStop(0, "rgba(143, 216, 210, 0.2)");
  glow.addColorStop(1, "rgba(143, 216, 210, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(-size.width / 2, -size.height / 2, size.width, size.height);

  const paths = land && { land: pathOf(land.land, view, size), lakes: pathOf(land.lakes, view, size) };
  const paint = (sea: string, ground: string) => {
    ctx.fillStyle = sea;
    ctx.fill(disc);
    if (!paths) return;
    ctx.fillStyle = ground;
    ctx.fill(paths.land, "evenodd");
    ctx.fillStyle = sea;
    ctx.fill(paths.lakes, "evenodd");
  };
  paint(SEA, LAND);

  // Darker towards the edge, which makes it a ball.
  const shade = ctx.createRadialGradient(-radius * 0.25, -radius * 0.3, radius * 0.3, 0, 0, radius);
  shade.addColorStop(0, "rgba(3, 12, 14, 0)");
  shade.addColorStop(0.7, "rgba(3, 12, 14, 0.18)");
  shade.addColorStop(1, "rgba(3, 12, 14, 0.6)");
  const shadeDisc = () => {
    ctx.fillStyle = shade;
    ctx.fill(disc);
  };
  shadeDisc();

  const reach = reachOf(radius);
  const turn = turnTo(view);
  const inWindow = (at: { x: number; y: number }, r: number) => Math.abs(at.x) < size.width / 2 + r && Math.abs(at.y) < size.height / 2 + r;
  const drawn = radius > DRAWN_FROM;
  const lit: Place[] = [];
  const circles: { key: string; path: Path2D; strip: Circle[] }[] = [];
  for (const place of places) {
    const at = project(view, place.port);
    const r = reach * radius;
    const path = new Path2D();
    const strip: Circle[] = [];
    if (at.front > -Math.sin(reach) && inWindow(at, r)) {
      // All arcs go around the same way, or the parts they share would be holes.
      if (drawn) path.arc(at.x, at.y, r, 0, 2 * Math.PI);
      else traceRing(path, circleRing(place.port, reach), turn, radius);
      path.closePath();
      strip.push({ x: at.x, y: at.y, r });
    }
    // Along the water of a port with a map: so close by, circles on the globe are circles in the window.
    if (drawn) {
      const wide = MAP_REACH * radius;
      for (const point of place.strip) {
        const { x, y, front } = project(view, point);
        if (front <= 0 || !inWindow({ x, y }, wide)) continue;
        path.moveTo(x + wide, y);
        path.arc(x, y, wide, 0, 2 * Math.PI);
        strip.push({ x, y, r: wide });
      }
    }
    if (strip.length === 0) continue;
    lit.push(place);
    circles.push({ key: place.key, path, strip });
  }
  if (lit.length === 0) return;

  // Rings first: the light covers their inner half, so touching circles become one shape.
  ctx.lineWidth = 4;
  for (const c of [...circles].sort((a, b) => Number(a.key === selected) - Number(b.key === selected))) {
    ctx.strokeStyle = c.key === selected ? RING_SELECTED : RING;
    ctx.stroke(c.path);
  }
  ctx.save();
  const light = new Path2D();
  for (const c of circles) light.addPath(c.path);
  ctx.clip(light);

  // Closer by, the satellite image is only a blur: the downloaded map, or else just the coast.
  if (drawn) {
    paint(MAP_SEA, MAP_LAND);
    const names = lit.map(({ port }): Box => ({ ...project(view, port), w: 90, h: 64 }));
    const labels: (() => void)[] = [];
    lit.forEach((place, i) => {
      const { area, photo, port, strip } = place;
      if (!area && !photo) return;
      ctx.save();
      ctx.clip(circles[i].path);
      if (area) {
        readPortMap(mapId(port), onReady);
        labels.push(drawPortMap(ctx, strip, view, size, circles[i].strip, language, names));
      }
      if (photo && photos) drawPortPhoto(ctx, mapId(port), port, photo.area, view, size, dpr, onReady);
      ctx.restore();
    });
    ctx.restore();
    for (const draw of labels) draw();
    return;
  }

  const sharp = 2 * Math.PI * radius * dpr > TILE_SIZE * 2 ** TILE_ZOOMS[0];
  const layers = (sharp ? TILE_ZOOMS : TILE_ZOOMS.slice(0, 1)).map((zoom) => {
    const tiles = new Map<string, { x: number; y: number; near: LatLon[] }>();
    for (const { port } of lit) {
      for (const { x, y } of tilesAround(port, reach, zoom)) {
        const tile = tiles.get(`${x} ${y}`);
        if (tile) tile.near.push(port);
        else tiles.set(`${x} ${y}`, { x, y, near: [port] });
      }
    }
    return { zoom, tiles: [...tiles.values()].map((tile) => ({ ...tile, image: satelliteTile(zoom, tile.x, tile.y, onReady) })) };
  });
  // Only what is seen: the coast on the land map and the coarse image are for where a sharper one is
  // missing, so a port always lights up.
  const first = layers.map((layer) => layer.tiles.every((tile) => tile.image)).lastIndexOf(true);
  if (first < 0) paint(MAP_SEA, MAP_LAND);
  for (const { zoom, tiles } of layers.slice(Math.max(0, first))) {
    for (const tile of tiles) if (tile.image) drawTile(ctx, tile.image, zoom, tile, tile.near, reach, turn, radius);
  }
  ctx.restore();
}

/** The strip that a map or photo would cover, in white, to see its size before downloading it. */
function drawPlan(ctx: CanvasRenderingContext2D, points: LatLon[], reach: number, view: View) {
  const wide = Math.max(2, reach * view.radius);
  const path = new Path2D();
  for (const point of points) {
    const { x, y, front } = project(view, point);
    if (front <= 0) continue;
    path.moveTo(x + wide, y);
    path.arc(x, y, wide, 0, 2 * Math.PI);
  }
  // Not see-through: one even white, also over the lit circle of the port.
  ctx.fillStyle = "#f4f7f7";
  ctx.fill(path);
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

/** The source, as its terms ask for: with links, and in these words. */
const MAP_SOURCE = [
  ["OpenFreeMap", "https://openfreemap.org"],
  ["© OpenMapTiles", "https://www.openmaptiles.org/"],
  ["Data from OpenStreetMap", "https://www.openstreetmap.org/copyright"],
] as const;

/** The same for the photos. */
const PHOTO_CREDITS: Record<PhotoSource, readonly (readonly [text: string, url?: string])[]> = {
  pdok: [["Beeldmateriaal.nl", "https://www.beeldmateriaal.nl/"], ["PDOK", "https://www.pdok.nl/"], ["CC BY 4.0", "https://creativecommons.org/licenses/by/4.0/"]],
  eox: [
    ["EOxCloudless https://cloudless.eox.at", "https://cloudless.eox.at"],
    ["by"],
    ["EOX IT Services GmbH", "https://eox.at"],
    ["(Contains modified Copernicus Sentinel data 2016 & 2017)"],
    ["CC BY 4.0", "https://creativecommons.org/licenses/by/4.0/"],
  ],
};

function selectedId(places: Place[], selected: string | null): string | null {
  const place = places.find((p) => p.key === selected);
  return place ? mapId(place.port) : null;
}

const berthTime = (b: Berth) => t.voyages.since([formatDate(b.since_date), b.since_time].filter(Boolean).join(" "));

/** The card of a port, with its margin: a vessel to place is shown next to it. */
const CARD_WIDTH = 330;

/** How often the vessels under way are put where they should be by now. */
const POSITION_MS = 5 * 60_000;

interface LineShipsProps {
  lines: VoyageLine[];
  /** The same lines, in the same order. */
  drawn: DrawnLine[];
  voyages: Voyage[];
  view: View;
  size: Size;
  /** Not while the globe is too close by for the lines. */
  shown: boolean;
}

/** The vessels under way: they sail from the port of departure to where they probably are, and stay there. On a canvas of its own, so the globe is not drawn again for every step. */
function LineShips({ lines, drawn, voyages, view, size, shown }: LineShipsProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  /** Per voyage, when its vessel set off in the drawing. */
  const begun = useRef(new Map<number, number>());
  const [time, setTime] = useState(0);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!shown) return;
    setNow(new Date());
    const timer = window.setInterval(() => setNow(new Date()), POSITION_MS);
    return () => window.clearInterval(timer);
  }, [shown]);

  const ships = useMemo(() => {
    // One per voyage, on the shortest of its possible lines.
    const shortest = new Map<number, { voyage: Voyage; nm: number; line: DrawnLine }>();
    lines.forEach(({ nm, voyages: own }, i) => {
      for (const voyage of own) if (nm < (shortest.get(voyage.id)?.nm ?? Infinity)) shortest.set(voyage.id, { voyage, nm, line: drawn[i] });
    });
    return [...shortest.values()].flatMap(({ voyage, nm, line }) => {
      const part = partSailed(voyage, nm, voyages, now);
      return part === null ? [] : [{ voyage, line, part }];
    });
  }, [lines, drawn, voyages, now]);

  useEffect(() => {
    if (!shown || ships.length === 0) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const { voyage } of ships) if (!begun.current.has(voyage.id)) begun.current.set(voyage.id, still ? -Infinity : performance.now());
    const end = Math.max(...ships.map(({ voyage }) => begun.current.get(voyage.id)!)) + SHIP_MS;
    let frame = 0;
    const step = () => {
      const at = performance.now();
      setTime(at);
      if (at < end) frame = requestAnimationFrame(step);
    };
    step();
    return () => cancelAnimationFrame(frame);
  }, [ships, shown]);

  const sailing = shown
    ? ships.flatMap(({ voyage, line, part }) => {
        const start = begun.current.get(voyage.id);
        return start === undefined ? [] : [{ voyage, line, part: shipPart(time - start, part) }];
      })
    : [];
  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    [el.width, el.height] = [Math.round(size.width * dpr), Math.round(size.height * dpr)];
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.translate(size.width / 2, size.height / 2);
    for (const { line, part } of sailing) drawLineShip(ctx, line, part, view);
  });

  if (sailing.length === 0) return null;
  const turn = turnTo(view);
  return (
    <>
      <canvas ref={canvas} className="line-ships" aria-hidden="true" />
      {sailing.map(({ voyage, line, part }) => {
        const [x, y, front] = turned(turn, pointAt(line.points, part).at);
        const label = t.voyages.route.shipHere(voyage.vessel_name);
        return (
          front > 0 && (
            <span key={voyage.id} className="line-ship" role="img" aria-label={label} title={label} data-line={drawn.indexOf(line)} style={{ transform: `translate(-50%, -50%) translate(${x * view.radius}px, ${-y * view.radius}px)` }} />
          )
        );
      })}
    </>
  );
}

/** Further than this, in pixels, is a drag and not a click. */
const CLICK_REACH = 5;

interface GlobeProps {
  visited: VisitedPort[];
  /** The visited ports and those a vessel is on its way to: where lines can start and end. */
  ends: VisitedPort[];
  voyages: Voyage[];
  berths: Berth[];
  vessels: Vessel[];
  /** A berth, the size of a vessel or the route of a voyage was changed. */
  onChange: () => Promise<void>;
}

/** A globe in grey to turn around, lit up around every port the user has been to. */
export function Globe({ visited, ends, voyages, berths, vessels, onChange }: GlobeProps) {
  const m = t.voyages.globe;
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<Size | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [land, setLand] = useState<Land | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  /** Goes up when a satellite tile has arrived, to draw again. */
  const [ready, setReady] = useState(0);
  /** Whether the photos of ports are shown, or the drawn maps beneath them. */
  const [photos, setPhotos] = useState(true);
  /** Whether the lines between ports are shown; null until the setting is read. */
  const [showRoutes, setShowRoutes] = useState<boolean | null>(null);
  /** The visit whose berths are shown, of the chosen port: the newest is 0. */
  const [visit, setVisit] = useState(0);
  const [allVisits, setAllVisits] = useState(false);
  const [draft, setDraft] = useState<BerthDraft | null>(null);
  const [errors, setErrors] = useState<BerthErrors>({});
  const [deleting, setDeleting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const animation = useRef(0);
  const drag = useRef<{ x: number; y: number; far: number; line: string | null } | null>(null);
  /** The chosen line, by its key, or by a voyage on it when a new route gave it another one. */
  const [picked, setPicked] = useState<{ key: string | null; voyage: number | null } | null>(null);
  /** The voyage whose route is being chosen. */
  const [routing, setRouting] = useState<{ voyage: Voyage; from: Port; to: Port } | null>(null);
  /** The pointer is over a line. */
  const [over, setOver] = useState(false);

  const maps = useSyncExternalStore(onPortMaps, portMaps);
  const places = useMemo(
    () =>
      visited.flatMap((v): Place[] => {
        if (!v.port) return [];
        const area = maps.saved.get(mapId(v.port))?.area;
        const photo = maps.photos.get(mapId(v.port));
        const covered = area ?? photo?.area;
        return [{ ...v, port: v.port, key: placeKey(v.port), area, photo, strip: covered ? [v.port, ...areaPoints(covered)] : [] }];
      }),
    [visited, maps.saved, maps.photos],
  );
  const lines = useVoyageLines(voyages, ends, showRoutes === true);
  const drawnLines = useMemo(() => lines.map(drawnLine), [lines]);
  const today = todayIso();
  /** Also while the lines are hidden: those with a chosen route, and those for which routes are proposed. */
  const hasLines = useMemo(() => openPairs(voyages, ends, today).length > 0 || voyageLines(voyages, ends, new Map(), today).length > 0, [voyages, ends, today]);
  const linesShown = showRoutes === true && view !== null && view.radius <= DRAWN_FROM;
  const line = picked && (lines.find((l) => l.key === picked.key) ?? lines.find((l) => l.voyages.some((v) => v.id === picked.voyage)));
  const lineKey = line?.key;
  /** The lines that stand out: the chosen one, or those of the chosen port. */
  const strong = useMemo(() => {
    if (lineKey !== undefined) return new Set([lineKey]);
    return selected === null ? null : new Set(lines.filter(({ from, to }) => [placeKey(from), placeKey(to)].includes(selected)).map((l) => l.key));
  }, [lines, lineKey, selected]);
  const plan = maps.plan && maps.plan.id === selectedId(places, selected) ? maps.plan : null;
  const planned = useMemo(() => (plan ? areaPoints(plan.area) : []), [plan]);
  const mapped = useMemo(() => [...places.flatMap((p) => p.strip), ...planned], [places, planned]);
  /** For after a download, when the user may have chosen another port or have left. */
  const latest = useRef<{ selected: string | null; moveTo: (view: View) => void } | null>(null);
  const unplaced = visited.filter((v) => !v.port).map((v) => v.ref.name);

  useEffect(() => {
    loadLand().then(setLand, (err) => console.error("Could not read the coastlines", err));
    getDb()
      .then((db) => getSetting(db, SETTING_KEYS.globeRoutes))
      .then((saved) => setShowRoutes(saved !== "0"), () => setShowRoutes(true));
    findPortMaps().catch((err) => console.error("Could not list the maps", err));
    return () => {
      cancelAnimationFrame(animation.current);
      latest.current = null;
      leavePortMaps();
    };
  }, []);

  useEffect(() => {
    const el = frame.current!;
    const observer = new ResizeObserver(() => el.clientWidth > 0 && setSize({ width: el.clientWidth, height: el.clientHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Opens on all visited ports together; after that a resize keeps the view.
  useEffect(() => {
    if (size) setView((v) => (v ? limitView(v, size, mapped) : fitView(places.map((p) => p.port), size)));
  }, [size, places, mapped]);

  const redraw = useCallback(() => setReady((n) => n + 1), []);
  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx || !size || !view) return;
    const dpr = window.devicePixelRatio || 1;
    const [w, h] = [Math.round(size.width * dpr), Math.round(size.height * dpr)];
    if (el.width !== w || el.height !== h) [el.width, el.height] = [w, h];
    draw(ctx, land, places, selected, photos, view, size, dpr, redraw);
    // Not over the drawn map of a port: there, a straight line over the quays says nothing.
    if (linesShown) drawVoyageLines(ctx, drawnLines, strong, view);
    if (plan) drawPlan(ctx, planned, plan.reach, view);
  }, [land, plan, planned, places, selected, photos, drawnLines, strong, linesShown, view, size, ready, redraw]);

  const zoomBy = useCallback((factor: number, dx: number, dy: number) => {
    cancelAnimationFrame(animation.current);
    const el = frame.current!;
    setView((v) => v && zoomAt(v, factor, dx, dy, { width: el.clientWidth, height: el.clientHeight }, mapped));
  }, [mapped]);

  // Not through React, which cannot stop the page from scrolling along.
  useEffect(() => {
    const el = frame.current!;
    const fromMiddle = (e: { clientX: number; clientY: number }) => {
      const box = el.getBoundingClientRect();
      return [e.clientX - box.left - box.width / 2, e.clientY - box.top - box.height / 2] as const;
    };
    const onWheel = (e: WheelEvent) => {
      if ((e.target as Element).closest(".map-card")) return; // may have to scroll itself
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
    const goal = limitView(target, size, mapped);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return setView(goal);
    const begin = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, Math.max(0, now - begin) / MOVE_MS);
      setView(between(view, goal, p < 0.5 ? 4 * p ** 3 : 1 - (2 - 2 * p) ** 3 / 2));
      if (p < 1) animation.current = requestAnimationFrame(step);
    };
    animation.current = requestAnimationFrame(step);
  };

  const select = (key: string | null) => {
    setSelected(key);
    setVisit(0);
    setAllVisits(false);
    setPicked(null);
  };
  const pickLine = (key: string) => {
    select(null);
    setPicked({ key, voyage: null });
  };
  const pickRoute = ({ key, from, to }: VoyageLine, voyage: Voyage) => {
    setPicked({ key, voyage: voyage.id });
    setRouting({ voyage, from, to });
  };
  const choose = (place: Place) => {
    select(place.key);
    if (view) moveTo({ lat: place.port.lat, lon: place.port.lon, radius: view.radius < CONTINENT_RADIUS * 0.7 ? CONTINENT_RADIUS : view.radius });
  };

  useEffect(() => {
    latest.current = { selected, moveTo };
  });

  const show = (place: Place, { fairway, harbour }: MapArea) => {
    const now = latest.current;
    if (size && now?.selected === place.key) now.moveTo(areaView([place.port, ...areaPoints({ harbour, fairway })], size));
  };
  /** These three are all that uses the internet here, and only from their own buttons: first a look at the size, then the map. */
  const lookAt = async (place: Place, withFairway: boolean) => {
    const next = await planPortMap(place.port, withFairway);
    if (next) show(place, next.area);
  };
  const lookAtPhoto = async (place: Place, withFairway: boolean) => {
    const next = await planPortPhoto(place.port, place.port.country, withFairway);
    if (next) show(place, next.area);
  };
  const download = async (place: Place) => {
    const done = await downloadPlan();
    if (!done) return;
    if (photoPlan(done)) setPhotos(true);
    show(place, done.area);
  };
  const cancel = () => {
    cancelPortMap();
    if (view && !chosen?.area) moveTo({ ...view, radius: Math.min(view.radius, CONTINENT_RADIUS) });
  };

  const perVisit = useMemo(() => new Map(places.map((p) => [p.key, berthsPerVisit(berths, p.port, p.visits)])), [places, berths]);
  const vesselOf = (id: number) => vessels.find((v) => v.id === id)!;
  /** In every port with a map: the chosen visit, or else the last one with a berth. */
  const ships = places.flatMap((place): Ship[] => {
    const lists = perVisit.get(place.key)!;
    const list = place.strip.length === 0 ? [] : ((place.key === selected ? lists[visit] : lists.find((l) => l.length > 0)) ?? []);
    return list.flatMap((b, i): Ship[] => {
      const vessel = vesselOf(b.vessel_id);
      if (b.id === draft?.id || !hasSize(vessel)) return [];
      const label = [vessel.name, b.name, berthTime(b)].filter(Boolean).join(", ");
      return [{ key: String(b.id), label, lat: b.lat, lon: b.lon, heading: b.heading, length: vessel.length_m!, breadth: vessel.breadth_m!, number: list.length > 1 ? i + 1 : null, last: i === list.length - 1 }];
    });
  });

  /** How far right of the middle a vessel to place is shown, clear of the form. */
  const aside = size ? Math.max(0, Math.min(CARD_WIDTH / 2, CARD_WIDTH + 100 - size.width / 2)) : 0;
  const beside = (from: View): LatLon => shifted(from, from, aside, 0) ?? from;
  /** Opens the form for a berth, or for a new one: at the previous berth, or where one is looking. */
  const place = (at: Place, index: number, berth: Berth | null) => {
    if (!view || !size) return;
    const [stayed, list] = [at.visits[index], perVisit.get(at.key)![index]];
    const vessel = vesselOf(stayed.vessel_id);
    const from = berth ?? list[list.length - 1];
    const { length } = draftSize(vessel, { length: "", breadth: "" });
    const near = metresPerPixel(view) < length / 40 && at.strip.some((point) => distance(view, point) <= MAP_REACH);
    const { lat, lon } = from ?? (near ? beside(view) : at.port);
    const heading = Math.round(from?.heading ?? 90) % 360;
    const date = berth?.since_date ?? (from ? (isWithin(stayed, today) ? today : from.since_date) : (stayed.arrived ?? stayed.left));
    setErrors({});
    setSaveError(null);
    setDraft({ id: berth?.id ?? null, visit: stayed, lat, lon, heading, headingText: String(heading), date: formatDate(date), time: berth?.since_time ?? "", name: berth?.name ?? "", length: "", breadth: "" });
    if (from || !near) {
      const close = shipView({ lat, lon }, length);
      moveTo({ ...close, ...(shifted(close, close, -aside, 0) ?? {}) });
    }
  };
  const openShip = (key: string) => {
    for (const at of places) {
      const index = perVisit.get(at.key)!.findIndex((list) => list.some((b) => String(b.id) === key));
      if (index < 0) continue;
      if (at.key !== selected) select(at.key);
      setVisit(index);
      return place(at, index, perVisit.get(at.key)![index].find((b) => String(b.id) === key)!);
    }
  };
  const change = (patch: Partial<BerthDraft>) => {
    setDraft((d) => d && { ...d, ...patch });
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([field]) => !(field in patch))));
  };
  const toggleRoutes = () => {
    setShowRoutes(!showRoutes);
    getDb()
      .then((db) => setSetting(db, SETTING_KEYS.globeRoutes, showRoutes ? "0" : "1"))
      .catch((err) => console.error("Could not save whether to show the lines", err));
  };
  const store = async (action: () => Promise<void>) => {
    setSaving(true);
    setSaveError(null);
    try {
      await action();
      await onChange();
      setDraft(null);
    } catch (err) {
      setSaveError(t.common.error(String(err)));
    } finally {
      setSaving(false);
      setDeleting(false);
    }
  };
  const saveBerth = () => {
    const at = places.find((p) => p.key === selected);
    if (!draft || !at) return;
    const vessel = vesselOf(draft.visit.vessel_id);
    const found = checkBerth(draft, vessel);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    void store(async () => {
      const db = await getDb();
      if (!hasSize(vessel)) await updateVessel(db, vessel.id, { ...vessel, length_m: vessel.length_m ?? parseMetres(draft.length, MAX_LENGTH), breadth_m: vessel.breadth_m ?? parseMetres(draft.breadth, MAX_BREADTH) });
      const input: BerthInput = {
        vessel_id: vessel.id, port: at.port.name, port_id: at.port.id, since_date: parseDisplayDate(draft.date)!, since_time: draft.time.trim() ? parseTime(draft.time) : null,
        name: draft.name.trim() || null, lat: draft.lat, lon: draft.lon, heading: parseHeading(draft.headingText)!,
      };
      if (draft.id === null) await addBerth(db, input);
      else await updateBerth(db, draft.id, input);
    });
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button, .map-card, .map-plan, .map-ship")) return;
    cancelAnimationFrame(animation.current);
    const ship = (e.target as HTMLElement).closest<HTMLElement>(".line-ship");
    drag.current = { x: e.clientX, y: e.clientY, far: 0, line: ship && drawnLines[Number(ship.dataset.line)].key };
    setOver(false);
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  /** Not over the ports, buttons and cards, nor while a vessel is being placed. */
  const lineUnder = (e: PointerEvent): string | null => {
    if (!linesShown || !view || draft) return null;
    const box = e.currentTarget.getBoundingClientRect();
    return lineAt(drawnLines, view, e.clientX - box.left - box.width / 2, e.clientY - box.top - box.height / 2);
  };
  const onPointerMove = (e: PointerEvent) => {
    const from = drag.current;
    if (!from) return setOver(!(e.target as HTMLElement).closest("button, .map-card, .map-plan") && lineUnder(e) !== null);
    if (!size) return;
    const [dx, dy] = [e.clientX - from.x, e.clientY - from.y];
    drag.current = { ...from, x: e.clientX, y: e.clientY, far: from.far + Math.hypot(dx, dy) };
    setView((v) => v && dragBy(v, dx, dy, size, mapped));
  };
  const onPointerUp = (e: PointerEvent) => {
    const from = drag.current;
    drag.current = null;
    if (!from || from.far > CLICK_REACH) return;
    const key = from.line ?? lineUnder(e);
    if (key !== null) pickLine(key);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget || !size || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "+" || e.key === "=") zoomBy(ZOOM_STEP, 0, 0);
    else if (e.key === "-") zoomBy(1 / ZOOM_STEP, 0, 0);
    else {
      const [east, north] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key] ?? [0, 0];
      if (!east && !north) return;
      cancelAnimationFrame(animation.current);
      setView((v) => {
        if (!v) return v;
        const step = (KEY_STEP * wholeRadius(size)) / v.radius;
        return moveBy(v, north * step, east * step, size, mapped);
      });
    }
    e.preventDefault();
  };

  const markers =
    view && size
      ? places
          .map((place) => ({ place, key: place.key, name: place.port.name, ...project(view, place.port) }))
          .filter((p) => p.front > 0.03 && Math.abs(p.x) < size.width / 2 && Math.abs(p.y) < size.height / 2)
      : [];
  const names = placeNames(markers, selected);
  const chosen = places.find((p) => p.key === selected);
  /** To reach the lines without a mouse; the possible routes of the same voyages count as one. */
  const portLines = linesShown && chosen ? lines.filter((l, i) => strong?.has(l.key) && !(l.open && lines.slice(0, i).some((o) => o.open && pairKey(o) === pairKey(l)))) : [];
  const chosenId = chosen && mapId(chosen.port);
  const busy = chosenId !== undefined ? maps.busy.get(chosenId) : undefined;
  const question = maps.question && maps.question.id === chosenId ? maps.question : null;
  const problem = maps.problem && maps.problem.id === chosenId ? maps.problem.kind : null;
  const drawnMap = view !== null && view.radius > DRAWN_FROM && mapped.length > 0;
  const plannedPhoto = plan && photoPlan(plan);
  /** Whether this photo is sharp enough to show from here; close by, the drawn map is better. */
  const isSharp = ({ area }: SavedPhoto) => view !== null && photoStrength(area.source, metresPerPixel(view)) > 0;
  const photoShown = photos && chosen?.photo !== undefined && isSharp(chosen.photo);
  /** Shows the photo, from further away when it would be a blur from here. */
  const showPhoto = ({ area }: SavedPhoto) => {
    setPhotos(true);
    const { coarse } = PHOTO_KINDS[area.source];
    if (view && coarse && metresPerPixel(view) < coarse.clear) moveTo({ ...view, radius: (view.radius * metresPerPixel(view)) / coarse.clear });
  };
  /** The photos in the window. */
  const sources = new Set(
    drawnMap && photos && size
      ? places.flatMap(({ photo, strip }) => (photo && isSharp(photo) && strip.some((point) => distance(view, point) * view.radius < Math.hypot(size.width, size.height) / 2 + PHOTO_KINDS[photo.area.source].reach * view.radius) ? [photo.area.source] : []))
      : [],
  );

  return (
    <div className="globe-page">
      <div
        ref={frame}
        className={`globe${drawnMap ? " drawn" : ""}${over ? " on-line" : ""}`}
        role="group"
        tabIndex={0}
        aria-label={m.label}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => (drag.current = null)}
        onPointerLeave={() => setOver(false)}
      >
        <canvas ref={canvas} aria-hidden="true" />
        {view && size && showRoutes && <LineShips lines={lines} drawn={drawnLines} voyages={voyages} view={view} size={size} shown={linesShown} />}
        {view && size && drawnMap && (
          <Ships
            view={view}
            size={size}
            ships={ships}
            draft={draft && { key: "draft", label: vesselOf(draft.visit.vessel_id).name, ...draftSize(vesselOf(draft.visit.vessel_id), draft), lat: draft.lat, lon: draft.lon, heading: draft.heading, number: null, last: true }}
            onOpen={openShip}
            onDraft={(moved) => change(moved.heading === undefined ? moved : { ...moved, headingText: String(moved.heading) })}
          />
        )}
        {markers.map((p) => (
          <button
            key={p.key}
            className={`map-port${p.key === selected ? " selected" : ""}`}
            style={{ transform: `translate(-50%, -50%) translate(${p.x}px, ${p.y}px)` }}
            aria-label={`${p.name}, ${countryName(p.place.port.country)}`}
            aria-pressed={p.key === selected}
            disabled={draft !== null}
            title={p.name}
            onClick={() => choose(p.place)}
          >
            <i aria-hidden="true" />
            {names.has(p.key) && <span className={names.get(p.key)}>{p.name}</span>}
          </button>
        ))}

        <div className="map-buttons">
          {busy !== undefined ? (
            <>
              <button className="btn btn-small" disabled>
                {busy === null ? m.preparing : m.downloading(Math.floor(busy * 100))}
              </button>
              {!question && (
                <button className="btn btn-small" onClick={() => stopPortMap(chosenId!)}>
                  {m.stop}
                </button>
              )}
            </>
          ) : plan ? null : (
            <>
              {!chosen?.area && places.length > 0 && (
                <button className="btn btn-small" disabled={!chosen} title={chosen ? m.downloadHint : m.chooseFirst} onClick={() => chosen && lookAt(chosen, false)}>
                  {m.download}
                </button>
              )}
              {chosen?.area && (
                <button className="btn btn-small" onClick={() => size && moveTo(closeView(chosen.port, size))}>
                  {m.closeUp}
                </button>
              )}
              {chosen && !chosen.area?.fairway && (
                <button className="btn btn-small" title={m.fairwayHint} onClick={() => lookAt(chosen, true)}>
                  {m.fairway}
                </button>
              )}
              {chosen?.area && (!chosen.photo || (chosen.area.fairway && !chosen.photo.area.fairway)) && (
                <button className="btn btn-small" title={m.photoHint(photoSource(chosen.port.country) === "pdok" ? "PDOK" : "EOX")} onClick={() => lookAtPhoto(chosen, chosen.photo !== undefined)}>
                  {chosen.photo ? m.photoFairway : m.photo}
                </button>
              )}
              {chosen?.photo && (
                <button className="btn btn-small" title={isSharp(chosen.photo) ? undefined : m.photoTooClose} onClick={() => (photoShown ? setPhotos(false) : showPhoto(chosen.photo!))}>
                  {photoShown ? m.showMap : m.showPhoto}
                </button>
              )}
              {chosen?.area?.fairway && (
                <button className="btn btn-small" onClick={() => size && moveTo(areaView(chosen.strip, size))}>
                  {m.showFairway}
                </button>
              )}
            </>
          )}
          {hasLines && showRoutes !== null && view !== null && view.radius <= DRAWN_FROM && (
            <button className="btn btn-small" onClick={toggleRoutes}>
              {showRoutes ? m.hideRoutes : m.showRoutes}
            </button>
          )}
          <button className="icon-btn" aria-label={m.zoomIn} title={m.zoomIn} disabled={view !== null && size !== null && view.radius >= maxRadius(view, size, mapped)} onClick={() => zoomBy(ZOOM_STEP, 0, 0)}>
            +
          </button>
          <button
            className="icon-btn"
            aria-label={m.zoomOut}
            title={m.zoomOut}
            disabled={view !== null && size !== null && view.radius <= wholeRadius(size)}
            onClick={() => zoomBy(1 / ZOOM_STEP, 0, 0)}
          >
            −
          </button>
          <button className="btn btn-small" onClick={() => view && size && moveTo({ ...view, radius: wholeRadius(size) })}>
            {m.whole}
          </button>
          {places.length > 0 && (
            <button className="btn btn-small" onClick={() => size && moveTo(fitView(places.map((p) => p.port), size))}>
              {m.myPorts}
            </button>
          )}
        </div>

        {plan && chosen && (
          <div className="map-plan" role="group" aria-label={plannedPhoto ? m.photo : m.download}>
            <span>{m.planArea(Math.round(plan.size))}</span>
            <span>{m.planFile(Math.max(1, Math.round(plan.bytes / 1e6)))}</span>
            {plannedPhoto && chosen.area?.fairway && (
              <label className="checkbox">
                <input type="checkbox" checked={plannedPhoto.fairway !== null} onChange={(e) => lookAtPhoto(chosen, e.target.checked)} />
                {m.fairway}
              </label>
            )}
            {plannedPhoto && PHOTO_KINDS[plannedPhoto.source].coarse && <span className="map-plan-note">{m.photoCoarse}</span>}
            <div className="map-plan-buttons">
              <button className="btn btn-small" onClick={cancel}>
                {t.actions.cancel}
              </button>
              <button className="btn btn-small btn-primary" autoFocus onClick={() => download(chosen)}>
                {m.planConfirm}
              </button>
            </div>
          </div>
        )}

        {question && (
          <div className="map-plan" role="alertdialog" aria-label={m.preparing}>
            <span>{m.question(Math.round(question.bytes / 1e6))}</span>
            <button className="btn btn-small" onClick={() => answerQuestion(false)}>
              {m.stop}
            </button>
            <button className="btn btn-small btn-primary" autoFocus onClick={() => answerQuestion(true)}>
              {m.goOn}
            </button>
          </div>
        )}

        {problem && (
          <p className="map-error" role="alert">
            {{ failed: m.downloadFailed, photoFailed: m.photoFailed, noFairway: m.noFairway, noPhoto: m.noPhoto }[problem]}
          </p>
        )}

        <div className="map-bottom">
          {chosen && draft && (
            <BerthForm
              draft={draft}
              vessel={vesselOf(draft.visit.vessel_id)}
              errors={errors}
              busy={saving}
              onChange={change}
              onBring={() => view && change(beside(view))}
              onDelete={() => setDeleting(true)}
              onCancel={() => setDraft(null)}
              onSave={saveBerth}
            />
          )}
          {chosen && !draft && (
            <div className="map-card">
              <header>
                <strong>{chosen.port.name}</strong>
                <button className="icon-btn small" aria-label={m.close} onClick={() => select(null)}>
                  ✕
                </button>
              </header>
              <span className="muted">
                {countryName(chosen.port.country)} · {m.visits(chosen.visits.length)}
              </span>
              <ul>
                {chosen.visits.slice(0, allVisits ? undefined : VISITS_SHOWN).map((v, i) => {
                  const list = perVisit.get(chosen.key)![i];
                  return (
                    <li key={i}>
                      <button className="visit" aria-expanded={i === visit} onClick={() => setVisit(i)}>
                        {visitText(v)} <span className="muted">{v.vessel}</span>
                      </button>
                      {i === visit && (
                        <div className="berths">
                          {list.map((b, n) => (
                            <button key={b.id} className="berth" title={t.actions.edit} onClick={() => place(chosen, i, b)}>
                              {list.length > 1 && `${n + 1}. `}
                              {b.name ?? m.berth.unnamed} <span className="muted">{berthTime(b)}</span>
                            </button>
                          ))}
                          <button className="btn btn-small" disabled={chosen.strip.length === 0} title={chosen.strip.length === 0 ? m.berth.needsMap : undefined} onClick={() => place(chosen, i, null)}>
                            {list.length > 0 ? m.berth.shift : m.berth.place}
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
              {!allVisits && chosen.visits.length > VISITS_SHOWN && (
                <button className="visit muted" onClick={() => setAllVisits(true)}>
                  {m.more(chosen.visits.length - VISITS_SHOWN)}
                </button>
              )}
              {portLines.length > 0 && (
                <ul className="port-lines">
                  {portLines.map((l) => (
                    <li key={l.key}>
                      <button className="visit" onClick={() => pickLine(l.key)}>
                        {l.from.name} <span aria-label={t.voyages.to.toLowerCase()}>→</span> {l.to.name} <span className="muted">{t.voyages.route.voyages(l.voyages.length)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {line && linesShown && <RouteCard key={line.key} line={line} onPick={(voyage) => pickRoute(line, voyage)} onClose={() => setPicked(null)} />}
          <p className="map-credits">
            {drawnMap ? (
              <>
                {[...sources].map((source) => (
                  <span key={source} className="map-credit">
                    {m.photoCredit}:{" "}
                    {PHOTO_CREDITS[source].map(([text, url]) =>
                      url ? (
                        <button key={text} onClick={() => void openUrl(url)}>
                          {text}
                        </button>
                      ) : (
                        ` ${text} `
                      ),
                    )}
                  </span>
                ))}
                {m.map}:{" "}
                {MAP_SOURCE.map(([name, url]) => (
                  <button key={url} onClick={() => void openUrl(url)}>
                    {name}
                  </button>
                ))}
              </>
            ) : (
              m.credits("NASA Earth Observatory", "Natural Earth")
            )}
          </p>
        </div>
      </div>
      {saveError && <div className="notice notice-error">{saveError}</div>}
      {deleting && draft && (
        <ConfirmDialog title={m.berth.deleteTitle} confirmLabel={t.actions.delete} danger busy={saving} onCancel={() => setDeleting(false)} onConfirm={() => void store(async () => deleteBerth(await getDb(), draft.id!))}>
          <p>{m.berth.deleteMessage(draft.name.trim() || m.berth.unnamed, draft.date)}</p>
        </ConfirmDialog>
      )}
      {routing && (
        <RouteDialog
          {...routing}
          voyages={voyages}
          onChange={async () => {
            await onChange();
            setPicked({ key: null, voyage: routing.voyage.id });
          }}
          onClose={() => setRouting(null)}
        />
      )}
      {unplaced.length > 0 && <p className="field-hint">{m.notOnGlobe(unplaced.join(", "))}</p>}
    </div>
  );
}
