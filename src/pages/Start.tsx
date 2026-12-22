import { useCallback, useEffect, useMemo, useState } from "react";
import { SeaCalendar } from "../components/SeaCalendar";
import { WhatIf } from "../components/WhatIf";
import { t } from "../i18n";
import { longDate } from "../lib/dateText";
import { listClasses } from "../lib/db/classes";
import { getDb } from "../lib/db/connection";
import { listSeaService, setPlannedSignOff } from "../lib/db/seaService";
import { getInternshipGoal, getInternshipPeriod } from "../lib/db/settings";
import { listVersions } from "../lib/db/versions";
import { listVoyages } from "../lib/db/voyages";
import { formatDate, todayIso } from "../lib/domain/dates";
import { internshipStatus, type InternshipPeriod, type InternshipStatus } from "../lib/domain/internship";
import { buildOverview, type OverviewItem } from "../lib/domain/overview";
import { summarizeSeaTime, type SeaService } from "../lib/domain/seaTime";
import { placeOn, portStays, type Voyage } from "../lib/domain/voyages";
import { expiryText } from "../lib/expiryText";
import { noGoalDateText, vesselDaysText } from "../lib/internshipText";

const EXPIRING_SHOWN = 5;

interface StartProps {
  onCareer: () => void;
  onDocuments: () => void;
  onDocument: (versionId: number) => void;
}

/** Tick marks every ten days (fewer for a long goal), like the scale of an instrument. */
function Scale({ days, goal }: { days: number; goal: number }) {
  const step = goal <= 400 ? 10 : 50;
  const x = (d: number) => 2 + (Math.min(d, goal) / goal) * 596;
  const ticks = Array.from({ length: Math.floor(goal / step) + 1 }, (_, i) => i * step);
  return (
    <svg className="scale" viewBox="0 0 600 34" aria-hidden="true">
      <rect className="scale-track" x="2" y="26" width="596" height="6" />
      <rect className="scale-done" x="2" y="26" width={x(days) - 2} height="6" />
      {ticks.map((d) => (
        <path key={d} className="scale-tick" d={`M${x(d)} ${(d / step) % 5 === 0 ? 4 : 14}V24`} />
      ))}
      <path className="scale-now" d={`M${x(days)} 0V34`} />
    </svg>
  );
}

function Countdown({ status, today, onCareer }: { status: InternshipStatus; today: string; onCareer: () => void }) {
  const { days, goal, goalDate, missing, period, internship, vessels } = status;
  return (
    <>
      <p className="readout">
        <strong>{days}</strong>
        <span>{t.start.ofGoal(goal)}</span>
      </p>
      <Scale days={days} goal={goal} />
      {goalDate ? (
        <dl className="readings">
          <div>
            <dt>{missing === 0 ? t.start.reachedOn : t.start.earliest}</dt>
            <dd>{longDate(goalDate)}</dd>
          </div>
          <div>
            <dt>{missing === 0 ? t.start.reached : t.start.toGo}</dt>
            <dd>{missing === 0 ? "✓" : t.seaTime.days(missing)}</dd>
          </div>
        </dl>
      ) : (
        <p>{noGoalDateText(status, today)}</p>
      )}
      {internship ? (
        <p className="muted">{t.start.internshipPeriod(longDate(internship.from), longDate(internship.to))}</p>
      ) : (
        <button className="btn btn-small" onClick={onCareer}>
          {t.start.setInternship}
        </button>
      )}
      {vessels.length > 1 && <p className="muted">{vesselDaysText(vessels)}</p>}
      {period && <p className="muted">{period.sign_on > today ? t.start.startsOn(period.vessel_name, longDate(period.sign_on)) : t.seaTime.aboardNow(period.vessel_name)}</p>}
    </>
  );
}

