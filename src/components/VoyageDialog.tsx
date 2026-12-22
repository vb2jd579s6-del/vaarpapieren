import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { language, t } from "../i18n";
import { getDb } from "../lib/db/connection";
import { addVoyage, updateVoyage, type VoyageInput } from "../lib/db/voyages";
import { formatDate, parseDisplayDate } from "../lib/domain/dates";
import { findPort, portsWithCode, type Port } from "../lib/domain/ports";
import type { Vessel } from "../lib/domain/vessels";
import type { VoyageDraft } from "../lib/domain/voyageDraft";
import { parseRoute, previousRoute, routeText } from "../lib/domain/voyageRoute";
import { fromPort, isStay, overlapping, parseDistance, parseTime, samePort, toPort, type PortRef, type Voyage } from "../lib/domain/voyages";
import { loadPorts } from "../lib/ports";
import { proposeRoutes } from "../lib/seaRoutes";
import { Field } from "./FormFields";
import { Modal } from "./Modal";
import { PortField } from "./PortField";
import { RouteChoice } from "./RouteChoice";
import { SegmentedControl } from "./SegmentedControl";

interface VoyageForm {
  /** For a stay, `from` is the port, departure and arrival are its start and end, and the rest of the route is not asked. */
  kind: "passage" | "stay";
  vesselId: number;
  from: PortRef;
  to: PortRef;
  departure: string;
  departureTime: string;
  arrival: string;
  arrivalTime: string;
  underWay: boolean;
  distance: string;
  cargo: string;
  notes: string;
  /** Chosen or cleared by the user, per pair of ports: for other ports it does not count, and back at these it does again. */
  routes: { from: PortRef; to: PortRef; route: string | null }[];
}

const routeFor = (routes: VoyageForm["routes"], from: PortRef, to: PortRef) => routes.find((r) => samePort(r.from, from) && samePort(r.to, to));

const NO_PORT: PortRef = { id: null, name: "" };

/** Where the vessel's latest voyage arrived or where it lay: the likely start of the next one. */
function lastPort(voyages: Voyage[], vesselId: number): PortRef {
  const last = voyages.filter((v) => v.vessel_id === vesselId).sort((a, b) => b.departure_date.localeCompare(a.departure_date))[0];
  return last && (last.arrival_date || isStay(last)) ? toPort(last) : NO_PORT;
}

const formFrom = (v: VoyageInput): VoyageForm => ({
  kind: isStay(v) ? "stay" : "passage",
  vesselId: v.vessel_id,
  from: fromPort(v),
  to: isStay(v) ? NO_PORT : toPort(v),
  departure: formatDate(v.departure_date),
  departureTime: v.departure_time ?? "",
  arrival: formatDate(v.arrival_date),
  arrivalTime: v.arrival_time ?? "",
  underWay: v.arrival_date === null,
  distance: v.distance_nm === null || isStay(v) ? "" : String(v.distance_nm).replace(".", ","),
  cargo: v.cargo ?? "",
  notes: v.notes ?? "",
  routes: v.route === null || isStay(v) ? [] : [{ from: fromPort(v), to: toPort(v), route: v.route }],
});

/** What is missing stays empty; an unknown end does not mean still under way. */
const formFromDraft = ({ input, missing }: VoyageDraft): VoyageForm => ({
  ...formFrom(input),
  // Without a port yet, a stay still looks like one: nothing sailed, and nowhere to.
  kind: input.distance_nm === 0 && input.from_port === input.to_port ? "stay" : "passage",
  underWay: input.arrival_date === null && !missing.includes("end"),
});

type Errors = Partial<Record<"from" | "to" | "departure" | "arrival" | "distance", string>>;

