import { language } from "../i18n";
import { portFrom, type Port, type PortRow } from "./domain/ports";

let ports: Promise<Port[]> | null = null;

/** The built-in port list, read only once it is needed. */
export function loadPorts(): Promise<Port[]> {
  ports ??= import("../assets/ports.json").then((m) => (m.default as PortRow[]).map(portFrom));
  return ports;
}

let regions: { language: string; names: Intl.DisplayNames } | null = null;

/** "Nederland" for "NL", in the language of the app. */
export function countryName(code: string): string {
  if (regions?.language !== language) regions = { language, names: new Intl.DisplayNames([language, "en"], { type: "region" }) };
  return regions.names.of(code) ?? code;
}
