import { useEffect, useState } from "react";
import { t } from "../i18n";
import { getDb } from "../lib/db/connection";
import { getSetting, SETTING_KEYS } from "../lib/db/settings";
import { listVoyages } from "../lib/db/voyages";
import { todayIso } from "../lib/domain/dates";
import type { InternshipPeriod } from "../lib/domain/internship";
import { internshipReport } from "../lib/domain/internshipReport";
import type { SeaService } from "../lib/domain/seaTime";
import { buildInternshipPdf } from "../lib/internshipPdf";
import { loadPorts } from "../lib/ports";
import { askPdfPath, savePdf } from "../lib/savePdf";
import { Field } from "./FormFields";
import { Modal } from "./Modal";

interface InternshipReportDialogProps {
  services: SeaService[];
  goal: number;
  internship: InternshipPeriod | null;
  onClose: () => void;
  onSaved: (path: string) => void;
}

/** Asks for the name on top and what to add, then saves the report of the internship as a PDF. */
export function InternshipReportDialog({ services, goal, internship, onClose, onSaved }: InternshipReportDialogProps) {
  const [holderName, setHolderName] = useState("");
  const [signatures, setSignatures] = useState(false);
  const [remarks, setRemarks] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const r = t.internshipReport;

  useEffect(() => {
    getDb()
      .then((db) => getSetting(db, SETTING_KEYS.holderName))
      .then((name) => name && setHolderName(name))
      .catch(() => {});
  }, []);

  const saveReport = async () => {
    setError(null);
    const dest = await askPdfPath(r.title).catch((err) => (setError(String(err)), null));
    if (!dest) return;
    setBusy(true);
    try {
      const [voyages, ports] = await Promise.all([getDb().then(listVoyages), loadPorts()]);
      const report = internshipReport(services, voyages, ports, goal, internship, todayIso());
      if (!report) return onClose();
      await savePdf(dest, holderName, (logoPng) => buildInternshipPdf(report, t, { holderName, signatures, remarks, logoPng }));
      onSaved(dest);
    } catch (err) {
      setError(t.common.error(String(err)));
      setBusy(false);
    }
  };

  return (
    <Modal
      title={r.dialogTitle}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose} disabled={busy}>
            {t.actions.cancel}
          </button>
          <button className="btn btn-primary" onClick={saveReport} disabled={busy}>
            {busy ? t.pdf.saving : t.pdf.save}
          </button>
        </>
      }
    >
      {error && <div className="notice notice-error">{error}</div>}
      <p className="muted">{r.contents}</p>
      <Field label={r.holderName} optional>
        <input className="input" placeholder={t.pdf.holderPlaceholder} value={holderName} onChange={(e) => setHolderName(e.target.value)} />
      </Field>
      <div className="option">
        <label className="checkbox">
          <input type="checkbox" checked={signatures} onChange={(e) => setSignatures(e.target.checked)} />
          {r.withSignatures}
        </label>
        <span className="field-hint">{r.withSignaturesHint}</span>
      </div>
      <div className="option">
        <label className="checkbox">
          <input type="checkbox" checked={remarks} onChange={(e) => setRemarks(e.target.checked)} />
          {r.withRemarks}
        </label>
        <span className="field-hint">{r.withRemarksHint}</span>
      </div>
    </Modal>
  );
}
