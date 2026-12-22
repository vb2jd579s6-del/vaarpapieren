import { useMemo, useState } from "react";
import { t } from "../i18n";
import { longDate, monthName, monthTitle, weekdayNames } from "../lib/dateText";
import { aboardOn, monthGrid } from "../lib/domain/calendarGrid";
import type { SeaService } from "../lib/domain/seaTime";
import { SegmentedControl } from "./SegmentedControl";

interface SeaCalendarProps {
  services: SeaService[];
  today: string;
  /** Until when a period without a sign-off date is expected to last. */
  expectedEnd: (s: SeaService) => string | null;
  goalDate: string | null;
  plannedDate: string | null;
  /** Names of the documents that expire, by date. */
  expiries: Map<string, string[]>;
}

interface Day {
  date: string;
  kind: "done" | "expected" | "";
  vessel: string | null;
  /** Labels for the special days, most important first. */
  marks: { kind: "goal" | "planned" | "expires"; label: string }[];
}

const monthStart = (year: number, month: number) => `${year}-${String(month).padStart(2, "0")}-01`;

/** Days aboard, the internship goal, the planned sign-off and expiring documents, per month or year. */
export function SeaCalendar({ services, today, expectedEnd, goalDate, plannedDate, expiries }: SeaCalendarProps) {
  const [view, setView] = useState<"month" | "year">("month");
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const [month, setMonth] = useState(Number(today.slice(5, 7)));
  const c = t.start.calendar;

  const describe = useMemo(
    () =>
      (date: string): Day => {
        const aboard = aboardOn(services, date, today, expectedEnd);
        const marks: Day["marks"] = [];
        if (date === plannedDate) marks.push({ kind: "planned", label: c.planned });
        if (date === goalDate) marks.push({ kind: "goal", label: c.goal });
        const names = expiries.get(date);
        if (names) marks.push({ kind: "expires", label: names.join(", ") });
        return { date, kind: aboard ? (aboard.done ? "done" : "expected") : "", vessel: aboard?.service.vessel_name ?? null, marks };
      },
    [services, today, expectedEnd, goalDate, plannedDate, expiries, c],
  );

  const step = (by: number) => {
    if (view === "year") return setYear(year + by);
    const next = year * 12 + (month - 1) + by;
    setYear(Math.floor(next / 12));
    setMonth((next % 12) + 1);
  };
  const title = (d: Day) =>
    [longDate(d.date), d.vessel, ...d.marks.map((m) => (m.kind === "expires" ? `${c.expires}: ${m.label}` : m.label))].filter(Boolean).join(", ");

  return (
    <section className="sea-calendar">
      <header>
        <h2 aria-live="polite">{view === "month" ? monthTitle(monthStart(year, month)) : year}</h2>
        <button className="icon-btn" aria-label={c.previous} onClick={() => step(-1)}>
          ‹
        </button>
        <button className="icon-btn" aria-label={c.next} onClick={() => step(1)}>
          ›
        </button>
        <button className="btn btn-small" onClick={() => (setYear(Number(today.slice(0, 4))), setMonth(Number(today.slice(5, 7))))}>
          {c.today}
        </button>
        <span className="spacer" />
        <SegmentedControl
          label={t.overview.viewLabel}
          value={view}
          onChange={setView}
          segments={[
            { id: "month", label: c.month },
            { id: "year", label: c.year },
          ]}
        />
      </header>

      {view === "month" ? (
        <div className="cal-month">
          {weekdayNames().map((name) => (
            <span key={name} className="cal-weekday">
              {name}
            </span>
          ))}
          {monthGrid(year, month).map((date, i, days) => {
            if (!date) return <span key={`empty-${i}`} />;
            const day = describe(date);
            // The vessel's name once per run of days: on its first day, and again every Monday.
            const before = days[i - 1];
            const named = day.vessel && (i % 7 === 0 || !before || describe(before).vessel !== day.vessel);
            return (
              <div key={date} className={`cal-day ${day.kind} ${day.marks[0]?.kind ?? ""}${date === today ? " today" : ""}`} title={title(day)}>
                <span className="cal-number">{Number(date.slice(8))}</span>
                {day.marks.map((m) => (
                  <span key={m.kind} className={`cal-mark ${m.kind}`}>
                    {m.label}
                  </span>
                ))}
                {named && day.marks.length === 0 && <span className="cal-vessel">{day.vessel}</span>}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="cal-year">
          {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
            <button key={m} className="cal-mini" aria-label={monthTitle(monthStart(year, m))} onClick={() => (setMonth(m), setView("month"))}>
              <strong>{monthName(monthStart(year, m))}</strong>
              <span className="cal-dots">
                {monthGrid(year, m).map((date, i) => {
                  if (!date) return <i key={`empty-${i}`} className="none" />;
                  const day = describe(date);
                  return <i key={date} className={`${day.kind} ${day.marks[0]?.kind ?? ""}${date === today ? " today" : ""}`} title={title(day)} />;
                })}
              </span>
            </button>
          ))}
        </div>
      )}

      <p className="cal-legend">
        {(["done", "expected", "goal", "planned", "expires"] as const).map((kind) => (
          <span key={kind}>
            <i className={kind} aria-hidden="true" />
            {kind === "done" ? c.aboard : c[kind]}
          </span>
        ))}
      </p>
    </section>
  );
}
