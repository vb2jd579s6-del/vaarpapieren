import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_LANGUAGE, LANGUAGES, setLanguage, type Language } from "../i18n";
import { searchPorts } from "./domain/ports";
import { countryName, loadPorts } from "./ports";

const names = async (text: string) => searchPorts(await loadPorts(), text, countryName).map((p) => p.name);

describe("port list", () => {
  afterEach(() => setLanguage(DEFAULT_LANGUAGE));

  it("is complete: unique numbers, real positions and valid codes", async () => {
    const ports = await loadPorts();
    expect(ports.length).toBeGreaterThan(3800);
    expect(new Set(ports.map((p) => p.id)).size).toBe(ports.length);
    for (const p of ports) {
      expect(p.name).not.toBe("");
      expect(p.country).toMatch(/^[A-Z]{2}$/);
      expect(p.locode === "" || p.locode.startsWith(p.country)).toBe(true);
      expect(Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180).toBe(true);
    }
    // Two ports share a number with another one in the source and must not be lost.
    expect(ports.filter((p) => ["Lekki", "Khalifa", "Escravos Oil Terminal"].includes(p.name))).toHaveLength(3);
  });

  it("places Rotterdam where it is", async () => {
    const [port] = searchPorts(await loadPorts(), "rotterdam", countryName);
    expect(port).toMatchObject({ country: "NL", locode: "NLRTM", size: 4 });
    expect(port.lat).toBeCloseTo(51.9, 1);
    expect(port.lon).toBeCloseTo(4.48, 1);
  });

  it("finds ports by other name, code, part of a name and country", async () => {
    expect((await names("Flushing"))[0]).toBe("Vlissingen");
    expect((await names("NL RTM"))[0]).toBe("Rotterdam");
    expect((await names("helder"))[0]).toBe("Den Helder");
    expect((await names("  ANTWERP "))[0]).toBe("Antwerpen");
    expect(await names("nederland")).toContain("Rotterdam");
    expect(await names("rotterdam nederland")).toEqual(["Rotterdam"]);
  });

  it("puts an exact name before longer ones and large ports first", async () => {
    expect((await names("hamburg")).slice(0, 2)).toEqual(["Hamburg", "Hamburg Harbor"]);
    const sizes = searchPorts(await loadPorts(), "nederland", countryName).map((p) => p.size);
    expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
  });

  it("gives nothing for an empty or unknown text, and a limited list otherwise", async () => {
    expect(await names("  ")).toEqual([]);
    expect(await names("qqqq")).toEqual([]);
    expect(await names("a")).toHaveLength(20);
  });

  it("names every country in every language", async () => {
    const codes = [...new Set((await loadPorts()).map((p) => p.country))];
    for (const lang of Object.keys(LANGUAGES) as Language[]) {
      setLanguage(lang);
      expect(codes.filter((c) => countryName(c) === c)).toEqual([]);
    }
    setLanguage("nl");
    expect(countryName("NL")).toBe("Nederland");
  });
});
