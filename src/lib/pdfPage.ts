import { rgb, type PDFFont } from "pdf-lib";

/** What the PDFs of this app have in common. */
export const A4: [number, number] = [595.28, 841.89];
export const MARGIN = 48;
export const TEAL = rgb(0.04, 0.29, 0.31);
export const INK = rgb(0.07, 0.16, 0.17);
export const MUTED = rgb(0.36, 0.44, 0.45);
export const LINE = rgb(0.83, 0.87, 0.87);

const FOREIGN = /[^\x20-\x7E\u00A0-ÿ–—‘’“”…€]/gu;
const WITHOUT_ACCENT: Record<string, string> = { ł: "l", Ł: "L", đ: "d", Đ: "D", ı: "i", œ: "oe", Œ: "OE", "→": "-", "−": "-" };

/** The standard PDF fonts only cover Latin-1 (WinAnsi): "Gdańsk" becomes "Gdansk", and what has no such letter a question mark. */
export const safe = (text: string) =>
  text.normalize("NFC").replace(/\s/g, " ").replace(FOREIGN, (c) => WITHOUT_ACCENT[c] ?? (c.normalize("NFD").replace(/\p{M}/gu, "").replace(FOREIGN, "?")));

export function fit(text: string, font: PDFFont, size: number, width: number): string {
  let s = safe(text);
  if (font.widthOfTextAtSize(s, size) <= width) return s;
  while (s.length > 1 && font.widthOfTextAtSize(`${s}…`, size) > width) s = s.slice(0, -1);
  return `${s}…`;
}

/** The text in lines of at most `width`; a word that is too long by itself is broken off. */
export function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const fits = (s: string) => font.widthOfTextAtSize(s, size) <= width;
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = "";
    for (let word of safe(paragraph).split(" ").filter(Boolean)) {
      if (line && fits(`${line} ${word}`)) {
        line += ` ${word}`;
        continue;
      }
      if (line) lines.push(line);
      while (!fits(word) && word.length > 1) {
        let n = word.length - 1;
        while (n > 1 && !fits(word.slice(0, n))) n--;
        lines.push(word.slice(0, n));
        word = word.slice(n);
      }
      line = word;
    }
    if (line) lines.push(line);
  }
  return lines;
}
