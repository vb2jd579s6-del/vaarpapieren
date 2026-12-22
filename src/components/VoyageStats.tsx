import { language, t } from "../i18n";
import { formatDate } from "../lib/domain/dates";
import type { VoyageStats as Stats } from "../lib/domain/voyageStats";
import { countryName } from "../lib/ports";

const number = (n: number) => new Intl.NumberFormat(language).format(n);

/** What all voyages add up to: ports, countries, miles, time at sea and in port, and the longest voyage. */
export function VoyageStats({ stats }: { stats: Stats }) {
  const s = t.voyages.stats;
  const { daysAtSea, daysInPort, longest } = stats;
  const days = daysAtSea + daysInPort;
  return (
    <div className="voyage-stats">
      <dl className="stats-totals">
        <div>
          <dt>{s.ports}</dt>
          <dd>{number(stats.ports)}</dd>
        </div>
        <div>
          <dt>{s.countries}</dt>
          <dd>{number(stats.countries.length)}</dd>
          <dd className="stats-note">{stats.countries.map(countryName).join(", ")}</dd>
          {stats.withoutCountry > 0 && <dd className="stats-note">{s.withoutCountry(stats.withoutCountry)}</dd>}
        </div>
        <div>
          <dt>{s.miles}</dt>
          <dd>{stats.withMiles > 0 ? number(stats.miles) : "–"}</dd>
          {stats.arrived > stats.withMiles && <dd className="stats-note">{s.withoutMiles(stats.arrived - stats.withMiles)}</dd>}
        </div>
      </dl>

      {days > 0 && (
        <section>
          <h3>{s.time}</h3>
          <div className="stats-bar" aria-hidden="true">
            {daysAtSea > 0 && <span className="at-sea" style={{ flexGrow: daysAtSea }} />}
            {daysInPort > 0 && <span className="in-port" style={{ flexGrow: daysInPort }} />}
          </div>
          <dl className="stats-time">
            <div>
              <dt>{s.atSea}</dt>
              <dd>{t.seaTime.days(daysAtSea)}</dd>
            </div>
            <div>
              <dt>{s.inPort}</dt>
              <dd>{t.seaTime.days(daysInPort)}</dd>
            </div>
          </dl>
        </section>
      )}

      {longest && (
        <section>
          <h3>{s.longest}</h3>
          <p className="stats-longest">
            <strong className="voyage-route">
              {longest.voyage.from_port} <span aria-label={t.voyages.to.toLowerCase()}>→</span> {longest.voyage.to_port}
            </strong>
            <span>
              {longest.length.hours !== null
                ? t.voyages.stayHours(longest.length.days, longest.length.hours)
                : longest.length.days === 0
                  ? t.voyages.sameDay
                  : t.seaTime.days(longest.length.days)}
            </span>
          </p>
          <p className="muted">
            {[
              longest.voyage.vessel_name,
              `${formatDate(longest.voyage.departure_date)} – ${formatDate(longest.voyage.arrival_date)}`,
              longest.voyage.distance_nm !== null && t.voyages.miles(number(longest.voyage.distance_nm)),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </section>
      )}
    </div>
  );
}
