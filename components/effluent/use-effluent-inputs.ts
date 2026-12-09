"use client";

import { useRegion } from "@/components/RegionProvider";
import {
  roundInput,
  roundStageM,
  type InputField,
} from "@/lib/effluent/inputs";
import { stageToDischarge } from "@/lib/effluent/rating";
import { getEffluentRegion, ratingAtReach } from "@/lib/effluent/registry";
import {
  effluentFromConfig,
  type EffluentInputField,
} from "@/lib/effluent/river";
import { useEffluentRun, useForecastDates } from "@/lib/effluent/use-run";
import { useMapStore } from "@/lib/store";
import type { EffluentOverrides } from "@/lib/url-state";

/** The four basic effluent fields, in the map panel's order. */
export const EFFLUENT_FIELDS = [
  "flowM3s",
  "bodMgL",
  "coliformsPer100mL",
  "doMgL",
] as const satisfies readonly EffluentInputField[];
export type EffluentField = (typeof EFFLUENT_FIELDS)[number];

/** Forecast days offered before a forecast is fetched (the API is asked for more). */
const FALLBACK_DAYS = 7;
export const FORECAST_STATS = ["p25", "median", "p75"] as const;
export type ForecastStat = (typeof FORECAST_STATS)[number];
export type ScenarioKind = "mean" | "today" | "forecast" | "level";

const CLEAR: Partial<EffluentOverrides> = {
  flowM3s: undefined,
  bodMgL: undefined,
  coliformsPer100mL: undefined,
  doMgL: undefined,
  removalPct: undefined,
  scenario: undefined,
};

/**
 * The state and write rules behind the effluent inputs, shared by the map panel's
 * EffluentInputs and the analysis page's horizontal Controls: defaults, scenario, level stage,
 * rounding and the writes to the store (which `?ef=` follows). null until an outfall is set.
 */
export function useEffluentInputs() {
  const region = useRegion();
  const reach = useMapStore((s) => s.effluent?.reach ?? null);
  const overrides = useMapStore((s) => s.effluent?.overrides);
  const set = useMapStore((s) => s.setEffluentOverrides);
  const dates = useForecastDates();
  const run = useEffluentRun();
  const data = getEffluentRegion(region);
  if (!data || reach === null || !overrides) return null;
  const configured = data.config.outfalls.some((o) => o.reach === reach);
  const base =
    data.config.outfalls.find((o) => o.reach === reach) ??
    data.config.outfalls[0];
  if (!base) return null;
  const defaults = effluentFromConfig(data.config, base.id);

  const commit = (field: InputField, raw: string, dflt: number | null) => {
    // An empty field clears the override when the default is "not simulated" (null).
    if (raw.trim() === "" && dflt === null) {
      set({ [field]: undefined });
      return null;
    }
    const n = raw.trim() === "" ? NaN : Number(raw);
    const v = roundInput(field, n);
    if (v === null) return null;
    set({ [field]: v === dflt ? undefined : v });
    return v;
  };
  const scenario = overrides.scenario;
  const forecast =
    typeof scenario === "object" && "day" in scenario ? scenario : null;
  const level =
    typeof scenario === "object" && "level" in scenario ? scenario : null;
  const rating = ratingAtReach(data, reach);
  const ratedGauge = data.config.gauges.find(
    (g) => data.config.ratingCurves?.[g.id],
  );
  const stageM = level?.level ?? null;
  const stageFlow =
    rating && stageM !== null ? stageToDischarge(rating.curve, stageM) : null;
  const levelFailure =
    run.status === "unavailable" && run.reason === "level" ? run.detail : null;
  const days = Math.max(
    dates?.length ?? FALLBACK_DAYS,
    forecast ? forecast.day + 1 : 0,
  );
  const scenarioKind: ScenarioKind = level
    ? "level"
    : forecast
      ? "forecast"
      : scenario === "today"
        ? "today"
        : "mean";
  const pickScenario = (
    kind: ScenarioKind,
    day = 0,
    stat: ForecastStat = "median",
  ) => {
    if (kind === "mean") set({ scenario: undefined });
    else if (kind === "today") set({ scenario: "today" });
    else if (kind === "level") set({ scenario: { level: null } });
    else set({ scenario: { day, stat } });
  };
  return {
    data,
    reach,
    overrides,
    set,
    dates,
    base,
    configured,
    defaults,
    commit,
    /** The stored value of a field: the override, else the default. */
    valueOf: (field: EffluentField) => overrides[field] ?? defaults[field],
    commitRemoval: (raw: string) => {
      const v = roundInput("removalPct", raw.trim() === "" ? NaN : Number(raw));
      if (v === null) return null;
      set({ removalPct: v === 0 ? undefined : v });
      return v;
    },
    commitStage: (raw: string) => {
      const value = roundStageM(raw.trim() === "" ? NaN : Number(raw));
      set({ scenario: { level: value } });
      return value;
    },
    scenario,
    scenarioKind,
    forecast,
    level,
    rating,
    ratedGauge,
    stageM,
    stageFlow,
    levelFailure,
    days,
    pickScenario,
    removal: overrides.removalPct ?? 0,
    clear: () => set(CLEAR),
    hasOverride: Object.keys(CLEAR).some(
      (k) => overrides[k as keyof EffluentOverrides] !== undefined,
    ),
  };
}