function validate(f: VoyageForm, route: string | null, voyages: Voyage[], ownId: number | null): { errors: Errors; input: VoyageInput | null } {
  const errors: Errors = {};
  const stay = f.kind === "stay";
  if (!f.from.name.trim()) errors.from = t.voyages.portRequired;
  if (!stay && !f.to.name.trim()) errors.to = t.voyages.portRequired;

  const departure = parseDisplayDate(f.departure);
  const departureTime = parseTime(f.departureTime);
  if (!f.departure.trim()) errors.departure = stay ? t.voyages.stay.fromRequired : t.voyages.departureRequired;
  else if (!departure) errors.departure = t.add.errors.invalidDate;
  else if (f.departureTime.trim() && !departureTime) errors.departure = t.voyages.invalidTime;

  const arrival = f.underWay ? null : parseDisplayDate(f.arrival);
  const arrivalTime = f.underWay ? null : parseTime(f.arrivalTime);
  if (!f.underWay) {
    if (!f.arrival.trim()) errors.arrival = stay ? t.voyages.stay.toRequired : t.voyages.arrivalRequired;
    else if (!arrival) errors.arrival = t.add.errors.invalidDate;
    else if (f.arrivalTime.trim() && !arrivalTime) errors.arrival = t.voyages.invalidTime;
    else if (departure && arrival < departure) errors.arrival = stay ? t.voyages.stay.toBeforeFrom : t.voyages.arrivalBeforeDeparture;
  }
  const distance = stay ? 0 : f.distance.trim() ? parseDistance(f.distance) : null;
  if (!stay && f.distance.trim() && distance === null) errors.distance = t.voyages.invalidDistance;

  if (departure && Object.keys(errors).length === 0) {
    const other = overlapping(voyages, { vessel_id: f.vesselId, departure_date: departure, arrival_date: arrival }, ownId);
    if (other) errors.departure = t.voyages.overlap(isStay(other) ? `${other.from_port} (${t.voyages.stay.stay})` : `${other.from_port} → ${other.to_port}`);
  }
  if (Object.keys(errors).length > 0 || !departure) return { errors, input: null };
  const to = stay ? f.from : f.to;
  const orNull = (v: string) => v.trim() || null;
  return {
    errors,
    input: {
      vessel_id: f.vesselId,
      from_port: f.from.name.trim(),
      from_port_id: f.from.id,
      to_port: to.name.trim(),
      to_port_id: to.id,
      departure_date: departure,
      departure_time: departureTime,
      arrival_date: arrival,
      arrival_time: arrivalTime,
      distance_nm: distance,
      cargo: orNull(f.cargo),
      notes: orNull(f.notes),
      route: stay ? null : route,
    },
  };
}

/** The port in the list, also for a name typed by hand that is in it for another voyage (see visitedPorts). */
function listedPort(ports: Port[], ref: PortRef, voyages: Voyage[]): Port | undefined {
  if (ref.id !== null) return findPort(ports, ref.id, ref.name);
  const known = voyages.flatMap((v) => [fromPort(v), toPort(v)]).find((other) => other.id !== null && samePort(other, ref));
  return known && findPort(ports, known.id, known.name);
}

interface PortPair {
  key: string;
  from: Port;
  to: Port;
}

const RELEASED = ["pointerup", "pointercancel"];
/** The end of a click is not always reported, after a menu of the system for instance. */
const CLICK_MS = 600;

/** Calls back once no mouse button is down, so that what is being clicked does not move away first. */
function useAfterClick() {
  const down = useRef(false);
  useEffect(() => {
    const press = () => (down.current = true);
    const release = () => (down.current = false);
    document.addEventListener("pointerdown", press, true);
    for (const type of RELEASED) document.addEventListener(type, release, true);
    return () => {
      document.removeEventListener("pointerdown", press, true);
      for (const type of RELEASED) document.removeEventListener(type, release, true);
    };
  }, []);
  return useCallback((then: () => void) => {
    if (!down.current) return then();
    let timer = window.setTimeout(then, CLICK_MS);
    const released = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(then);
    };
    for (const type of RELEASED) document.addEventListener(type, released);
    return () => {
      window.clearTimeout(timer);
      for (const type of RELEASED) document.removeEventListener(type, released);
    };
  }, []);
}

interface VoyageDialogProps {
  /** Null for a new voyage. */
  voyage: Voyage | null;
  voyages: Voyage[];
  /** At least one. */
  vessels: Vessel[];
  /** The vessel to propose for a new voyage. */
  vesselId: number;
  onClose: () => void;
  onSaved?: () => void;
  /** To adjust a voyage that is not saved yet: it goes to `onDraft` instead of into the database. */
  draft?: VoyageDraft;
  onDraft?: (input: VoyageInput) => void;
}

