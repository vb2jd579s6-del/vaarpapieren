import { relaunch } from "@tauri-apps/plugin-process";
import shield from "../assets/shield.svg";
import { t } from "../i18n";

/** Shown instead of the app when the database cannot be opened or brought up to date. */
export function StartError({ error }: { error: unknown }) {
  return (
    <div className="activation">
      <div className="activation-card" role="alert">
        <img src={shield} alt="" />
        <h1>{t.startError.title}</h1>
        <p>{t.startError.text}</p>
        <p className="muted start-error">{String(error)}</p>
        <button className="btn btn-primary" onClick={() => void relaunch()}>
          {t.startError.restart}
        </button>
      </div>
    </div>
  );
}
