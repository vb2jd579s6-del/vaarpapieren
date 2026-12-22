import { useEffect, useState, useSyncExternalStore } from "react";
import { t } from "../i18n";
import { mapId } from "../lib/domain/portMap";
import type { Port } from "../lib/domain/ports";
import { findPortMaps, onPortMaps, portMaps, removePortMap } from "../lib/portMaps";
import { countryName, loadPorts } from "../lib/ports";
import { ConfirmDialog } from "./ConfirmDialog";

const megabytes = (bytes: number) => Math.max(0.1, bytes / 1e6);

/** The detailed maps on this computer, with their size, to remove the ones that are not needed. */
export function PortMapList() {
  const m = t.settings.maps;
  const maps = useSyncExternalStore(onPortMaps, portMaps);
  const [ports, setPorts] = useState<Map<string, Port>>(new Map());
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    findPortMaps().catch((err) => setError(t.common.error(String(err))));
    loadPorts().then((all) => setPorts(new Map(all.map((p) => [mapId(p), p]))), (err) => setError(t.common.error(String(err))));
  }, []);

  const nameOf = (id: string) => ports.get(id)?.name ?? id;
  const list = [...maps.saved].map(([id, { bytes, area }]) => ({ id, bytes, fairway: area.fairway !== null })).sort((a, b) => nameOf(a.id).localeCompare(nameOf(b.id)));

  const remove = async () => {
    if (removing === null) return;
    setBusy(true);
    setError(null);
    try {
      await removePortMap(removing);
    } catch (err) {
      setError(t.common.error(String(err)));
    } finally {
      setBusy(false);
      setRemoving(null);
    }
  };

  return (
    <div className="field">
      <span className="field-label">{m.title}</span>
      {list.length === 0 ? (
        <p className="field-hint">{m.none}</p>
      ) : (
        <>
          <ul className="port-maps">
            {list.map(({ id, bytes, fairway }) => {
              const port = ports.get(id);
              return (
                <li key={id}>
                  <span>
                    <strong>{nameOf(id)}</strong> <span className="muted">{[port && countryName(port.country), fairway && m.withFairway].filter(Boolean).join(" · ")}</span>
                  </span>
                  <span className="muted">{m.size(megabytes(bytes))}</span>
                  <button className="btn btn-small btn-danger-quiet" aria-label={m.remove(nameOf(id))} disabled={maps.busy.has(id)} onClick={() => setRemoving(id)}>
                    {t.actions.delete}
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="field-hint">{m.total(megabytes(list.reduce((sum, { bytes }) => sum + bytes, 0)))}</p>
        </>
      )}
      {error && <span className="field-error">{error}</span>}
      {removing !== null && (
        <ConfirmDialog title={m.confirmTitle} confirmLabel={t.actions.delete} danger busy={busy} onConfirm={remove} onCancel={() => setRemoving(null)}>
          <p>{m.confirm(nameOf(removing))}</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
