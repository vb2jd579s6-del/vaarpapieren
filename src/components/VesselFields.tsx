import { t } from "../i18n";
import { VESSEL_TYPES, type VesselType } from "../lib/domain/seaTime";
import type { Vessel, VesselInput } from "../lib/domain/vessels";
import { Field } from "./FormFields";

export interface VesselForm {
  name: string;
  type: VesselType | "";
  imo: string;
}

export const EMPTY_VESSEL: VesselForm = { name: "", type: "", imo: "" };

export const vesselFormFrom = (v: Vessel): VesselForm => ({ name: v.name, type: v.vessel_type ?? "", imo: v.imo_number ?? "" });

/** Null while the name is missing. */
export function vesselInput(f: VesselForm): VesselInput | null {
  return f.name.trim() ? { name: f.name.trim(), vessel_type: f.type || null, imo_number: f.imo.trim() || null } : null;
}

interface VesselFieldsProps {
  value: VesselForm;
  error?: string;
  onChange: (patch: Partial<VesselForm>) => void;
}

/** Name, type and IMO number; shared by the vessel list and the form of a period aboard. */
export function VesselFields({ value, error, onChange }: VesselFieldsProps) {
  return (
    <>
      <Field label={t.vessels.name} error={error}>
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
    </>
  );
}
