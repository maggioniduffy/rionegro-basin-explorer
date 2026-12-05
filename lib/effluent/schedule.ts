import type { ScenarioSelector } from "./forecast";
import type { Admissible } from "./river";
import type { EffluentRun } from "./use-run";

export const FORECAST_BANDS = ["p25", "median", "p75"] as const;
type ForecastBand = (typeof FORECAST_BANDS)[number];

export interface ScheduledConcentration {
  admissible: number | null;
  current: number;
  /** null when the model could not evaluate the threshold. */
  exceeds: boolean | null;
}

interface ScheduledBand {
  bod: ScheduledConcentration;
  coliforms: ScheduledConcentration | null;
  exceeds: boolean;
}

export type DischargeDay = { date: string } & Record<
  ForecastBand,
  ScheduledBand | null
>;

function concentration(
  limit: Admissible | null,
  current: number,
): ScheduledConcentration {
  const admissible = limit?.admissible ?? null;
  const exceeds =
    limit === null
      ? null
      : limit.baseViolates || (admissible !== null && current > admissible);
  return { admissible, current, exceeds };
}

/** Evaluate forecast selectors with the same run as the scenario comparison, including its scenarioFor validation. */
export function dischargeSchedule(
  dates: readonly string[],
  runScenario: (selector: Extract<ScenarioSelector, object>) => EffluentRun,
): DischargeDay[] {
  return dates.map((date, day) => {
    const band = (stat: ForecastBand): ScheduledBand | null => {
      const run = runScenario({ day, stat });
      if (run.status !== "ok") return null;
      const { bodMgL, coliformsPer100mL } = run.inputs.effluent;
      const bod = concentration(run.admissible.bod, bodMgL);
      const coliforms =
        coliformsPer100mL === null
          ? null
          : concentration(run.admissible.coliforms, coliformsPer100mL);
      return {
        bod,
        coliforms,
        exceeds: bod.exceeds === true || coliforms?.exceeds === true,
      };
    };
    return { date, p25: band("p25"), median: band("median"), p75: band("p75") };
  });
}
