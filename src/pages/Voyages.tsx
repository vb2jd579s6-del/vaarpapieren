import { useCallback, useEffect, useMemo, useState } from "react";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { EstimatedMiles } from "../components/EstimatedMiles";
import { Globe } from "../components/Globe";
import { SegmentedControl } from "../components/SegmentedControl";
import { VoyageDialog } from "../components/VoyageDialog";
import { VoyageTextDialog } from "../components/VoyageTextDialog";
import { VoyageStats } from "../components/VoyageStats";
import { language, t } from "../i18n";
import { listBerths } from "../lib/db/berths";
import { getDb } from "../lib/db/connection";
import { listSeaService } from "../lib/db/seaService";
import { listVessels } from "../lib/db/vessels";
import { deleteVoyage, listVoyages } from "../lib/db/voyages";
import type { Berth } from "../lib/domain/berths";
import { formatDate, todayIso } from "../lib/domain/dates";
import { findPort, type Port } from "../lib/domain/ports";
import type { SeaService } from "../lib/domain/seaTime";
import type { Vessel } from "../lib/domain/vessels";
import { isStay, missingVoyages, portStays, samePort, stayLength, toPort, type PortStay, type Voyage } from "../lib/domain/voyages";
import { visitedPorts, type VisitedPort } from "../lib/domain/visitedPorts";
import { voyageStats } from "../lib/domain/voyageStats";
import { loadPorts } from "../lib/ports";

type Entry = { start: string; voyage: Voyage; stay?: never } | { start: string; stay: PortStay; voyage?: never };

/** Voyages and the port stays between them, newest first. */
function timeline(voyages: Voyage[], stays: PortStay[]): Entry[] {
  const entries: Entry[] = [
    ...stays.map((stay) => ({ start: `${stay.from} ${stay.fromTime ?? ""}`, stay })),
    ...voyages.filter((voyage) => !isStay(voyage)).map((voyage) => ({ start: `${voyage.departure_date} ${voyage.departure_time ?? ""}`, voyage })),
  ];
  // On one day: the arrival in port comes after the voyage that ended there, unless times say otherwise.
  const end = (e: Entry) => (e.stay ? e.stay.to : e.voyage.arrival_date) ?? "9999";
  return entries.sort((a, b) => b.start.slice(0, 10).localeCompare(a.start.slice(0, 10)) || end(b).localeCompare(end(a)) || b.start.localeCompare(a.start));
}

/** Also with the ports a vessel is on its way to for the first time: a line on the globe can end there. */
function lineEnds(visited: VisitedPort[], voyages: Voyage[], ports: Port[], today: string): VisitedPort[] {
  const ends = [...visited];
  for (const v of voyages) {
    const ref = toPort(v);
    if (v.departure_date <= today && !ends.some((e) => samePort(e.ref, ref))) ends.push({ ref, port: findPort(ports, ref.id, ref.name), visits: [] });
  }
  return ends;
}

const when = (date: string | null, time: string | null) => [formatDate(date), time].filter(Boolean).join(" ");

