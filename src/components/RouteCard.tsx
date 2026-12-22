import { useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import { formatDate } from "../lib/domain/dates";
import type { VoyageLine } from "../lib/domain/voyageLines";
import type { Voyage } from "../lib/domain/voyages";

const VOYAGES_SHOWN = 4;

export const voyageDates = (v: Voyage) => (v.arrival_date ? `${formatDate(v.departure_date)} – ${formatDate(v.arrival_date)}` : t.voyages.since(formatDate(v.departure_date)));

interface RouteCardProps {
  line: VoyageLine;
  onPick: (voyage: Voyage) => void;
  onClose: () => void;
}

/** The voyages along a line on the globe, each with a button to say which route it was. */
export function RouteCard({ line, onPick, onClose }: RouteCardProps) {
  const r = t.voyages.route;
  const card = useRef<HTMLDivElement>(null);
  const [all, setAll] = useState(false);
  const { from, to, voyages } = line;

  // Opened from the card of a port, the button that had the focus is gone.
  useEffect(() => {
    if (document.activeElement === document.body) card.current?.focus();
  }, []);

  return (
    <div ref={card} className="map-card route-card" role="group" aria-label={`${from.name} → ${to.name}`} tabIndex={-1}>
      <header>
        <strong>
          {from.name} <span aria-label={t.voyages.to.toLowerCase()}>→</span> {to.name}
        </strong>
        <button className="icon-btn small" aria-label={t.voyages.globe.close} onClick={onClose}>
          ✕
        </button>
      </header>
      <span className="muted">{r.voyages(voyages.length)}</span>
      <ul>
        {voyages.slice(0, all ? undefined : VOYAGES_SHOWN).map((v) => (
          <li key={v.id}>
            <span>
              {voyageDates(v)} <span className="muted">{v.vessel_name}</span>
              {v.route === null && <span className="muted route-open">{r.notChosen}</span>}
            </span>
            <button className="btn btn-small" onClick={() => onPick(v)}>
              {v.route === null ? r.pick : r.change}
            </button>
          </li>
        ))}
      </ul>
      {!all && voyages.length > VOYAGES_SHOWN && (
        <button className="visit muted" onClick={() => setAll(true)}>
          {t.voyages.globe.more(voyages.length - VOYAGES_SHOWN)}
        </button>
      )}
    </div>
  );
}
