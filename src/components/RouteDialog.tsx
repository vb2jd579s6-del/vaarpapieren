import { useState } from "react";
import { t } from "../i18n";
import { getDb } from "../lib/db/connection";
import { setVoyageRoute } from "../lib/db/voyages";
import { todayIso } from "../lib/domain/dates";
import type { Port } from "../lib/domain/ports";
import { parseRoute, reversedRoute, routeText } from "../lib/domain/voyageRoute";
import { fromPort, isStay, samePort, toPort, type Voyage } from "../lib/domain/voyages";
import { Modal } from "./Modal";
import { voyageDates } from "./RouteCard";
import { RouteChoice } from "./RouteChoice";

/** The other voyages between the same ports that have left and have no route yet: the same way, and back. */
function unchosen(voyage: Voyage, voyages: Voyage[], today: string): { there: number[]; back: number[] } {
  const [from, to] = [fromPort(voyage), toPort(voyage)];
  const open = voyages.filter((v) => v.id !== voyage.id && v.route === null && !isStay(v) && v.departure_date <= today);
  const there = open.filter((v) => samePort(fromPort(v), from) && samePort(toPort(v), to));
  const back = open.filter((v) => !there.includes(v) && samePort(fromPort(v), to) && samePort(toPort(v), from));
  return { there: there.map((v) => v.id), back: back.map((v) => v.id) };
}

interface RouteDialogProps {
  voyage: Voyage;
  from: Port;
  to: Port;
  voyages: Voyage[];
  /** A route was saved. */
  onChange: () => Promise<void>;
  onClose: () => void;
}

/** To say which route a voyage took, and then whether the others between these ports went the same way. */
export function RouteDialog({ voyage, from, to, voyages, onChange, onClose }: RouteDialogProps) {
  const r = t.voyages.route;
  const [route, setRoute] = useState(voyage.route);
  const [others, setOthers] = useState<ReturnType<typeof unchosen> | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const store = async (action: () => Promise<void>) => {
    setSaving(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(t.common.error(String(err)));
    } finally {
      setSaving(false);
    }
  };
  const save = () =>
    store(async () => {
      await setVoyageRoute(await getDb(), [voyage.id], route);
      await onChange();
      const rest = unchosen(voyage, voyages, todayIso());
      if (route !== null && rest.there.length + rest.back.length > 0) setOthers(rest);
      else onClose();
    });
  const saveOthers = ({ there, back }: NonNullable<typeof others>) =>
    store(async () => {
      const chosen = parseRoute(route);
      if (!chosen) return;
      const db = await getDb();
      await setVoyageRoute(db, there, route);
      await setVoyageRoute(db, back, routeText(reversedRoute(chosen)));
      await onChange();
      onClose();
    });
  const notice = error && (
    <div className="notice notice-error" role="alert">
      {error}
    </div>
  );

  if (others) {
    return (
      <Modal
        key="others"
        title={r.othersTitle}
        onClose={onClose}
        footer={
          <>
            <button className="btn" onClick={onClose} disabled={saving} autoFocus>
              {r.othersNo}
            </button>
            <button className="btn btn-primary" onClick={() => void saveOthers(others)} disabled={saving}>
              {r.othersYes}
            </button>
          </>
        }
      >
        <p>{r.othersText(others.there.length + others.back.length)}</p>
        {notice}
      </Modal>
    );
  }
  return (
    <Modal
      key="route"
      title={r.question}
      wide
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose} disabled={saving}>
            {t.actions.cancel}
          </button>
          <button className="btn btn-primary" onClick={() => void save()} disabled={saving || (route === null && voyage.route === null)}>
            {t.actions.save}
          </button>
        </>
      }
    >
      <p className="muted">{[`${from.name} → ${to.name}`, voyageDates(voyage), voyage.vessel_name].join(" · ")}</p>
      <RouteChoice from={from} to={to} value={route} onChange={setRoute} />
      {notice}
    </Modal>
  );
}
