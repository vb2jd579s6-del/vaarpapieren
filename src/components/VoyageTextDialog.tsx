import { useState } from "react";
import { t } from "../i18n";
import { getDb } from "../lib/db/connection";
import { addVoyage } from "../lib/db/voyages";
import { formatDate, todayIso } from "../lib/domain/dates";
import { findPort, type Port } from "../lib/domain/ports";
import type { SeaService } from "../lib/domain/seaTime";
import type { Vessel } from "../lib/domain/vessels";
import { asVoyage, draftFrom, draftProblem, type VoyageDraft } from "../lib/domain/voyageDraft";
import { readVoyageText } from "../lib/domain/voyageText";
import { isStay, type Voyage } from "../lib/domain/voyages";
import { countryName } from "../lib/ports";
import { Field } from "./FormFields";
import { Modal } from "./Modal";
import { VoyageDialog } from "./VoyageDialog";

interface Item {
  id: number;
  draft: VoyageDraft;
  chosen: boolean;
}

interface VoyageTextDialogProps {
  /** Kept by the page, so closing the window does not lose what was typed. */
  text: string;
  onText: (text: string) => void;
  voyages: Voyage[];
  services: SeaService[];
  vessels: Vessel[];
  ports: Port[];
  /** For a day on which the user was on no vessel. */
  vesselId: number;
  onClose: () => void;
  onSaved: () => void;
}

const when = (date: string | null, time: string | null) => (date ? [formatDate(date), time].filter(Boolean).join(" ") : "?");

