import { useCallback, useEffect, useMemo, useState } from "react";
import { t } from "../i18n";
import { getDb } from "../lib/db/connection";
import { addSeaService, deleteSeaService, listSeaService, updateSeaService, type SeaServiceInput } from "../lib/db/seaService";
import { formatDate, parseDisplayDate, todayIso } from "../lib/domain/dates";
import { REVALIDATION_DAYS, serviceDays, sortServices, summarizeSeaTime, VESSEL_TYPES, type SeaService, type VesselType } from "../lib/domain/seaTime";
import { longDate } from "../lib/dateText";
import { getInternshipGoal, setSetting, SETTING_KEYS } from "../lib/db/settings";
import { DEFAULT_INTERNSHIP_GOAL, internshipStatus, isInternshipGoal } from "../lib/domain/internship";
import { ConfirmDialog } from "./ConfirmDialog";
import { Field } from "./FormFields";
import { Modal } from "./Modal";

interface ServiceForm {
  vessel: string;
  type: VesselType | "";
  imo: string;
  rank: string;
  signOn: string;
  signOff: string;
  aboard: boolean;
  planned: string;
  counts: boolean;
  notes: string;
}

const EMPTY: ServiceForm = { vessel: "", type: "", imo: "", rank: "", signOn: "", signOff: "", aboard: false, planned: "", counts: false, notes: "" };

const formFrom = (s: SeaService): ServiceForm => ({
  vessel: s.vessel_name,
  type: s.vessel_type ?? "",
  imo: s.imo_number ?? "",
  rank: s.rank ?? "",
  signOn: formatDate(s.sign_on),
  signOff: formatDate(s.sign_off),
  aboard: s.sign_off === null,
  planned: formatDate(s.planned_sign_off),
  counts: s.counts_for_internship === 1,
  notes: s.notes ?? "",
});

type Errors = Partial<Record<"vessel" | "signOn" | "signOff" | "planned", string>>;

function validate(f: ServiceForm): { errors: Errors; input: SeaServiceInput | null } {
  const errors: Errors = {};
  if (!f.vessel.trim()) errors.vessel = t.seaTime.vesselRequired;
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
      vessel_name: f.vessel,
      vessel_type: f.type || null,
      imo_number: orNull(f.imo),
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
  const [editing, setEditing] = useState<{ id: number | null; form: ServiceForm } | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [deleting, setDeleting] = useState<SeaService | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [goal, setGoal] = useState(DEFAULT_INTERNSHIP_GOAL);
  /** The goal as typed; saved once it is a valid number. */
  const [goalText, setGoalText] = useState(String(DEFAULT_INTERNSHIP_GOAL));

  const reload = useCallback(async () => {
    try {
      const db = await getDb();
      const [list, savedGoal] = await Promise.all([listSeaService(db), getInternshipGoal(db)]);
      setServices(sortServices(list));
      setGoal(savedGoal);
      setGoalText(String(savedGoal));
    } catch (err) {
      setError(String(err));
    }
  }, []);
  useEffect(() => void reload(), [reload]);

  const today = todayIso();
  const internship = useMemo(() => internshipStatus(services ?? [], goal, today), [services, goal, today]);
  const summary = useMemo(() => summarizeSeaTime(services ?? [], today), [services, today]);

  const changeGoal = (text: string) => {
    setGoalText(text);
    const next = Number(text);
    if (!isInternshipGoal(next)) return;
    setGoal(next);
    getDb()
      .then((db) => setSetting(db, SETTING_KEYS.internshipGoal, String(next)))
      .catch((err) => setError(String(err)));
  };

  const save = async () => {
    if (!editing) return;
    const { errors, input } = validate(editing.form);
    setErrors(errors);
    if (!input) return;
    try {
      const db = await getDb();
      if (editing.id === null) await addSeaService(db, input);
      else await updateSeaService(db, editing.id, input);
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

      {internship && (
        <div className="fieldset revalidation">
          <div className="goal-row">
            <span className="field-label">{t.seaTime.internship.days}</span>
            <span className="spacer" />
            <label htmlFor="internship-goal">{t.seaTime.internship.goalField}</label>
            <input
              id="internship-goal"
              className={`input${isInternshipGoal(Number(goalText)) ? "" : " input-error"}`}
              inputMode="numeric"
              value={goalText}
              onChange={(e) => changeGoal(e.target.value)}
              onBlur={() => setGoalText(String(goal))}
            />
          </div>
          {!isInternshipGoal(Number(goalText)) && <span className="field-error">{t.seaTime.internship.goalInvalid}</span>}
          <div className="progress" role="progressbar" aria-label={t.seaTime.internship.days} aria-valuemin={0} aria-valuemax={goal} aria-valuenow={Math.min(goal, internship.days)}>
            <span style={{ width: `${Math.min(1, internship.days / goal) * 100}%` }} className={internship.missing === 0 ? "done" : undefined} />
          </div>
          <span className={internship.missing === 0 ? "expiry-valid" : "muted"}>
            {t.seaTime.days(internship.days)}.{" "}
            {internship.goalDate
              ? `${internship.missing === 0 ? t.start.reachedOn : t.start.earliest}: ${longDate(internship.goalDate)}`
              : t.start.needPeriod(internship.missing)}
          </span>
        </div>
      )}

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
        <button className="btn btn-primary" onClick={() => (setErrors({}), setEditing({ id: null, form: { ...EMPTY, counts: services[0]?.counts_for_internship === 1 } }))}>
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
                  {s.rank ?? "—"} {s.counts_for_internship === 1 && <span className="badge badge-no-expiry">{t.seaTime.internship.badge}</span>}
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
          <div className="row">
            <Field label={t.seaTime.vessel} error={errors.vessel}>
              <input className="input" placeholder={t.seaTime.vesselPlaceholder} value={editing.form.vessel} onChange={(e) => set({ vessel: e.target.value })} autoFocus />
            </Field>
            <Field label={t.seaTime.vesselType} optional>
              <select className="input" value={editing.form.type} onChange={(e) => set({ type: e.target.value as VesselType | "" })}>
                <option value="">{t.seaTime.chooseType}</option>
                {VESSEL_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {t.seaTime.types[type]}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="row">
            <Field label={t.seaTime.rank} optional>
              <input className="input" placeholder={t.seaTime.rankPlaceholder} value={editing.form.rank} onChange={(e) => set({ rank: e.target.value })} />
            </Field>
            <Field label={t.seaTime.imo} optional>
              <input className="input" inputMode="numeric" value={editing.form.imo} onChange={(e) => set({ imo: e.target.value })} />
            </Field>
          </div>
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
          <label className="checkbox">
            <input type="checkbox" checked={editing.form.counts} onChange={(e) => set({ counts: e.target.checked })} />
            {t.seaTime.internship.counts}
          </label>
          <Field label={t.add.notes} optional>
            <textarea className="input" rows={2} value={editing.form.notes} onChange={(e) => set({ notes: e.target.value })} />
          </Field>
        </Modal>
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
