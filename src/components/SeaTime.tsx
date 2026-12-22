import { useCallback, useEffect, useMemo, useState } from "react";
import { t } from "../i18n";
import { getDb } from "../lib/db/connection";
import { addSeaService, deleteSeaService, listSeaService, updateSeaService, type SeaServiceInput } from "../lib/db/seaService";
import { addVessel, listVessels } from "../lib/db/vessels";
import { findVessel, type Vessel } from "../lib/domain/vessels";
import { formatDate, parseDisplayDate, todayIso } from "../lib/domain/dates";
import { REVALIDATION_DAYS, serviceDays, sortServices, summarizeSeaTime, type SeaService } from "../lib/domain/seaTime";
import { getInternshipGoal, getInternshipPeriod, setSetting, SETTING_KEYS } from "../lib/db/settings";
import { countsForInternship, DEFAULT_INTERNSHIP_GOAL, formatInternshipPeriod, internshipStatus, type InternshipPeriod } from "../lib/domain/internship";
import { ConfirmDialog } from "./ConfirmDialog";
import { Field } from "./FormFields";
import { InternshipGoal } from "./InternshipGoal";
import { InternshipReportDialog } from "./InternshipReportDialog";
import { Modal } from "./Modal";
import { checkVessel, EMPTY_VESSEL, VesselFields, type VesselErrors, type VesselForm } from "./VesselFields";

interface ServiceForm {
  /** Null for a vessel that is not in the list yet; its details are in `newVessel`. */
  vesselId: number | null;
  newVessel: VesselForm;
  rank: string;
  signOn: string;
  signOff: string;
  aboard: boolean;
  planned: string;
  counts: boolean;
  notes: string;
}

const EMPTY: ServiceForm = { vesselId: null, newVessel: EMPTY_VESSEL, rank: "", signOn: "", signOff: "", aboard: false, planned: "", counts: false, notes: "" };

const formFrom = (s: SeaService): ServiceForm => ({
  vesselId: s.vessel_id,
  newVessel: EMPTY_VESSEL,
  rank: s.rank ?? "",
  signOn: formatDate(s.sign_on),
  signOff: formatDate(s.sign_off),
  aboard: s.sign_off === null,
  planned: formatDate(s.planned_sign_off),
  counts: s.counts_for_internship === 1,
  notes: s.notes ?? "",
});

type Errors = Partial<Record<"signOn" | "signOff" | "planned", string>> & { vessel?: VesselErrors };

function validate(f: ServiceForm): { errors: Errors; input: Omit<SeaServiceInput, "vessel_id"> | null } {
  const errors: Errors = {};
  const vessel = f.vesselId === null ? checkVessel(f.newVessel) : null;
  if (vessel && !vessel.input) errors.vessel = vessel.errors;
  const on = parseDisplayDate(f.signOn);
  if (!f.signOn.trim()) errors.signOn = t.seaTime.signOnRequired;
  else if (!on) errors.signOn = t.add.errors.invalidDate;
  const off = f.aboard ? null : parseDisplayDate(f.signOff);
  if (!f.aboard) {
    if (!f.signOff.trim()) errors.signOff = t.seaTime.signOffRequired;
    else if (!off) errors.signOff = t.add.errors.invalidDate;
    else if (on && off < on) errors.signOff = t.seaTime.signOffBeforeOn;
  }
  const planned = f.aboard && f.planned.trim() ? parseDisplayDate(f.planned) : null;
  if (f.aboard && f.planned.trim()) {
    if (!planned) errors.planned = t.add.errors.invalidDate;
    else if (on && planned < on) errors.planned = t.seaTime.internship.plannedBeforeOn;
  }
  if (Object.keys(errors).length > 0 || !on) return { errors, input: null };
  const orNull = (v: string) => (v.trim() === "" ? null : v.trim());
  return {
    errors,
    input: {
      rank: orNull(f.rank),
      sign_on: on,
      sign_off: off,
      notes: orNull(f.notes),
      counts_for_internship: f.counts ? 1 : 0,
      planned_sign_off: planned,
    },
  };
}