/** Reads voyages from notes and shows them; only what the user approves is saved. */
export function VoyageTextDialog({ text, onText, voyages, services, vessels, ports, vesselId, onClose, onSaved }: VoyageTextDialogProps) {
  const [found, setFound] = useState<{ items: Item[]; unused: string[] } | null>(null);
  const [adjusting, setAdjusting] = useState<Item | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const v = t.voyages;
  const f = v.fromText;

  /** Everything `item` must fit in with: the saved voyages, and the other drafts that are chosen. */
  const others = (items: Item[], item: Item) => [...voyages, ...items.filter((i) => i.chosen && i.id !== item.id).map((i) => asVoyage(i.draft.input, -i.id - 1))];

  const read = () => {
    const { proposals, unused } = readVoyageText(text, ports, vessels, todayIso());
    // Without doubt and possible: ticked beforehand. The rest the user has to look at first.
    const items: Item[] = [];
    proposals.forEach((p, id) => {
      const item = { id, draft: draftFrom(p, services, vesselId), chosen: false };
      items.push({ ...item, chosen: item.draft.doubts.length === 0 && draftProblem(item.draft, others(items, item)) === null });
    });
    // What is about to be added comes first, so it is in view.
    setFound({ items: items.sort((a, b) => Number(b.chosen) - Number(a.chosen)), unused });
  };
  const change = (id: number, patch: Partial<Item>) => setFound((now) => now && { ...now, items: now.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) });

  const save = async () => {
    if (!found) return;
    setSaving(true);
    let left = found.items;
    try {
      const db = await getDb();
      for (const item of found.items.filter((i) => i.chosen)) {
        await addVoyage(db, item.draft.input);
        left = left.filter((i) => i !== item);
      }
      onText("");
      onSaved();
    } catch (err) {
      // What was saved before the error is not offered again.
      setFound({ ...found, items: left });
      setError(String(err));
      setSaving(false);
    }
  };

  const place = (id: number | null, name: string) => {
    if (!name) return "?";
    const port = findPort(ports, id, name);
    return port ? `${name} (${countryName(port.country)})` : name;
  };
  const route = (i: Pick<Voyage, "from_port" | "from_port_id" | "to_port" | "to_port_id" | "distance_nm">) => (isStay(i) ? `${i.from_port} (${v.stay.stay})` : `${i.from_port} → ${i.to_port}`);
  const chosen = found?.items.filter((i) => i.chosen).length ?? 0;

  return (
    <Modal
      title={f.title}
      wide
      onClose={onClose}
      footer={
        <>
          {found && (
            <button className="btn footer-start" onClick={() => (setFound(null), setError(null))}>
              {f.back}
            </button>
          )}
          <button className="btn" onClick={onClose}>
            {t.actions.cancel}
          </button>
          {found ? (
            <button className="btn btn-primary" disabled={chosen === 0 || saving} onClick={save}>
              {f.approve(chosen)}
            </button>
          ) : (
            <button className="btn btn-primary" disabled={!text.trim()} onClick={read}>
              {f.read}
            </button>
          )}
        </>
      }
    >
      {error && <div className="notice notice-error">{t.common.error(error)}</div>}
      {!found ? (
        <>
          <p className="muted">{f.intro}</p>
          <Field label={f.text}>
            <textarea className="input" rows={9} placeholder={f.placeholder} value={text} onChange={(e) => onText(e.target.value)} />
          </Field>
        </>
      ) : (
        <>
          <p className="muted">{found.items.length === 0 ? f.none : f.check}</p>
          <ul className="drafts">
            {found.items.map((item) => {
              const { input, missing, doubts, source } = item.draft;
              const problem = draftProblem(item.draft, others(found.items, item));
              const stay = input.distance_nm === 0 && input.from_port === input.to_port;
              const from = place(input.from_port_id, input.from_port);
              const name = stay ? v.inPort(from) : `${from} → ${place(input.to_port_id, input.to_port)}`;
              const end = input.arrival_date || missing.includes("end") ? when(input.arrival_date, input.arrival_time) : stay ? v.stay.stillThere : v.underWay;
              return (
                <li key={item.id}>
                  <input type="checkbox" aria-label={name} checked={item.chosen} disabled={problem !== null && !item.chosen} onChange={(e) => change(item.id, { chosen: e.target.checked })} />
                  <div className="voyage-main">
                    <strong>{name}</strong>
                    <span>
                      {when(input.departure_date || null, input.departure_time)} – {end}
                    </span>
                    <span className="muted">
                      {[vessels.find((x) => x.id === input.vessel_id)?.name, input.distance_nm && v.miles(String(input.distance_nm).replace(".", ","))].filter(Boolean).join(" · ")}
                    </span>
                    {problem && (
                      <span className="expiry-warning">
                        {problem.kind === "missing"
                          ? f.missing(missing.map((m) => f.parts[m]).join(", "))
                          : problem.kind === "backwards"
                            ? stay
                              ? v.stay.toBeforeFrom
                              : v.arrivalBeforeDeparture
                            : problem.kind === "exists"
                              ? f.exists
                              : v.overlap(route(problem.with))}
                      </span>
                    )}
                    {doubts.map((d) => (
                      <span key={d} className="expiry-warning">
                        {f.doubts[d]}
                      </span>
                    ))}
                    <q>{source}</q>
                    {input.notes && <span className="muted draft-note">{f.asNote}</span>}
                  </div>
                  <button className="btn btn-small" onClick={() => setAdjusting(item)}>
                    {f.adjust}
                  </button>
                </li>
              );
            })}
          </ul>
          {found.unused.length > 0 && (
            <section className="drafts-unused">
              <h3>{f.unused}</h3>
              <ul>
                {found.unused.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      {found && adjusting && (
        <VoyageDialog
          voyage={null}
          draft={adjusting.draft}
          voyages={others(found.items, adjusting)}
          vessels={vessels}
          vesselId={adjusting.draft.input.vessel_id}
          onClose={() => setAdjusting(null)}
          onDraft={(input) => {
            change(adjusting.id, { draft: { ...adjusting.draft, input, missing: [], doubts: [] }, chosen: true });
            setAdjusting(null);
          }}
        />
      )}
    </Modal>
  );
}