export function VoyageDialog({ voyage, voyages, vessels, vesselId, onClose, onSaved, draft, onDraft }: VoyageDialogProps) {
  const [form, setForm] = useState<VoyageForm>(() =>
    draft
      ? formFromDraft(draft)
      : voyage
      ? formFrom(voyage)
      : { kind: "passage", vesselId, from: lastPort(voyages, vesselId), to: NO_PORT, departure: "", departureTime: "", arrival: "", arrivalTime: "", underWay: false, distance: "", cargo: "", notes: "", routes: [] },
  );
  const [errors, setErrors] = useState<Errors>({});
  const [error, setError] = useState<string | null>(null);
  const stay = form.kind === "stay";
  const s = t.voyages.stay;
  const set = (patch: Partial<VoyageForm>) => setForm((f) => ({ ...f, ...patch }));

  const chooseVessel = (id: number) => {
    const untouched = !voyage && !draft && form.from.name === lastPort(voyages, form.vesselId).name;
    set({ vesselId: id, ...(untouched && { from: lastPort(voyages, id) }) });
  };

  const [ports, setPorts] = useState<Port[]>([]);
  useEffect(() => {
    loadPorts().then(setPorts, (err) => console.error("Could not read the port list", err));
  }, []);
  /** One of the port fields has the focus. */
  const [typing, setTyping] = useState(false);
  const pair = useMemo((): PortPair | null => {
    // Half a name can be that of another port.
    if (stay || (typing && (form.from.id === null || form.to.id === null))) return null;
    const [from, to] = [listedPort(ports, form.from, voyages), listedPort(ports, form.to, voyages)];
    return from && to && !samePort(from, to) ? { key: `${from.id} ${from.name} > ${to.id} ${to.name}`, from, to } : null;
  }, [stay, typing, form.from, form.to, ports, voyages]);
  /** The ports the routes are shown for: the latest ones while another port is being typed. */
  const [shown, setShown] = useState<PortPair | null>(null);
  const afterClick = useAfterClick();
  useEffect(() => {
    if (pair || !typing) return afterClick(() => setShown(pair));
  }, [pair, typing, afterClick]);
  const ready = !stay && pair !== null && shown?.key === pair.key;

  const own = routeFor(form.routes, form.from, form.to);
  // Only for a voyage that is new, and only once the user can see it.
  const last = useMemo(() => (voyage || own || !ready ? null : previousRoute(voyages, form.from, form.to, null)), [voyage, own, ready, voyages, form.from, form.to]);
  const route = own ? own.route : last && routeText(last);
  /** For the ports it was worked out for, which may have changed since. */
  const chooseRoute = (from: PortRef, to: PortRef, route: string | null) =>
    setForm((f) => ({ ...f, routes: [{ from, to, route }, ...f.routes.filter((r) => r !== routeFor(f.routes, from, to))] }));

  /** The length of the only route there is. */
  const [only, setOnly] = useState<number | null>(null);
  useEffect(() => {
    setOnly(null);
    if (!shown || stay) return;
    let current = true;
    proposeRoutes(shown.from, shown.to, true).then(
      (routes) => current && setOnly(routes.length === 1 ? routes[0].nm : null),
      () => {},
    );
    return () => void (current = false);
  }, [shown, stay]);
  const estimate = ready && form.distance.trim() === "" ? (parseRoute(route)?.nm ?? only) : null;

  const save = async () => {
    const { errors, input } = validate(form, route, voyages, voyage?.id ?? null);
    try {
      // A code is not a name: when it is shared by several ports, one of them has to be chosen first.
      const ports = await loadPorts();
      for (const key of stay ? (["from"] as const) : (["from", "to"] as const)) {
        if (form[key].id === null && portsWithCode(ports, form[key].name).length > 0) errors[key] ??= t.voyages.chooseCode;
      }
      setErrors(errors);
      if (!input || Object.keys(errors).length > 0) return;
      if (onDraft) return onDraft(input);
      const db = await getDb();
      if (voyage) await updateVoyage(db, voyage.id, input);
      else await addVoyage(db, input);
      onSaved?.();
    } catch (err) {
      setError(String(err));
    }
  };

  return (
    <Modal
      title={stay ? (voyage || draft ? s.edit : s.add) : voyage || draft ? t.voyages.edit : t.voyages.add}
      wide
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            {t.actions.cancel}
          </button>
          <button className="btn btn-primary" onClick={save}>
            {draft ? t.voyages.fromText.done : t.actions.save}
          </button>
        </>
      }
    >
      {error && <div className="notice notice-error">{t.common.error(error)}</div>}
      <SegmentedControl
        label={s.kind}
        value={form.kind}
        onChange={(kind) => (set({ kind }), setErrors({}))}
        segments={[
          { id: "passage", label: s.passage },
          { id: "stay", label: s.stay },
        ]}
      />
      <Field label={t.seaTime.vessel}>
        <select className="input" value={form.vesselId} onChange={(e) => chooseVessel(Number(e.target.value))}>
          {vessels.map((v) => (
            <option key={v.id} value={v.id}>
              {v.imo_number ? `${v.name} (IMO ${v.imo_number})` : v.name}
            </option>
          ))}
        </select>
      </Field>
      <div
        className="row voyage-ports"
        onFocus={() => setTyping(true)}
        onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setTyping(false)}
      >
        <PortField label={stay ? s.port : t.voyages.from} value={form.from} error={errors.from} onChange={(from) => set({ from })} />
        {!stay && <PortField label={t.voyages.to} value={form.to} error={errors.to} onChange={(to) => set({ to })} />}
      </div>
      <div className="row">
        <Field label={stay ? s.from : t.voyages.departure} error={errors.departure}>
          <span className="date-time">
            <input className="input" placeholder={t.add.datePlaceholder} value={form.departure} onChange={(e) => set({ departure: e.target.value })} />
            <input
              className="input"
              aria-label={stay ? s.fromTime : t.voyages.departureTime}
              placeholder={t.voyages.timePlaceholder}
              value={form.departureTime}
              onChange={(e) => set({ departureTime: e.target.value })}
            />
          </span>
        </Field>
        <Field label={stay ? s.to : t.voyages.arrival} error={errors.arrival}>
          <span className="date-time">
            <input
              className="input"
              placeholder={t.add.datePlaceholder}
              value={form.underWay ? "" : form.arrival}
              disabled={form.underWay}
              onChange={(e) => set({ arrival: e.target.value })}
            />
            <input
              className="input"
              aria-label={stay ? s.toTime : t.voyages.arrivalTime}
              placeholder={t.voyages.timePlaceholder}
              value={form.underWay ? "" : form.arrivalTime}
              disabled={form.underWay}
              onChange={(e) => set({ arrivalTime: e.target.value })}
            />
          </span>
          <span className="checkbox">
            <input type="checkbox" checked={form.underWay} onChange={(e) => set({ underWay: e.target.checked })} />
            {stay ? s.stillThere : t.voyages.underWay}
          </span>
        </Field>
      </div>
      <p className="field-hint">{t.voyages.timeHint}</p>
      {shown && !stay && (
        <section className="route-question" inert={!ready}>
          <span className="field-label">
            {t.voyages.route.question} <span className="muted">({t.add.optional})</span>
          </span>
          <RouteChoice
            from={shown.from}
            to={shown.to}
            value={ready ? route : (routeFor(form.routes, shown.from, shown.to)?.route ?? null)}
            asLast={!own && last !== null}
            onChange={(route) => chooseRoute(shown.from, shown.to, route)}
          />
        </section>
      )}
      <div className="row">
        {!stay && (
          <Field label={t.voyages.distance} optional error={errors.distance}>
            <input className="input" inputMode="decimal" value={form.distance} onChange={(e) => set({ distance: e.target.value })} />
            {estimate !== null && !errors.distance && (
              <span className="field-hint">
                <strong>± {t.voyages.miles(new Intl.NumberFormat(language).format(Math.round(estimate)))}</strong> · {t.voyages.route.estimateHint}
              </span>
            )}
          </Field>
        )}
        <Field label={t.voyages.cargo} optional>
          <input className="input" placeholder={t.voyages.cargoPlaceholder} value={form.cargo} onChange={(e) => set({ cargo: e.target.value })} />
        </Field>
      </div>
      <Field label={t.add.notes} optional>
        <textarea className="input" rows={2} placeholder={stay ? s.notesPlaceholder : undefined} value={form.notes} onChange={(e) => set({ notes: e.target.value })} />
      </Field>
    </Modal>
  );
}