/** Periods aboard, the totals that count for revalidating a CoC, and the form to add or edit. */
export function SeaTime() {
  const [services, setServices] = useState<SeaService[] | null>(null);
  const [vessels, setVessels] = useState<Vessel[]>([]);
  const [editing, setEditing] = useState<{ id: number | null; form: ServiceForm } | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [deleting, setDeleting] = useState<SeaService | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  /** Where the PDF went. */
  const [saved, setSaved] = useState<string | null>(null);
  const [goal, setGoal] = useState(DEFAULT_INTERNSHIP_GOAL);
  const [internship, setInternship] = useState<InternshipPeriod | null>(null);

  const reload = useCallback(async () => {
    try {
      const db = await getDb();
      const [list, vesselList, savedGoal, savedPeriod] = await Promise.all([listSeaService(db), listVessels(db), getInternshipGoal(db), getInternshipPeriod(db)]);
      setVessels(vesselList);
      setServices(sortServices(list));
      setGoal(savedGoal);
      setInternship(savedPeriod);
    } catch (err) {
      setError(String(err));
    }
  }, []);
  useEffect(() => void reload(), [reload]);

  const today = todayIso();
  const status = useMemo(() => internshipStatus(services ?? [], goal, today, internship), [services, goal, today, internship]);
  const summary = useMemo(() => summarizeSeaTime(services ?? [], today), [services, today]);

  const saveSetting = (key: string, value: string) => {
    getDb()
      .then((db) => setSetting(db, key, value))
      .catch((err) => setError(String(err)));
  };

  const save = async () => {
    if (!editing) return;
    const { errors, input } = validate(editing.form);
    setErrors(errors);
    if (!input) return;
    try {
      const db = await getDb();
      let vesselId = editing.form.vesselId;
      const details = checkVessel(editing.form.newVessel).input;
      if (vesselId === null && details) vesselId = findVessel(vessels, details.name, details.imo_number)?.id ?? (await addVessel(db, details));
      if (vesselId === null) return;
      if (editing.id === null) await addSeaService(db, { ...input, vessel_id: vesselId });
      else await updateSeaService(db, editing.id, { ...input, vessel_id: vesselId });
      setEditing(null);
      await reload();
    } catch (err) {
      setError(String(err));
    }
  };

  const set = (patch: Partial<ServiceForm>) => setEditing((e) => (e ? { ...e, form: { ...e.form, ...patch } } : e));
  const progress = Math.min(1, summary.lastFiveYears / REVALIDATION_DAYS);

  if (services === null) return error ? <div className="notice notice-error">{t.common.error(error)}</div> : null;

  return (
    <div className="sea-time">
      {error && <div className="notice notice-error">{t.common.error(error)}</div>}
      <p className="muted">{t.seaTime.intro}</p>

      <div className="stat-row">
        <div className="stat">
          <span className="stat-label">{t.seaTime.total}</span>
          <strong>{t.seaTime.days(summary.totalDays)}</strong>
        </div>
        <div className="stat">
          <span className="stat-label">{t.seaTime.lastFiveYears}</span>
          <strong>{t.seaTime.days(summary.lastFiveYears)}</strong>
        </div>
        <div className="stat">
          <span className="stat-label">{t.seaTime.lastSixMonths}</span>
          <strong>{t.seaTime.days(summary.lastSixMonths)}</strong>
        </div>
      </div>

      <InternshipGoal
        goal={goal}
        internship={internship}
        status={status}
        today={today}
        onGoal={(next) => (setGoal(next), saveSetting(SETTING_KEYS.internshipGoal, String(next)))}
        onInternship={(next) => (setInternship(next), saveSetting(SETTING_KEYS.internshipPeriod, formatInternshipPeriod(next)))}
        onReport={() => (setSaved(null), setReporting(true))}
      />
      {saved && <div className="notice notice-info">{t.pdf.saved(saved)}</div>}

      <div className="fieldset revalidation">
        <span className="field-label">{t.seaTime.revalidation}</span>
        <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={REVALIDATION_DAYS} aria-valuenow={summary.lastFiveYears}>
          <span style={{ width: `${progress * 100}%` }} className={progress >= 1 ? "done" : undefined} />
        </div>
        <span className={summary.missingForRevalidation === 0 ? "expiry-valid" : "muted"}>
          {summary.missingForRevalidation === 0 ? t.seaTime.enough : t.seaTime.missing(summary.missingForRevalidation)}
        </span>
        {summary.aboard && <span className="badge badge-valid aboard-badge">{t.seaTime.aboardNow(summary.aboard.vessel_name)}</span>}
      </div>

      <div className="toolbar">
        <span className="spacer" />
        <button className="btn btn-primary" onClick={() => (setErrors({}), setEditing({ id: null, form: { ...EMPTY, vesselId: services[0]?.vessel_id ?? vessels[0]?.id ?? null, counts: services[0]?.counts_for_internship === 1 } }))}>
          {t.seaTime.add}
        </button>
      </div>

      {services.length === 0 ? (
        <p className="muted">{t.seaTime.empty}</p>
      ) : (
        <table className="doc-table">
          <thead>
            <tr>
              <th>{t.seaTime.vessel}</th>
              <th>{t.seaTime.rank}</th>
              <th>{t.seaTime.signOn}</th>
              <th>{t.seaTime.signOff}</th>
              <th>{t.seaTime.total}</th>
              <th aria-label={t.overview.columns.actions} />
            </tr>
          </thead>
          <tbody>
            {services.map((s) => (
              <tr key={s.id}>
                <td>
                  <strong>{s.vessel_name}</strong>
                  <div className="muted small">{[s.vessel_type && t.seaTime.types[s.vessel_type], s.imo_number && `IMO ${s.imo_number}`].filter(Boolean).join(" · ")}</div>
                </td>
                <td>
                  {s.rank ?? "—"} {countsForInternship(s, internship) && <span className="badge badge-no-expiry">{t.seaTime.internship.badge}</span>}
                </td>
                <td>{formatDate(s.sign_on)}</td>
                <td>{s.sign_off ? formatDate(s.sign_off) : <span className="badge badge-valid">{t.seaTime.today}</span>}</td>
                <td>{t.seaTime.days(serviceDays(s, today))}</td>
                <td>
                  <div className="doc-actions">
                    <button className="btn btn-small" onClick={() => (setErrors({}), setEditing({ id: s.id, form: formFrom(s) }))}>
                      {t.actions.edit}
                    </button>
                    <button className="btn btn-small btn-danger-quiet" onClick={() => setDeleting(s)}>
                      {t.actions.delete}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {(summary.byRank.length > 1 || summary.byVesselType.length > 1) && (
        <div className="breakdown">
          {summary.byRank.length > 1 && (
            <div className="fieldset">
              <span className="field-label">{t.seaTime.byRank}</span>
              <dl className="facts">
                {summary.byRank.map(([rank, days]) => (
                  <div key={rank} style={{ display: "contents" }}>
                    <dt>{rank}</dt>
                    <dd>{t.seaTime.days(days)}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
          {summary.byVesselType.length > 1 && (
            <div className="fieldset">
              <span className="field-label">{t.seaTime.byType}</span>
              <dl className="facts">
                {summary.byVesselType.map(([type, days]) => (
                  <div key={type ?? "none"} style={{ display: "contents" }}>
                    <dt>{type ? t.seaTime.types[type] : "—"}</dt>
                    <dd>{t.seaTime.days(days)}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </div>
      )}

      <p className="field-hint">{t.seaTime.indicative}</p>

      {editing && (
        <Modal
          title={editing.id === null ? t.seaTime.add : t.seaTime.edit}
          wide
          onClose={() => setEditing(null)}
          footer={
            <>
              <button className="btn" onClick={() => setEditing(null)}>
                {t.actions.cancel}
              </button>
              <button className="btn btn-primary" onClick={save}>
                {t.actions.save}
              </button>
            </>
          }
        >
          {vessels.length > 0 && (
            <Field label={t.seaTime.vessel}>
              <select className="input" value={editing.form.vesselId ?? ""} onChange={(e) => set({ vesselId: e.target.value ? Number(e.target.value) : null })}>
                {vessels.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.imo_number ? `${v.name} (IMO ${v.imo_number})` : v.name}
                  </option>
                ))}
                <option value="">{t.vessels.other}</option>
              </select>
            </Field>
          )}
          {editing.form.vesselId === null && (
            <VesselFields
              value={editing.form.newVessel}
              errors={errors.vessel ?? {}}
              onChange={(patch) => setEditing((e) => (e ? { ...e, form: { ...e.form, newVessel: { ...e.form.newVessel, ...patch } } } : e))}
            />
          )}
          <Field label={t.seaTime.rank} optional>
            <input className="input" placeholder={t.seaTime.rankPlaceholder} value={editing.form.rank} onChange={(e) => set({ rank: e.target.value })} />
          </Field>
          <div className="row">
            <Field label={t.seaTime.signOn} error={errors.signOn}>
              <input className="input" placeholder={t.add.datePlaceholder} value={editing.form.signOn} onChange={(e) => set({ signOn: e.target.value })} />
            </Field>
            <Field label={t.seaTime.signOff} error={errors.signOff}>
              <input
                className="input"
                placeholder={t.add.datePlaceholder}
                value={editing.form.aboard ? "" : editing.form.signOff}
                disabled={editing.form.aboard}
                onChange={(e) => set({ signOff: e.target.value })}
              />
              <span className="checkbox">
                <input type="checkbox" checked={editing.form.aboard} onChange={(e) => set({ aboard: e.target.checked })} />
                {t.seaTime.stillAboard}
              </span>
            </Field>
          </div>
          {editing.form.aboard && (
            <div className="row">
              <Field label={t.seaTime.internship.plannedSignOff} optional error={errors.planned}>
                <input className="input" placeholder={t.add.datePlaceholder} value={editing.form.planned} onChange={(e) => set({ planned: e.target.value })} />
              </Field>
            </div>
          )}
          {internship ? (
            <p className="field-hint">{t.seaTime.internship.periodActive}</p>
          ) : (
            <label className="checkbox">
              <input type="checkbox" checked={editing.form.counts} onChange={(e) => set({ counts: e.target.checked })} />
              {t.seaTime.internship.counts}
            </label>
          )}
          <Field label={t.add.notes} optional>
            <textarea className="input" rows={2} value={editing.form.notes} onChange={(e) => set({ notes: e.target.value })} />
          </Field>
        </Modal>
      )}

      {reporting && (
        <InternshipReportDialog services={services} goal={goal} internship={internship} onClose={() => setReporting(false)} onSaved={(path) => (setReporting(false), setSaved(path))} />
      )}

      {deleting && (
        <ConfirmDialog
          title={t.seaTime.deleteTitle}
          confirmLabel={t.remove.confirm}
          danger
          onCancel={() => setDeleting(null)}
          onConfirm={async () => {
            try {
              await deleteSeaService(await getDb(), deleting.id);
              setDeleting(null);
              await reload();
            } catch (err) {
              setError(String(err));
            }
          }}
        >
          <p>{t.seaTime.deleteMessage(deleting.vessel_name, formatDate(deleting.sign_on))}</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
