import type { FormEvent } from "react";
import { t } from "../i18n";
import { MAX_BREADTH, MAX_LENGTH, parseHeading, parseMetres, isWithin } from "../lib/domain/berths";
import { parseDisplayDate } from "../lib/domain/dates";
import type { Vessel } from "../lib/domain/vessels";
import type { PortVisit } from "../lib/domain/visitedPorts";
import { parseTime } from "../lib/domain/voyages";
import { Field } from "./FormFields";
import { SizeFields, sizeErrors, type VesselErrors } from "./VesselFields";

/** A berth as it is being filled in. */
export interface BerthDraft {
  /** Null for a new one. */
  id: number | null;
  visit: PortVisit;
  lat: number;
  lon: number;
  heading: number;
  /** As typed. */
  headingText: string;
  date: string;
  time: string;
  name: string;
  /** Asked for when the vessel has no size yet. */
  length: string;
  breadth: string;
}

export interface BerthErrors extends VesselErrors {
  date?: string;
  time?: string;
  heading?: string;
}

export const hasSize = (vessel: Vessel) => vessel.length_m !== null && vessel.breadth_m !== null;

/** The size to draw with: of the vessel, or as typed so far, or else that of a small coaster. */
export const draftSize = (vessel: Vessel, draft: Pick<BerthDraft, "length" | "breadth">) => ({
  length: vessel.length_m ?? parseMetres(draft.length, MAX_LENGTH) ?? 90,
  breadth: vessel.breadth_m ?? parseMetres(draft.breadth, MAX_BREADTH) ?? 14,
});

export function checkBerth(draft: BerthDraft, vessel: Vessel): BerthErrors {
  const errors: BerthErrors = hasSize(vessel) ? {} : sizeErrors(draft);
  if (vessel.length_m === null && !draft.length.trim()) errors.length = t.vessels.lengthInvalid;
  if (vessel.breadth_m === null && !draft.breadth.trim()) errors.breadth = t.vessels.breadthInvalid;
  const date = parseDisplayDate(draft.date);
  if (!date) errors.date = t.add.errors.invalidDate;
  else if (!isWithin(draft.visit, date)) errors.date = t.voyages.globe.berth.outside;
  if (draft.time.trim() && !parseTime(draft.time)) errors.time = t.voyages.invalidTime;
  if (parseHeading(draft.headingText) === null) errors.heading = t.voyages.globe.berth.headingInvalid;
  return errors;
}

interface BerthFormProps {
  draft: BerthDraft;
  vessel: Vessel;
  errors: BerthErrors;
  busy: boolean;
  onChange: (patch: Partial<BerthDraft>) => void;
  onBring: () => void;
  onDelete: () => void;
  onCancel: () => void;
  onSave: () => void;
}

/** The date, name and heading of a berth, while the vessel itself is moved on the map. */
export function BerthForm({ draft, vessel, errors, busy, onChange, onBring, onDelete, onCancel, onSave }: BerthFormProps) {
  const b = t.voyages.globe.berth;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSave();
  };
  return (
    <form className="map-card berth-form" onSubmit={submit} aria-label={b.title(vessel.name)}>
      <strong>{b.title(vessel.name)}</strong>
      <span className="field-hint">{b.hint}</span>
      {!hasSize(vessel) && <SizeFields value={draft} errors={errors} onChange={onChange} />}
      <div className="row">
        <Field label={b.since} error={errors.date}>
          <input className="input" inputMode="numeric" placeholder={t.add.datePlaceholder} value={draft.date} onChange={(e) => onChange({ date: e.target.value })} />
        </Field>
        <Field label={b.time} optional error={errors.time}>
          <input className="input" inputMode="numeric" placeholder={t.voyages.timePlaceholder} value={draft.time} onChange={(e) => onChange({ time: e.target.value })} />
        </Field>
      </div>
      <div className="row">
        <Field label={b.name} optional>
          <input className="input" placeholder={b.namePlaceholder} value={draft.name} onChange={(e) => onChange({ name: e.target.value })} />
        </Field>
        <Field label={b.heading} error={errors.heading}>
          <input
            className="input"
            inputMode="numeric"
            value={draft.headingText}
            onChange={(e) => onChange({ headingText: e.target.value, heading: parseHeading(e.target.value) ?? draft.heading })}
          />
        </Field>
      </div>
      <div className="berth-buttons">
        <button type="button" className="btn btn-small" onClick={onBring}>
          {b.bring}
        </button>
        {draft.id !== null && (
          <button type="button" className="btn btn-small btn-danger-quiet" onClick={onDelete}>
            {t.actions.delete}
          </button>
        )}
        <span className="berth-save">
          <button type="button" className="btn btn-small" onClick={onCancel}>
            {t.actions.cancel}
          </button>
          <button className="btn btn-small btn-primary" disabled={busy}>
            {t.actions.save}
          </button>
        </span>
      </div>
    </form>
  );
}
