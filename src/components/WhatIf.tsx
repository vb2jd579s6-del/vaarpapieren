import { useState } from "react";
import { t } from "../i18n";
import { longDate } from "../lib/dateText";
import { addDays, daysBetween } from "../lib/domain/dates";
import { expiredOn, internshipDaysOn, type InternshipStatus } from "../lib/domain/internship";
import type { OverviewItem } from "../lib/domain/overview";
import type { SeaService } from "../lib/domain/seaTime";

/** How far past the goal or the planned date the slider goes. */
const EXTRA_DAYS = 90;

interface WhatIfProps {
  status: InternshipStatus;
  period: SeaService;
  services: SeaService[];
  documents: OverviewItem[];
  today: string;
  onPlan: (date: string | null) => void;
}

/** Slide to a sign-off date and see the internship days and expired documents by then. */
export function WhatIf({ status, period, services, documents, today, onPlan }: WhatIfProps) {
  const first = period.sign_on > today ? period.sign_on : today;
  const planned = period.planned_sign_off;
  const end = status.internship?.to ?? first;
  const latest = [first, status.goalDate ?? first, planned ?? first, end].sort()[3];
  const max = daysBetween(first, latest) + EXTRA_DAYS;
  const [chosen, setChosen] = useState(planned ?? status.goalDate ?? end);
  const date = chosen < first ? first : chosen;

  const days = internshipDaysOn(services, date, status.internship);
  const extra = days - status.goal;
  const expired = expiredOn(documents, date).map((i) => i.documentClass.name);

  return (
    <div className="what-if">
      <label htmlFor="what-if-date">{t.start.whatIf}</label>
      <output htmlFor="what-if-date">{longDate(date)}</output>
      <input
        id="what-if-date"
        type="range"
        min={0}
        max={max}
        value={daysBetween(first, date)}
        aria-valuetext={longDate(date)}
        onChange={(e) => setChosen(addDays(first, Number(e.target.value)))}
      />
      <p>
        <strong>{t.start.daysThen(days)}</strong> {extra === 0 ? t.start.exact : extra > 0 ? t.start.more(extra) : t.start.short(-extra)}
      </p>
      <p className={expired.length > 0 ? "expiry-warning" : "muted"}>{expired.length > 0 ? t.start.expiredThen(expired) : t.start.allValid}</p>
      <div className="what-if-actions">
        {date === planned ? (
          <>
            <span className="muted">{t.start.isPlanned}</span>
            <button className="btn btn-small" onClick={() => onPlan(null)}>
              {t.start.clearPlanned}
            </button>
          </>
        ) : (
          <button className="btn btn-small" onClick={() => onPlan(date)}>
            {t.start.setPlanned}
          </button>
        )}
      </div>
    </div>
  );
}