export function Voyages({ onCareer }: { onCareer: () => void }) {
  const [data, setData] = useState<{ voyages: Voyage[]; services: SeaService[]; vessels: Vessel[]; ports: Port[]; berths: Berth[] } | null>(null);
  const [view, setView] = useState<"list" | "globe" | "stats">("list");
  /** The voyage being edited, or null inside for a new one. */
  const [editing, setEditing] = useState<{ voyage: Voyage | null } | null>(null);
  /** The window that reads voyages from text; the text stays when it is closed. */
  const [reading, setReading] = useState(false);
  const [text, setText] = useState("");
  const [deleting, setDeleting] = useState<Voyage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const today = todayIso();

  const reload = useCallback(async () => {
    try {
      const db = await getDb();
      const [voyages, services, vessels, ports, berths] = await Promise.all([listVoyages(db), listSeaService(db), listVessels(db), loadPorts(), listBerths(db)]);
      setData({ voyages, services, vessels, ports, berths });
    } catch (err) {
      setError(String(err));
    }
  }, []);
  useEffect(() => void reload(), [reload]);

  const found = useMemo(() => {
    if (!data) return null;
    const stays = portStays(data.voyages, data.services);
    const visited = visitedPorts(data.voyages, data.ports, today);
    return {
      entries: timeline(data.voyages, stays),
      missing: missingVoyages(data.voyages, data.services),
      visited,
      ends: lineEnds(visited, data.voyages, data.ports, today),
      stats: voyageStats(data.voyages, stays, visited, today),
    };
  }, [data, today]);

  if (!data || !found) return error ? <div className="notice notice-error">{t.common.error(error)}</div> : null;
  const { voyages, services, vessels } = data;
  const { entries, missing, visited, ends, stats } = found;
  const current = services.find((s) => s.sign_on <= today && s.sign_off === null) ?? services[0];
  const v = t.voyages;
  const actions = (voyage: Voyage) => (
    <div className="doc-actions">
      <button className="btn btn-small" onClick={() => setEditing({ voyage })}>
        {t.actions.edit}
      </button>
      <button className="btn btn-small btn-danger-quiet" onClick={() => setDeleting(voyage)}>
        {t.actions.delete}
      </button>
    </div>
  );

  return (
    <div className="sea-time">
      <div className="career-head">
        <h2>{t.tabs.voyages}</h2>
        <div className="voyage-tools">
          {voyages.length > 0 && (
            <SegmentedControl
              label={t.overview.viewLabel}
              value={view}
              onChange={setView}
              segments={[
                { id: "list", label: v.globe.list },
                { id: "globe", label: v.globe.globe },
                { id: "stats", label: v.stats.title },
              ]}
            />
          )}
          {vessels.length > 0 && (
            <>
              <button className="btn" onClick={() => setReading(true)}>
                {v.fromText.open}
              </button>
              <button className="btn btn-primary" onClick={() => setEditing({ voyage: null })}>
                {v.add}
              </button>
            </>
          )}
        </div>
      </div>
      {error && <div className="notice notice-error">{t.common.error(error)}</div>}
      {(view === "list" || voyages.length === 0) && <p className="muted">{v.intro}</p>}

      {vessels.length === 0 ? (
        <>
          <p>{v.noVessel}</p>
          <button className="btn btn-primary calendar-btn" onClick={onCareer}>
            {t.start.toCareer}
          </button>
        </>
      ) : voyages.length === 0 ? (
        <p className="muted">{v.empty}</p>
      ) : view === "globe" ? (
        <Globe visited={visited} ends={ends} voyages={voyages} berths={data.berths} vessels={vessels} onChange={reload} />
      ) : view === "stats" ? (
        <VoyageStats stats={stats} />
      ) : (
        <ol className="voyage-list">
          {entries.map((e) => {
            if (e.stay) {
              const { stay } = e;
              const length = stayLength(stay, today);
              const known = stay.to !== null || stay.from <= today;
              const lasted = length.hours !== null ? v.stayHours(length.days, length.hours) : length.days === 0 ? v.sameDay : t.seaTime.days(length.days);
              const { record } = stay;
              if (record) {
                const arrivedElsewhere = missing.get(record.id);
                return (
                  <li key={record.id} className="voyage">
                    <div className="voyage-main">
                      <strong className="voyage-route">{v.inPort(stay.port.name)}</strong>
                      <span className="muted">{[stay.vessel_name, known && lasted, record.cargo].filter(Boolean).join(" · ")}</span>
                      {record.notes && <p className="notes">{record.notes}</p>}
                      {arrivedElsewhere && <span className="expiry-warning">{v.stay.missing(arrivedElsewhere, stay.port.name)}</span>}
                    </div>
                    <dl className="facts">
                      <dt>{v.stay.from}</dt>
                      <dd>{when(stay.from, stay.fromTime)}</dd>
                      <dt>{v.stay.to}</dt>
                      <dd>{stay.to ? when(stay.to, stay.toTime) : <span className="badge badge-valid">{v.stay.stillThere}</span>}</dd>
                    </dl>
                    {actions(record)}
                  </li>
                );
              }
              return (
                <li key={`stay-${stay.vessel_id}-${stay.from}-${stay.port.name}-${stay.to}`} className="port-stay">
                  <strong>{v.inPort(stay.port.name)}</strong>
                  {known && <span>{lasted}</span>}
                  <span className="muted">{stay.to ? `${when(stay.from, stay.fromTime)} – ${when(stay.to, stay.toTime)}` : v.since(when(stay.from, stay.fromTime))}</span>
                </li>
              );
            }
            const { voyage } = e;
            const arrivedElsewhere = missing.get(voyage.id);
            return (
              <li key={voyage.id} className="voyage">
                <div className="voyage-main">
                  <strong className="voyage-route">
                    {voyage.from_port} <span aria-label={v.to.toLowerCase()}>→</span> {voyage.to_port}
                  </strong>
                  <span className="muted voyage-facts">
                    <span>{voyage.vessel_name}</span>
                    {voyage.distance_nm !== null ? <span>{v.miles(new Intl.NumberFormat(language).format(voyage.distance_nm))}</span> : <EstimatedMiles voyage={voyage} ports={data.ports} />}
                    {voyage.cargo && <span>{voyage.cargo}</span>}
                  </span>
                  {voyage.notes && <p className="notes">{voyage.notes}</p>}
                  {arrivedElsewhere && <span className="expiry-warning">{v.missing(arrivedElsewhere, voyage.from_port)}</span>}
                </div>
                <dl className="facts">
                  <dt>{v.departure}</dt>
                  <dd>{when(voyage.departure_date, voyage.departure_time)}</dd>
                  <dt>{v.arrival}</dt>
                  <dd>{voyage.arrival_date ? when(voyage.arrival_date, voyage.arrival_time) : <span className="badge badge-valid">{v.underWay}</span>}</dd>
                </dl>
                {actions(voyage)}
              </li>
            );
          })}
        </ol>
      )}

      {editing && (
        <VoyageDialog
          voyage={editing.voyage}
          voyages={voyages}
          vessels={vessels}
          vesselId={current?.vessel_id ?? vessels[0].id}
          onClose={() => setEditing(null)}
          onSaved={() => (setEditing(null), void reload())}
        />
      )}

      {reading && (
        <VoyageTextDialog
          text={text}
          onText={setText}
          voyages={voyages}
          services={services}
          vessels={vessels}
          ports={data.ports}
          vesselId={current?.vessel_id ?? vessels[0].id}
          onClose={() => setReading(false)}
          onSaved={() => (setReading(false), setView("list"), void reload())}
        />
      )}

      {deleting && (
        <ConfirmDialog
          title={isStay(deleting) ? v.stay.deleteTitle : v.deleteTitle}
          confirmLabel={t.remove.confirm}
          danger
          onCancel={() => setDeleting(null)}
          onConfirm={async () => {
            try {
              await deleteVoyage(await getDb(), deleting.id);
              setDeleting(null);
              await reload();
            } catch (err) {
              setError(String(err));
            }
          }}
        >
          <p>
            {isStay(deleting)
              ? v.stay.deleteMessage(deleting.from_port, formatDate(deleting.departure_date))
              : v.deleteMessage(`${deleting.from_port} → ${deleting.to_port}`, formatDate(deleting.departure_date))}
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}
