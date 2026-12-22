import { language } from "../i18n";

const format = (iso: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(language, { ...options, timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

/** "vr 19 maart 2027", in the language of the app. */
export const longDate = (iso: string) => format(iso, { weekday: "short", day: "numeric", month: "long", year: "numeric" });

/** "maart 2027" */
export const monthTitle = (iso: string) => format(iso, { month: "long", year: "numeric" });

export const monthName = (iso: string) => format(iso, { month: "long" });

/** Monday to Sunday, short. */
export const weekdayNames = () => Array.from({ length: 7 }, (_, i) => format(`2024-01-0${i + 1}`, { weekday: "short" }));
