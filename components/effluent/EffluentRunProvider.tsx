"use client";

import { useMemo, type ReactNode } from "react";
import { useRegion } from "@/components/RegionProvider";
import type { DischargeForecast } from "@/lib/effluent/forecast";
import { getEffluentRegion } from "@/lib/effluent/registry";
import {
  EffluentForecastContext,
  EffluentForecastDatesContext,
  EffluentForecastStatusContext,
  type ForecastStatus,
  EffluentRunContext,
  LOADING,
  OFF,
  runEffluent,
  unavailable,
} from "@/lib/effluent/use-run";
import { useMapStore } from "@/lib/store";
import { useApi } from "@/lib/use-api";

/**
 * Computes the run for the store's effluent state once and shares it: mount it once above every
 * reader (the map page; the analysis page). Fetch for today's flow, forecast days, or the analysis
 * comparison. The long-term mean and measured level runs are independent of the forecast.
 * A region without an effluent net is "off" and fetches nothing.
 */
export function EffluentRunProvider({
  children,
  alwaysFetchForecast = false,
}: {
  children: ReactNode;
  alwaysFetchForecast?: boolean;
}) {
  const region = useRegion();
  const effluent = useMapStore((s) => s.effluent);
  const scenario = effluent?.overrides.scenario;
  const needsForecast =
    scenario === "today" || (typeof scenario === "object" && "day" in scenario);
  const configured = getEffluentRegion(region) !== null;
  const forecast = useApi<DischargeForecast>(
    (needsForecast || (alwaysFetchForecast && effluent)) && configured
      ? "/api/discharge"
      : null,
  );
  const run = useMemo(() => {
    if (!effluent || !configured) return OFF;
    if (needsForecast && forecast.status === "loading") return LOADING;
    if (needsForecast && forecast.status !== "ok")
      return unavailable({ reason: "forecast" });
    return runEffluent(
      region,
      effluent,
      needsForecast && forecast.status === "ok" ? forecast.data : null,
    );
  }, [region, effluent, configured, needsForecast, forecast]);
  // A scenario's 0-based `day` indexes the gauges' days (labelled day+1); the first gauge's dates label them.
  const dates = useMemo(
    () =>
      forecast.status === "ok"
        ? (forecast.data.gauges[0]?.days.map((d) => d.date) ?? null)
        : null,
    [forecast],
  );
  const fetched = forecast.status === "ok" ? forecast.data : null;
  const status: ForecastStatus =
    forecast.status === "ok"
      ? "ok"
      : forecast.status === "loading" && (needsForecast || alwaysFetchForecast)
        ? "loading"
        : "unavailable";
  return (
    <EffluentRunContext value={run}>
      <EffluentForecastContext value={fetched}>
        <EffluentForecastStatusContext value={status}>
          <EffluentForecastDatesContext value={dates}>
            {children}
          </EffluentForecastDatesContext>
        </EffluentForecastStatusContext>
      </EffluentForecastContext>
    </EffluentRunContext>
  );
}
