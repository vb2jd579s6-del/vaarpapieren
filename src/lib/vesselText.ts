import { language } from "../i18n";
import type { Vessel } from "./domain/vessels";

/** "89,95", as typed in the language of the app; empty when unknown. */
export const metresText = (metres: number | null): string => (metres === null ? "" : new Intl.NumberFormat(language, { maximumFractionDigits: 2, useGrouping: false }).format(metres));

/** "89,95 × 14,4 m"; a dash for what is unknown, null when both are. */
export function sizeText({ length_m, breadth_m }: Pick<Vessel, "length_m" | "breadth_m">): string | null {
  if (length_m === null && breadth_m === null) return null;
  return `${metresText(length_m) || "–"} × ${metresText(breadth_m) || "–"} m`;
}
