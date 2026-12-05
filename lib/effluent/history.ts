import { admissibleLoad, longTermMeanScenario, simulate } from "./river";
import type { EffluentNet, HistoryMonth } from "./schema";
import type { EffluentRunInputs } from "./use-run";

export const HISTORY_BANDS = [
  "admissibleP10",
  "admissibleP50",
  "admissibleP90",
] as const;
const [P10, P50, P90] = [1, 9, 17] as const; // p5 to p95 in increments of 5.
const BAND_INDICES: readonly number[] = [P10, P50, P90];

interface HistoricalRun {
  belowDO: boolean;
  aboveColiform: boolean | null;
  /** null when no concentration can meet the DO threshold, Infinity when no limit binds. */
  admissibleBod: number | null;
}

/** Equally weighted samples from p5 to p95 approximate the share of days. */
export function summarizeHistoryMonth(
  quantilesM3s: readonly number[],
  run: (gaugeFlow: number, includeAdmissible: boolean) => HistoricalRun,
) {
  const runs = quantilesM3s.map((flow, i) =>
    run(flow, BAND_INDICES.includes(i)),
  );
  return {
    shareBelowDO: runs.filter((result) => result.belowDO).length / runs.length,
    shareAboveColiform: runs.some((result) => result.aboveColiform !== null)
      ? runs.filter((result) => result.aboveColiform).length / runs.length
      : null,
    admissibleP10: runs[P10]!.admissibleBod,
    admissibleP50: runs[P50]!.admissibleBod,
    admissibleP90: runs[P90]!.admissibleBod,
  };
}

export type HistoricalMonthResult = { month: number } & ReturnType<
  typeof summarizeHistoryMonth
>;

export function runHistoricalMonths(
  net: EffluentNet,
  gaugeId: string,
  months: readonly HistoryMonth[],
  { effluent, params, thresholds }: EffluentRunInputs,
): HistoricalMonthResult[] {
  const mean = longTermMeanScenario(net);
  return months.map(({ month, quantilesM3s }) => ({
    month,
    ...summarizeHistoryMonth(quantilesM3s, (gaugeFlow, includeAdmissible) => {
      const input = {
        net,
        effluent,
        params,
        thresholds,
        scenario: { ...mean, [gaugeId]: gaugeFlow },
      };
      // At the three labelled quantiles, reuse the solver's run with the treated effluent.
      const limit = includeAdmissible ? admissibleLoad(input) : null;
      const { summary } = limit?.given ?? simulate(input);
      const peakColiform = summary.peak.coliforms?.value;
      const bod = limit?.bod;
      return {
        belowDO: summary.minDo.mgL < thresholds.doMinMgL,
        aboveColiform:
          peakColiform === undefined || thresholds.coliformsPer100mL === null
            ? null
            : peakColiform > thresholds.coliformsPer100mL,
        admissibleBod:
          !bod || bod.baseViolates ? null : (bod.admissible ?? Infinity),
      };
    }),
  }));
}
