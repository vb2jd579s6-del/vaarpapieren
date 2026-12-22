import { useState } from "react";
import { t } from "../i18n";
import { longDate } from "../lib/dateText";
import { formatDate, parseDisplayDate } from "../lib/domain/dates";
import { isInternshipGoal, type InternshipPeriod, type InternshipStatus } from "../lib/domain/internship";
import { noGoalDateText, vesselDaysText } from "../lib/internshipText";

interface InternshipGoalProps {
  goal: number;
  internship: InternshipPeriod | null;
  /** Null when nothing counts for an internship yet. */
  status: InternshipStatus | null;
  today: string;
  onGoal: (goal: number) => void;
  onInternship: (period: InternshipPeriod | null) => void;
  /** Asked for the PDF of the internship. */
  onReport: () => void;
}

/** The internship: its goal in days, its first and last day, and how far along it is. */
export function InternshipGoal({ goal, internship, status, today, onGoal, onInternship, onReport }: InternshipGoalProps) {
  const i = t.seaTime.internship;
  /** As typed; passed on once valid. */
  const [goalText, setGoalText] = useState(String(goal));
  const [from, setFrom] = useState(formatDate(internship?.from ?? null));
  const [to, setTo] = useState(formatDate(internship?.to ?? null));
  /** Dates are judged when the cursor leaves them, not halfway through typing. */
  const [typing, setTyping] = useState(false);

  const goalOk = isInternshipGoal(Number(goalText));
  const changeGoal = (text: string) => {
    setGoalText(text);
    if (isInternshipGoal(Number(text))) onGoal(Number(text));
  };

  const periodError = (() => {
    if (!from.trim() && !to.trim()) return null;
    if (!from.trim() || !to.trim()) return i.periodIncomplete;
    const [a, b] = [parseDisplayDate(from), parseDisplayDate(to)];
    if (!a || !b) return t.add.errors.invalidDate;
    return a > b ? i.periodReversed : null;
  })();
  const changePeriod = (nextFrom: string, nextTo: string) => {
    setFrom(nextFrom);
    setTo(nextTo);
    if (!nextFrom.trim() && !nextTo.trim()) return onInternship(null);
    const [a, b] = [parseDisplayDate(nextFrom), parseDisplayDate(nextTo)];
    if (a && b && a <= b) onInternship({ from: a, to: b });
  };
  const showError = !typing && periodError !== null;
  const dateClass = `input${showError ? " input-error" : ""}`;

  return (
    <div className="fieldset revalidation">
      <div className="goal-row">
        <span className="field-label">{i.days}</span>
        <span className="spacer" />
        <label htmlFor="internship-goal">{i.goalField}</label>
        <input
          id="internship-goal"
          className={`input${goalOk ? "" : " input-error"}`}
          inputMode="numeric"
          value={goalText}
          onChange={(e) => changeGoal(e.target.value)}
          onBlur={() => setGoalText(String(goal))}
        />
      </div>
      {!goalOk && <span className="field-error">{i.goalInvalid}</span>}

      <div
        className="goal-row internship-period"
        onFocus={() => setTyping(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setTyping(false);
        }}
      >
        <label htmlFor="internship-from">{i.periodFrom}</label>
        <input id="internship-from" className={dateClass} placeholder={t.add.datePlaceholder} value={from} onChange={(e) => changePeriod(e.target.value, to)} />
        <label htmlFor="internship-to">{i.periodTo}</label>
        <input id="internship-to" className={dateClass} placeholder={t.add.datePlaceholder} value={to} onChange={(e) => changePeriod(from, e.target.value)} />
      </div>
      {showError ? <span className="field-error">{periodError}</span> : <span className="field-hint">{internship ? i.periodActive : i.periodHint}</span>}

      {status && (
        <>
          <div className="progress" role="progressbar" aria-label={i.days} aria-valuemin={0} aria-valuemax={goal} aria-valuenow={Math.min(goal, status.days)}>
            <span style={{ width: `${Math.min(1, status.days / goal) * 100}%` }} className={status.missing === 0 ? "done" : undefined} />
          </div>
          <span className={status.missing === 0 ? "expiry-valid" : "muted"}>
            {t.seaTime.days(status.days)}.{" "}
            {status.goalDate ? `${status.missing === 0 ? t.start.reachedOn : t.start.earliest}: ${longDate(status.goalDate)}` : noGoalDateText(status, today)}
          </span>
          {status.vessels.length > 0 && <span className="muted">{vesselDaysText(status.vessels)}</span>}
          {status.days > 0 && (
            <div>
              <button className="btn btn-small" onClick={onReport}>
                {t.internshipReport.button}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
