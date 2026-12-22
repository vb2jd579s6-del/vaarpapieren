import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import { t } from "../i18n";
import { headingTo, hullPath, metresPerPixel, screenAngle, shifted } from "../lib/domain/berths";
import { project, type LatLon, type Size, type View } from "../lib/domain/globe";

export interface Ship extends LatLon {
  key: string;
  label: string;
  length: number;
  breadth: number;
  heading: number;
  /** Its place in the visit; null when it did not shift. */
  number: number | null;
  /** The last berth of the visit, or the only one. */
  last: boolean;
}

interface ShipsProps {
  view: View;
  size: Size;
  ships: Ship[];
  /** The one being placed. */
  draft: Ship | null;
  onOpen: (key: string) => void;
  onDraft: (change: Partial<LatLon & { heading: number }>) => void;
}

/** Shorter than this many pixels, a vessel cannot be seen. */
const LEAST = 7;
/** From the bow to the handle to turn the vessel with. */
const HANDLE = 26;

/** The vessels at their berths, to scale, over the map or photo. The one being placed can be moved and turned. */
export function Ships({ view, size, ships, draft, onOpen, onDraft }: ShipsProps) {
  /** Where the vessel was taken hold of. Counting from there, no movement gets lost when several come before the next drawing. */
  const drag = useRef<{ x: number; y: number; place: LatLon; turning: boolean } | null>(null);
  const scale = 1 / metresPerPixel(view);
  const shown = ships
    .map((ship) => ({ ship, at: project(view, ship), angle: screenAngle(view, ship, ship.heading) }))
    .filter(({ ship, at }) => at.front > 0 && ship.length * scale >= LEAST && Math.abs(at.x) < size.width / 2 + ship.length * scale && Math.abs(at.y) < size.height / 2 + ship.length * scale);

  const grab = (e: PointerEvent, turning: boolean) => {
    if (e.button !== 0 || !draft) return;
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as SVGElement).focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, place: { lat: draft.lat, lon: draft.lon }, turning };
  };
  const move = (e: PointerEvent<SVGElement>) => {
    const from = drag.current;
    if (!from || !draft) return;
    if (from.turning) {
      const box = e.currentTarget.ownerSVGElement!.getBoundingClientRect();
      const at = project(view, draft);
      return onDraft({ heading: headingTo(view, draft, e.clientX - box.left - size.width / 2 - at.x, e.clientY - box.top - size.height / 2 - at.y) });
    }
    const place = shifted(view, from.place, e.clientX - from.x, e.clientY - from.y);
    if (place) onDraft({ lat: place.lat, lon: place.lon });
  };
  const drop = () => {
    drag.current = null;
  };
  const events = { onPointerMove: move, onPointerUp: drop, onPointerCancel: drop };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!draft || e.metaKey || e.ctrlKey || e.altKey) return;
    const [dx, dy] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key] ?? [0, 0];
    if (!dx && !dy) return;
    e.preventDefault();
    e.stopPropagation();
    const step = e.shiftKey ? 10 : 1;
    const place = shifted(view, draft, dx * step, dy * step);
    if (place) onDraft({ lat: place.lat, lon: place.lon });
  };

  const route = shown.filter(({ ship }) => ship.number !== null);
  const at = draft && project(view, draft);
  return (
    <svg className="map-ships" viewBox={`${-size.width / 2} ${-size.height / 2} ${size.width} ${size.height}`} aria-hidden={shown.length === 0 && !draft}>
      {route.length > 1 && !draft && <polyline className="ship-route" points={route.map(({ at }) => `${at.x},${at.y}`).join(" ")} />}
      {shown.map(({ ship, at, angle }) => (
        <g key={ship.key} className={`map-ship${ship.last ? "" : " earlier"}`} transform={`translate(${at.x} ${at.y})`} onClick={() => !draft && onOpen(ship.key)}>
          <title>{ship.label}</title>
          <path d={hullPath(ship.length, ship.breadth)} transform={`rotate(${angle}) scale(${scale})`} />
        </g>
      ))}
      {!draft &&
        route.map(({ ship, at }) => (
          <text key={ship.key} className="ship-number" x={at.x} y={at.y}>
            {ship.number}
          </text>
        ))}
      {draft && at && at.front > 0 && (
        <g transform={`translate(${at.x} ${at.y}) rotate(${screenAngle(view, draft, draft.heading)})`}>
          <line className="ship-arm" y1={(-draft.length / 2) * scale} y2={(-draft.length / 2) * scale - HANDLE} />
          <g className="map-ship draft" tabIndex={0} role="group" aria-label={draft.label} onPointerDown={(e) => grab(e, false)} onKeyDown={onKeyDown} {...events}>
            {/* Easier to hold than a narrow vessel. */}
            <circle className="ship-hold" r={Math.max(18, (draft.breadth / 2) * scale)} />
            <path d={hullPath(draft.length, draft.breadth)} transform={`scale(${scale})`} />
          </g>
          <circle className="ship-handle" cy={(-draft.length / 2) * scale - HANDLE} r={9} onPointerDown={(e) => grab(e, true)} {...events}>
            <title>{t.voyages.globe.berth.turn}</title>
          </circle>
        </g>
      )}
    </svg>
  );
}
