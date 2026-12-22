import { useCallback, useEffect, useState } from "react";
import { t } from "../i18n";
import { getDb } from "../lib/db/connection";
import { listSeaService } from "../lib/db/seaService";
import { addVessel, deleteVessel, listVessels, updateVessel } from "../lib/db/vessels";
import { listVoyages } from "../lib/db/voyages";
import { todayIso } from "../lib/domain/dates";
import { daysInWindow, type SeaService } from "../lib/domain/seaTime";
import type { Vessel } from "../lib/domain/vessels";
import { ConfirmDialog } from "./ConfirmDialog";
import { Modal } from "./Modal";
import { sizeText } from "../lib/vesselText";
import { checkVessel, EMPTY_VESSEL, VesselFields, vesselFormFrom, type VesselErrors, type VesselForm } from "./VesselFields";

/** The vessels the user sailed on, with the days aboard each. */
export function Vessels() {
  const [data, setData] = useState<{ vessels: Vessel[]; services: SeaService[]; sailed: Set<number> } | null>(null);
  const [editing, setEditing] = useState<{ id: number | null; form: VesselForm } | null>(null);
  const [errors, setErrors] = useState<VesselErrors>({});
  const [deleting, setDeleting] = useState<Vessel | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const db = await getDb();
      const [vessels, services, voyages] = await Promise.all([listVessels(db), listSeaService(db), listVoyages(db)]);
      setData({ vessels, services, sailed: new Set(voyages.map((v) => v.vessel_id)) });
    } catch (err) {
      setError(String(err));
    }
  }, []);
  useEffect(() => void reload(), [reload]);

  const open = (id: number | null, form: VesselForm) => {
    setErrors({});
    setEditing({ id, form });
  };
  const save = async () => {
    if (!editing) return;
    const { errors: found, input } = checkVessel(editing.form);
    setErrors(found);
    if (!input) return;
    try {
      const db = await getDb();
      if (editing.id === null) await addVessel(db, input);
      else await updateVessel(db, editing.id, input);
      setEditing(null);
      await reload();
    } catch (err) {
      setError(String(err));
    }
  };

  if (!data) return error ? <div className="notice notice-error">{t.common.error(error)}</div> : null;
  const today = todayIso();

  return (
    <div className="sea-time">
      {error && <div className="notice notice-error">{t.common.error(error)}</div>}
      <p className="muted">{t.vessels.intro}</p>
      <div className="toolbar">
        <span className="spacer" />
        <button className="btn btn-primary" onClick={() => open(null, EMPTY_VESSEL)}>
          {t.vessels.add}
        </button>
      </div>

      {data.vessels.length === 0 ? (
        <p className="muted">{t.vessels.empty}</p>
      ) : (
        <table className="doc-table">
          <thead>
            <tr>
              <th>{t.seaTime.vessel}</th>
              <th>{t.seaTime.vesselType}</th>
              <th>{t.seaTime.imo}</th>
              <th>{t.vessels.size}</th>
              <th>{t.seaTime.title}</th>
              <th aria-label={t.overview.columns.actions} />
            </tr>
          </thead>
          <tbody>
            {data.vessels.map((v) => {
              const services = data.services.filter((s) => s.vessel_id === v.id);
              const inUse = services.length > 0 || data.sailed.has(v.id);
              return (
                <tr key={v.id}>
                  <td>
                    <strong>{v.name}</strong>
                  </td>
                  <td>{v.vessel_type ? t.seaTime.types[v.vessel_type] : "—"}</td>
                  <td>{v.imo_number ?? "—"}</td>
                  <td>{sizeText(v) ?? "—"}</td>
                  <td>{t.seaTime.days(daysInWindow(services, "1900-01-01", today))}</td>
                  <td>
                    <div className="doc-actions">
                      <button className="btn btn-small" onClick={() => open(v.id, vesselFormFrom(v))}>
                        {t.actions.edit}
                      </button>
                      <button
                        className="btn btn-small btn-danger-quiet"
                        disabled={inUse}
                        title={inUse ? t.vessels.inUse : undefined}
                        onClick={() => setDeleting(v)}
                      >
                        {t.actions.delete}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {editing && (
        <Modal
          title={editing.id === null ? t.vessels.add : t.vessels.edit}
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
          <VesselFields
            value={editing.form}
            errors={errors}
            onChange={(patch) => setEditing((e) => (e ? { ...e, form: { ...e.form, ...patch } } : e))}
          />
        </Modal>
      )}

      {deleting && (
        <ConfirmDialog
          title={t.vessels.deleteTitle}
          confirmLabel={t.remove.confirm}
          danger
          onCancel={() => setDeleting(null)}
          onConfirm={async () => {
            try {
              await deleteVessel(await getDb(), deleting.id);
              setDeleting(null);
              await reload();
            } catch (err) {
              setError(String(err));
            }
          }}
        >
          <p>{t.vessels.deleteMessage(deleting.name)}</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
