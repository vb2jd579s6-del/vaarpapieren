import { PDFDocument, StandardFonts, type PDFPage } from "pdf-lib";
import { language } from "../i18n";
import type { Messages } from "../i18n/nl";
import { formatDate, todayIso } from "./domain/dates";
import type { InternshipReport } from "./domain/internshipReport";
import { isStay, type Voyage } from "./domain/voyages";
import { A4, fit, INK, LINE, MARGIN, MUTED, safe, TEAL, wrap } from "./pdfPage";

export interface InternshipPdfOptions {
  /** Printed under the title and with the signature; optional. */
  holderName: string;
  /** Boxes to sign in. */
  signatures: boolean;
  /** Cargo and notes with the voyages. */
  remarks: boolean;
  /** PNG of the shield for the header; optional. */
  logoPng?: Uint8Array;
  today?: string;
}

interface Column {
  title: string;
  width: number;
  right?: boolean;
}

const WIDTH = A4[0] - 2 * MARGIN;
/** Nothing but the footer below this. */
const BOTTOM = MARGIN + 6;
const SIZE = 9;
const LEADING = 11.5;
const BOX = 118;

/** The internship on paper: days, vessels, voyages and totals, and if wanted room to sign. */
export async function buildInternshipPdf(report: InternshipReport, t: Messages, opts: InternshipPdfOptions): Promise<Uint8Array> {
  const r = t.internshipReport;
  const pdf = await PDFDocument.create();
  pdf.setTitle(safe(r.title));
  pdf.setCreator("Vaarpapieren");
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const number = (n: number) => new Intl.NumberFormat(language, { maximumFractionDigits: 1 }).format(n);
  const name = opts.holderName.trim();

  let page: PDFPage = pdf.addPage(A4);
  let y = A4[1] - MARGIN;
  /** Goes to a new page when `height` does not fit any more. */
  const room = (height: number, onNewPage?: () => void) => {
    if (y - height >= BOTTOM) return;
    page = pdf.addPage(A4);
    y = A4[1] - MARGIN;
    onNewPage?.();
  };

  const heading = (title: string, below: number) => {
    room(34 + below);
    y -= 34;
    page.drawText(safe(title), { x: MARGIN, y, size: 13, font: bold, color: TEAL });
    y -= 18;
  };

  /** Figures next to each other, each with its label above it. */
  const figures = (items: [label: string, value: string, width: number][]) => {
    let x = MARGIN;
    for (const [label, value, width] of items) {
      page.drawText(fit(label, regular, 8.5, width - 8), { x, y, size: 8.5, font: regular, color: MUTED });
      page.drawText(fit(value, bold, 12, width - 8), { x, y: y - 16, size: 12, font: bold, color: INK });
      x += width;
    }
    y -= 16;
  };

  const small = (text: string) => {
    for (const line of wrap(text, regular, 8.5, WIDTH)) {
      room(LEADING);
      y -= LEADING;
      page.drawText(line, { x: MARGIN, y, size: 8.5, font: regular, color: MUTED });
    }
  };

  /** A table whose cells take as many lines as they need; `below` is extra text under a row. */
  const table = (columns: Column[], rows: { cells: string[]; below?: string[] }[]) => {
    const at = (c: Column, x: number, text: string, font: typeof bold, size: number) => (c.right ? x + c.width - font.widthOfTextAtSize(text, size) : x);
    const head = () => {
      let x = MARGIN;
      for (const c of columns) {
        const title = fit(c.title.toUpperCase(), bold, 7.5, c.width - (c.right ? 0 : 6));
        page.drawText(title, { x: at(c, x, title, bold, 7.5), y: y - 8, size: 7.5, font: bold, color: MUTED });
        x += c.width;
      }
      y -= 15;
      page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + WIDTH, y }, thickness: 1, color: TEAL });
    };
    head();
    for (const { cells, below = [] } of rows) {
      const lines = cells.map((text, i) => wrap(text, i === 0 ? bold : regular, SIZE, columns[i].width - (columns[i].right ? 0 : 6)));
      const extra = below.flatMap((text) => wrap(text, regular, 8.5, WIDTH - 12));
      const height = Math.max(...lines.map((l) => l.length)) * LEADING;
      // A row stays together with its text, unless that would take half a page.
      room(height + 9 + Math.min(extra.length, 25) * LEADING, head);
      let x = MARGIN;
      columns.forEach((c, i) => {
        const font = i === 0 ? bold : regular;
        lines[i].forEach((line, n) => page.drawText(line, { x: at(c, x, line, font, SIZE), y: y - 13 - n * LEADING, size: SIZE, font, color: INK }));
        x += c.width;
      });
      y -= height + 2;
      for (const line of extra) {
        room(LEADING + 7, head);
        y -= LEADING;
        page.drawText(line, { x: MARGIN + 12, y, size: 8.5, font: regular, color: MUTED });
      }
      y -= 7;
      page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + WIDTH, y }, thickness: 0.5, color: LINE });
    }
  };

  let left = MARGIN;
  if (opts.logoPng) {
    page.drawImage(await pdf.embedPng(opts.logoPng), { x: MARGIN, y: y - 46, width: (46 * 80) / 94, height: 46 });
    left += 52;
  }
  page.drawText(safe(r.title), { x: left, y: y - 20, size: 20, font: bold, color: TEAL });
  page.drawText(fit([name, t.pdf.generatedOn(formatDate(opts.today ?? todayIso()))].filter(Boolean).join("  ·  "), regular, 10, WIDTH - left + MARGIN), { x: left, y: y - 38, size: 10, font: regular, color: MUTED });
  y -= 76;

  figures([
    [r.period, r.range(formatDate(report.from), report.to ? formatDate(report.to) : t.seaTime.today), 230],
    [t.seaTime.internship.days, r.daysOf(report.days, report.goal), 145],
    [r.missing, t.seaTime.days(report.missing), WIDTH - 375],
  ]);

  heading(t.seaTime.title, 60);
  table(
    [
      { title: t.seaTime.vessel, width: 102 },
      { title: t.seaTime.vesselType, width: 82 },
      { title: "IMO", width: 50 },
      { title: t.requirements.role, width: 78 },
      { title: t.seaTime.signOn, width: 76 },
      { title: t.seaTime.signOff, width: 76 },
      { title: r.days, width: WIDTH - 464, right: true },
    ],
    report.services.map(({ service: s, days }) => ({
      cells: [s.vessel_name, s.vessel_type ? t.seaTime.types[s.vessel_type] : "—", s.imo_number ?? "—", s.rank ?? "—", formatDate(s.sign_on), s.sign_off ? formatDate(s.sign_off) : t.seaTime.today, String(days)],
    })),
  );

  heading(t.tabs.voyages, 60);
  const remarks = (v: Voyage) => (opts.remarks ? [v.cargo && `${t.voyages.cargo}: ${v.cargo}`, v.notes && `${t.add.notes}: ${v.notes}`].filter((x): x is string => Boolean(x)) : []);
  if (report.voyages.length === 0) small(r.noVoyages);
  else
    table(
      [
        { title: t.voyages.departure, width: 62 },
        { title: t.voyages.arrival, width: 70 },
        { title: t.voyages.from, width: 108 },
        { title: t.voyages.to, width: 108 },
        { title: t.seaTime.vessel, width: 96 },
        { title: r.miles, width: WIDTH - 444, right: true },
      ],
      report.voyages.map((v) => {
        const stay = isStay(v);
        return {
          cells: [
            formatDate(v.departure_date),
            v.arrival_date ? formatDate(v.arrival_date) : stay ? t.seaTime.today : t.voyages.underWay,
            v.from_port,
            stay ? t.voyages.stay.stay : v.to_port,
            v.vessel_name,
            stay || v.distance_nm === null ? "—" : number(v.distance_nm),
          ],
          below: remarks(v),
        };
      }),
    );

  heading(r.totals, 30);
  const stats = t.voyages.stats;
  const fifth = WIDTH / 5;
  figures([
    [stats.miles, number(report.miles), fifth],
    [stats.ports, String(report.ports), fifth],
    [stats.countries, String(report.countries), fifth],
    [stats.atSea, t.seaTime.days(report.daysAtSea), fifth],
    [stats.inPort, t.seaTime.days(report.daysInPort), fifth],
  ]);
  y -= 6;
  if (report.withoutMiles > 0) small(stats.withoutMiles(report.withoutMiles));
  if (report.withoutCountry > 0) small(stats.withoutCountry(report.withoutCountry));
  if (report.partly > 0) small(r.partly(report.partly));

  if (opts.signatures) {
    heading(r.signatures, BOX);
    const width = (WIDTH - 16) / 2;
    [
      { title: r.supervisor, signer: "" },
      { title: r.trainee, signer: name },
    ].forEach(({ title, signer }, i) => {
      const x = MARGIN + i * (width + 16);
      page.drawRectangle({ x, y: y - BOX + 6, width, height: BOX, borderColor: LINE, borderWidth: 1 });
      page.drawText(fit(title, bold, 9.5, width - 20), { x: x + 10, y: y - 11, size: 9.5, font: bold, color: INK });
      [r.name, r.date, r.signature].forEach((label, n) => {
        const line = y - 32 - n * 20;
        page.drawText(fit(label, regular, 8.5, 66), { x: x + 10, y: line, size: 8.5, font: regular, color: MUTED });
        if (n === 0 && signer) page.drawText(fit(signer, regular, SIZE, width - 90), { x: x + 80, y: line, size: SIZE, font: regular, color: INK });
        if (n < 2) page.drawLine({ start: { x: x + 80, y: line - 4 }, end: { x: x + width - 10, y: line - 4 }, thickness: 0.5, color: LINE });
      });
    });
  }

  const pages = pdf.getPages();
  pages.forEach((p, i) => {
    const text = [name, r.title, t.pdf.footer, t.pdf.page(i + 1, pages.length)].filter(Boolean).join("  ·  ");
    p.drawText(fit(text, regular, 8, WIDTH), { x: MARGIN, y: 28, size: 8, font: regular, color: MUTED });
  });
  return pdf.save();
}
