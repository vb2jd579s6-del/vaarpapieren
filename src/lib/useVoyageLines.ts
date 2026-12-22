import { useEffect, useMemo, useState } from "react";
import { todayIso } from "./domain/dates";
import type { VisitedPort } from "./domain/visitedPorts";
import { openPairs, pairKey, voyageLines, type VoyageLine } from "./domain/voyageLines";
import type { SailedRoute } from "./domain/voyageRoute";
import type { Voyage } from "./domain/voyages";
import { proposeRoutes } from "./seaRoutes";

const NONE: VoyageLine[] = [];

/** The lines for the globe; those that still have to be worked out follow by themselves. Nothing is worked out when not `enabled`. */
export function useVoyageLines(voyages: Voyage[], visited: VisitedPort[], enabled: boolean): VoyageLine[] {
  const today = todayIso();
  const [proposed, setProposed] = useState<ReadonlyMap<string, SailedRoute[]>>(new Map());

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    for (const pair of openPairs(voyages, visited, today)) {
      const key = pairKey(pair);
      // Asked again after every change: proposeRoutes remembers its answers, and what is known here stays as it is.
      proposeRoutes(pair.from, pair.to, false)
        .catch((e): SailedRoute[] => {
          console.error("Could not propose routes", e);
          return [];
        })
        .then((routes) => {
          if (active) setProposed((known) => (known.has(key) ? known : new Map(known).set(key, routes)));
        });
    }
    return () => {
      active = false;
    };
  }, [voyages, visited, enabled, today]);

  return useMemo(() => (enabled ? voyageLines(voyages, visited, proposed, today) : NONE), [voyages, visited, proposed, enabled, today]);
}
