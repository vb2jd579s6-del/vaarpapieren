import { useEffect, useMemo, useState } from "react";
import { language, t } from "../i18n";
import { findPort, type Port } from "../lib/domain/ports";
import { parseRoute } from "../lib/domain/voyageRoute";
import { isStay, type Voyage } from "../lib/domain/voyages";
import { proposeRoutes } from "../lib/seaRoutes";

/** "± 795 zeemijl" for a voyage without a distance of its own; nothing while that is not known. */
export function EstimatedMiles({ voyage, ports }: { voyage: Voyage; ports: Port[] }) {
  const { from_port, from_port_id, to_port, to_port_id, route } = voyage;
  const wanted = voyage.distance_nm === null && !isStay(voyage);
  const chosen = useMemo(() => (wanted ? (parseRoute(route)?.nm ?? null) : null), [wanted, route]);
  const open = wanted && chosen === null;
  const from = useMemo(() => (open ? findPort(ports, from_port_id, from_port) : undefined), [open, ports, from_port_id, from_port]);
  const to = useMemo(() => (open ? findPort(ports, to_port_id, to_port) : undefined), [open, ports, to_port_id, to_port]);
  /** With its ports, so it is never shown for others. */
  const [shortest, setShortest] = useState<{ from: Port; to: Port; nm: number } | null>(null);

  useEffect(() => {
    if (!from || !to) return;
    let current = true;
    proposeRoutes(from, to, false)
      .then(([first]) => current && setShortest(first ? { from, to, nm: first.nm } : null))
      .catch((err) => console.error("Could not estimate a distance", err));
    return () => {
      current = false;
    };
  }, [from, to]);

  const proposed = from && to && shortest?.from === from && shortest.to === to ? shortest.nm : null;
  const nm = Math.round(chosen ?? proposed ?? 0);
  if (nm <= 0) return null;
  return <span title={t.voyages.route.estimateHint}>{`± ${t.voyages.miles(new Intl.NumberFormat(language).format(nm))}`}</span>;
}
