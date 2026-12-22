import { t } from "../i18n";
import { MAX_BREADTH, MAX_LENGTH, parseMetres } from "../lib/domain/berths";
import { VESSEL_TYPES, type VesselType } from "../lib/domain/seaTime";
import type { Vessel, VesselInput } from "../lib/domain/vessels";
import { metresText } from "../lib/vesselText";
import { Field } from "./FormFields";

export interface VesselForm {
  name: string;
  type: VesselType | "";
  imo: string;
  /** In metres, as typed. */
  length: string;
  breadth: string;
}

export const EMPTY_VESSEL: VesselForm = { name: "", type: "", imo: "", length: "", breadth: "" };

export const vesselFormFrom = (v: Vessel): VesselForm => ({ name: v.name, type: v.vessel_type ?? "", imo: v.imo_number ?? "", length: metresText(v.length_m), breadth: metresText(v.breadth_m) });

export interface VesselErrors {
  name?: string;
  length?: string;
  breadth?: string;
}

export function sizeErrors({ length, breadth }: Pick<VesselForm, "length" | "breadth">): VesselErrors {
  const errors: VesselErrors = {};
  if (length.trim() && parseMetres(length, MAX_LENGTH) === null) errors.length = t.vessels.lengthInvalid;
  if (breadth.trim() && parseMetres(breadth, MAX_BREADTH) === null) errors.breadth = t.vessels.breadthInvalid;
  return errors;
}

/** `input` is null while something is missing or wrong. */
export function checkVessel(f: VesselForm): { errors: VesselErrors; input: VesselInput | null } {
  const errors = sizeErrors(f);
  if (!f.name.trim()) errors.name = t.seaTime.vesselRequired;
  if (Object.keys(errors).length > 0) return { errors, input: null };
  return {
    errors,
    input: { name: f.name.trim(), vessel_type: f.type || null, imo_number: f.imo.trim() || null, length_m: parseMetres(f.length, MAX_LENGTH), breadth_m: parseMetres(f.breadth, MAX_BREADTH) },
  };
}

interface SizeFieldsProps {
  value: Pick<VesselForm, "length" | "breadth">;
  errors: VesselErrors;
  optional?: boolean;
  onChange: (patch: Partial<Pick<VesselForm, "length" | "breadth">>) => void;
}

/** Length and breadth, to draw the vessel to scale in a port. */
export function SizeFields({ value, errors, optional, onChange }: SizeFieldsProps) {
  return (
    <div className="row">
      <Field label={t.vessels.length} optional={optional} error={errors.length}>
        <input className="input" inputMode="decimal" placeholder="89,95" value={value.length} onChange={(e) => onChange({ length: e.target.value })} />
      </Field>
      <Field label={t.vessels.breadth} optional={optional} error={errors.breadth}>
        <input className="input" inputMode="decimal" placeholder="14,4" value={value.breadth} onChange={(e) => onChange({ breadth: e.target.value })} />
      </Field>
    </div>
  );
}

interface VesselFieldsProps {
  value: VesselForm;
  errors: VesselErrors;
  onChange: (patch: Partial<VesselForm>) => void;
}

/** Name, type, IMO number and size; shared by the vessel list and the form of a period aboard. */
export function VesselFields({ value, errors, onChange }: VesselFieldsProps) {
  return (
    <>
      <Field label={t.vessels.name} error={errors.name}>
        <input className="input" placeholder={t.seaTime.vesselPlaceholder} value={value.name} onChange={(e) => onChange({ name: e.target.value })} autoFocus />
      </Field>
      <div className="row">
        <Field label={t.seaTime.vesselType} optional>
          <select className="input" value={value.type} onChange={(e) => onChange({ type: e.target.value as VesselType | "" })}>
            <option value="">{t.seaTime.chooseType}</option>
            {VESSEL_TYPES.map((type) => (
              <option key={type} value={type}>
                {t.seaTime.types[type]}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t.seaTime.imo} optional>
          <input className="input" inputMode="numeric" value={value.imo} onChange={(e) => onChange({ imo: e.target.value })} />
        </Field>
      </div>
      <SizeFields value={value} errors={errors} optional onChange={onChange} />
    </>
  );
}
