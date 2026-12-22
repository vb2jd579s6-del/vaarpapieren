import { useEffect, useId, useMemo, useRef, useState } from "react";
import { language, t } from "../i18n";
import { withoutPoint, withPoint } from "../lib/domain/routePoints";
import type { Port } from "../lib/domain/ports";
import { parseRoute, routeText, type Point, type SailedRoute } from "../lib/domain/voyageRoute";
import { proposeRoutes, routeVia } from "../lib/seaRoutes";
import { RouteMap } from "./RouteMap";

export interface RouteChoiceProps {
  from: Port;
  to: Port;
  /** As stored with the voyage (routeText); null when not chosen. */
  value: string | null;
  /** The value was taken over from an earlier voyage. */
  asLast?: boolean;
  onChange: (route: string | null) => void;
}

const NO_POINTS: Point[] = [];

/** The possible routes between two ports, on a map and as a list, to say which one was sailed. */
export function RouteChoice(props: RouteChoiceProps) {
  const { from, to } = props;
  // Other ports start all over, and answers that are still on their way are for nobody.
  return <Choice key={`${from.id} ${from.name} > ${to.id} ${to.name}`} {...props} />;
}

function Choice({ from, to, value, asLast, onChange }: RouteChoiceProps) {
  const name = useId();
  const r = t.voyages.route;
  /** Null while searching. */
  const [proposed, setProposed] = useState<{ key: string; route: SailedRoute }[] | null>(null);
  /** The latest route that is not a proposal: it stays in the list when another one is chosen. */
  const [own, setOwn] = useState<string | null>(null);
  /** Changes to the points that wait for their route; a point that is being added is on the map already. */
  const [waiting, setWaiting] = useState<(Point | null)[]>([]);
  const [failed, setFailed] = useState(false);

  /** Goes up when what is still being worked out no longer matters. */
  const turn = useRef(0);
  const queue = useRef(Promise.resolve());
  /** The value and the handler for when a route has been worked out, maybe before the next render. */
  const latest = useRef(value);
  const report = useRef(onChange);
  useEffect(() => {
    latest.current = value;
  }, [value]);
  useEffect(() => {
    report.current = onChange;
  });

  useEffect(() => {
    let current = true;
    proposeRoutes(from, to, true)
      .catch((err) => (console.error("Could not work out the routes", err), []))
      .then((routes) => current && setProposed(routes.map((route) => ({ key: routeText(route), route }))));
    return () => {
      current = false;
      turn.current++;
    };
    // Mounted anew for other ports.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const chosen = useMemo(() => parseRoute(value), [value]);
  if (proposed && chosen && value !== own && !proposed.some((p) => p.key === value)) setOwn(value);

  const options = useMemo(() => {
    // Not known yet whether it is one of the proposals, but it can be drawn.
    if (!proposed) return chosen ? [{ key: value!, route: chosen, label: "" }] : [];
    const ownRoute = parseRoute(own);
    return [
      ...proposed.map((p, i) => ({ ...p, label: r.option(i + 1) })),
      ...(ownRoute && !proposed.some((p) => p.key === own) ? [{ key: own!, route: ownRoute, label: r.own }] : []),
    ];
  }, [proposed, own, chosen, value, r]);
  const lines = useMemo(() => options.map(({ key, route }) => ({ key, points: route.points })), [options]);
  const placed = chosen?.via ?? NO_POINTS;
  const via = useMemo(() => [...placed, ...waiting.filter((p) => p !== null)], [placed, waiting]);

  const pass = (route: string | null) => {
    latest.current = route;
    report.current(route);
  };
  const choose = (route: string | null) => {
    turn.current++;
    setWaiting([]);
    setFailed(false);
    pass(route);
  };
  /** One at a time, each starting from what the one before it led to. */
  const changePoints = (change: (via: readonly Point[]) => Point[], added: Point | null) => {
    const mine = turn.current;
    setFailed(false);
    setWaiting((w) => [...w, added]);
    queue.current = queue.current.then(async () => {
      if (mine !== turn.current) return;
      const before = parseRoute(latest.current)?.via ?? [];
      const after = change(before);
      const changed = after.length !== before.length;
      const route = changed && after.length > 0 ? await routeVia(from, to, after).catch((err) => (console.error("Could not work out the route", err), null)) : null;
      if (mine !== turn.current) return;
      setWaiting((w) => w.slice(1));
      if (!changed) return;
      if (after.length > 0 && !route) return setFailed(true);
      if (!route) setOwn(null);
      pass(route && routeText(route));
    });
  };
  const clearPoints = () => {
    setOwn(null);
    choose(null);
  };

  const busy = !proposed || waiting.length > 0;
  return (
    <div className="route-choice" aria-busy={busy}>
      <RouteMap
        from={from}
        to={to}
        routes={lines}
        selected={chosen && value}
        via={via}
        onSelect={choose}
        onAddPoint={(point) => changePoints((points) => withPoint(from, to, points, point), point)}
        // A point that is still being added cannot be taken away yet.
        onRemovePoint={(i) => placed[i] && changePoints((points) => withoutPoint(points, placed[i]), null)}
      />
      <p className="field-hint" role="status">
        {!busy && (failed || options.length === 0) && <strong>{r.none} </strong>}
        {busy ? r.searching : r.pointHint}
      </p>
      {proposed && options.length > 0 && (
        <div className="route-options" role="radiogroup" aria-label={r.question}>
          {options.map(({ key, route, label }) => (
            <label key={key} className="route-option">
              <input type="radio" name={name} checked={key === value} onChange={() => choose(key)} />
              <span>{label}</span>
              <span className="muted">± {t.voyages.miles(new Intl.NumberFormat(language).format(Math.round(route.nm)))}</span>
              {asLast && key === value && <span className="badge badge-no-expiry">{r.asLast}</span>}
            </label>
          ))}
        </div>
      )}
      <div className="route-actions">
        {chosen && (
          <button type="button" className="btn btn-small" onClick={() => choose(null)}>
            {r.clear}
          </button>
        )}
        {via.length > 0 && (
          <button type="button" className="btn btn-small" onClick={clearPoints}>
            {r.clearPoints}
          </button>
        )}
      </div>
    </div>
  );
}