/** The page the app opens on: internship days, the calendar and the documents that expire first. */
export function Start({ onCareer, onDocuments, onDocument }: StartProps) {
  const [data, setData] = useState<{ services: SeaService[]; documents: OverviewItem[]; goal: number; internship: InternshipPeriod | null; voyages: Voyage[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const today = todayIso();

  const reload = useCallback(async () => {
    try {
      const db = await getDb();
      const [services, classes, versions, goal, internship, voyages] = await Promise.all([
        listSeaService(db),
        listClasses(db),
        listVersions(db),
        getInternshipGoal(db),
        getInternshipPeriod(db),
        listVoyages(db),
      ]);
      setData({ services, documents: buildOverview(classes, versions, todayIso()), goal, internship, voyages });
    } catch (err) {
      setError(String(err));
    }
  }, []);
  useEffect(() => void reload(), [reload]);

  const status = useMemo(() => (data ? internshipStatus(data.services, data.goal, today, data.internship) : null), [data, today]);
  const expectedEnd = useCallback(
    (s: SeaService) => s.planned_sign_off ?? (s.id === status?.period?.id ? status.goalDate ?? status.internship?.to ?? null : null),
    [status],
  );
  const stays = useMemo(() => (data ? portStays(data.voyages, data.services) : []), [data]);
  const expiries = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const { current, documentClass } of data?.documents ?? []) {
      if (current.expiry_date) map.set(current.expiry_date, [...(map.get(current.expiry_date) ?? []), documentClass.name]);
    }
    return map;
  }, [data]);

  if (error) return <div className="notice notice-error">{t.common.error(error)}</div>;
  if (!data) return null;

  const plan = async (period: SeaService, date: string | null) => {
    try {
      await setPlannedSignOff(await getDb(), period.id, date);
      await reload();
    } catch (err) {
      setError(String(err));
    }
  };
  const planned = data.services.find((s) => s.sign_off === null && s.planned_sign_off)?.planned_sign_off ?? null;
  const { voyage, stay } = placeOn(data.voyages, stays, today, today);
  const here = stay ? t.voyages.inPort(stay.port.name) : voyage ? `${t.start.calendar.atSea}: ${voyage.from_port} → ${voyage.to_port}` : null;
  const expiring = data.documents.filter((i) => i.daysLeft !== null).slice(0, EXPIRING_SHOWN);

  return (
    <div className="start">
      <section className="start-readout">
        {status ? (
          <Countdown status={status} today={today} onCareer={onCareer} />
        ) : (
          <>
            <p className="readout">
              <strong>{summarizeSeaTime(data.services, today).totalDays}</strong>
              <span>{t.start.seaDays}</span>
            </p>
            <p>{data.services.length === 0 ? t.start.noPeriod : t.start.notCounted}</p>
            <button className="btn btn-primary" onClick={onCareer}>
              {t.start.toCareer}
            </button>
          </>
        )}
        {here && <p className="muted start-place">{here}</p>}
        {status?.period && (
          <WhatIf
            key={status.period.id}
            status={status}
            period={status.period}
            services={data.services}
            documents={data.documents}
            today={today}
            onPlan={(date) => void plan(status.period!, date)}
          />
        )}
      </section>

      <SeaCalendar
        services={data.services}
        voyages={data.voyages}
        stays={stays}
        today={today}
        expectedEnd={expectedEnd}
        goalDate={status?.goalDate ?? null}
        plannedDate={planned}
        expiries={expiries}
      />

      <section className="start-documents">
        <header>
          <h2>{t.start.expiresFirst}</h2>
          <button className="btn btn-small" onClick={onDocuments}>
            {t.start.allDocuments}
          </button>
        </header>
        {expiring.length === 0 ? (
          <p className="muted">{t.start.noExpiries}</p>
        ) : (
          <ul>
            {expiring.map((item) => (
              <li key={item.documentClass.id}>
                <button onClick={() => onDocument(item.current.id)}>
                  <span className="start-document">{item.documentClass.name}</span>
                  <span className="muted">{formatDate(item.current.expiry_date)}</span>
                  <strong className={`expiry-${item.status}`}>{expiryText(item.daysLeft)}</strong>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
