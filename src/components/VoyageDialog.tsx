import { useState } from "react";
import { t } from "../i18n";
import { getDb } from "../lib/db/connection";
import { addVoyage, updateVoyage, type VoyageInput } from "../lib/db/voyages";
import { formatDate, parseDisplayDate } from "../lib/domain/dates";
import { portsWithCode } from "../lib/domain/ports";
import type { Vessel } from "../lib/domain/vessels";
import type { VoyageDraft } from "../lib/domain/voyageDraft";
import { fromPort, isStay, overlapping, parseDistance, parseTime, toPort, type PortRef, type Voyage } from "../lib/domain/voyages";
import { loadPorts } from "../lib/ports";
import { Field } from "./FormFields";
import { Modal } from "./Modal";
import { PortField } from "./PortField";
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
}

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
});

/** What is missing stays empty; an unknown end does not mean still under way. */
const formFromDraft = ({ input, missing }: VoyageDraft): VoyageForm => ({
  ...formFrom(input),
  // Without a port yet, a stay still looks like one: nothing sailed, and nowhere to.
  kind: input.distance_nm === 0 && input.from_port === input.to_port ? "stay" : "passage",
  underWay: input.arrival_date === null && !missing.includes("end"),
});

type Errors = Partial<Record<"from" | "to" | "departure" | "arrival" | "distance", string>>;

function validate(f: VoyageForm, voyages: Voyage[], ownId: number | null): { errors: Errors; input: VoyageInput | null } {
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
    },
  };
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
      : { kind: "passage", vesselId, from: lastPort(voyages, vesselId), to: NO_PORT, departure: "", departureTime: "", arrival: "", arrivalTime: "", underWay: false, distance: "", cargo: "", notes: "" },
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
  const save = async () => {
    const { errors, input } = validate(form, voyages, voyage?.id ?? null);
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
      <div className="row">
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
      <div className="row">
        {!stay && (
          <Field label={t.voyages.distance} optional error={errors.distance}>
            <input className="input" inputMode="decimal" value={form.distance} onChange={(e) => set({ distance: e.target.value })} />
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
