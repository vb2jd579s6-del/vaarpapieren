import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import shieldPng from "../assets/shield-pdf.png";
import { t } from "../i18n";
import { getDb } from "./db/connection";
import { setSetting, SETTING_KEYS } from "./db/settings";
import { todayIso } from "./domain/dates";

/** Asks where a PDF with this title should go; null when the user cancels. */
export const askPdfPath = (title: string) => save({ defaultPath: `${title} ${todayIso()}.pdf`, filters: [{ name: t.pdf.filter, extensions: ["pdf"] }] });

/** Makes the PDF, with the shield of the app, saves it and remembers the name on it for next time. */
export async function savePdf(dest: string, holderName: string, build: (logoPng: Uint8Array) => Promise<Uint8Array>): Promise<void> {
  const bytes = await build(new Uint8Array(await (await fetch(shieldPng)).arrayBuffer()));
  await invoke("save_file", { dest, bytes: Array.from(bytes) });
  await setSetting(await getDb(), SETTING_KEYS.holderName, holderName.trim());
}
