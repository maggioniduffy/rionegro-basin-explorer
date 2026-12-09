"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { useRegion } from "@/components/RegionProvider";
import {
  runHistoricalMonths,
  type HistoricalMonthResult,
} from "@/lib/effluent/history";
import { getEffluentHistory, getEffluentRegion } from "@/lib/effluent/registry";
import { runEffluent } from "@/lib/effluent/use-run";
import { useMapStore } from "@/lib/store";

export interface HistoryResult {
  available: boolean;
  run: HistoryRun | null;
}

export interface HistoryRun {
  months: HistoricalMonthResult[];
  /** The DO threshold the shares were computed against, mg/L. */
  doThresholdMgL: number;
}

/**
 * The historical monthly runs for the current effluent inputs (independent of the flow
 * scenario), shared by the dry-season card and the page's finding. null when the region has no
 * history or the inputs cannot be run; `available` tells those apart from "no history at all".
 */
function useComputedHistory(): HistoryResult {
  const region = useRegion();
  const history = getEffluentHistory(region);
  const state = useMapStore(
    useShallow((s) =>
      s.effluent
        ? {
            ...s.effluent.overrides,
            reach: s.effluent.reach,
            scenario: undefined,
          }
        : null,
    ),
  );

  const run = useMemo(() => {
    const data = getEffluentRegion(region);
    if (!state || !history || !data) return null;
    const { reach, ...overrides } = state;
    const gaugeId = data.net.reaches.find((r) => r.id === reach)?.gaugeId;
    const gaugeHistory = gaugeId ? history.gauges[gaugeId] : null;
    if (!gaugeId || !gaugeHistory) return null;
    // Resolve the simulator inputs without depending on forecast or measured-level state.
    const result = runEffluent(region, { reach, overrides }, null);
    if (result.status !== "ok") return null;
    return {
      months: runHistoricalMonths(
        data.net,
        gaugeId,
        gaugeHistory.months,
        result.inputs,
      ),
      doThresholdMgL: result.inputs.thresholds.doMinMgL,
    };
  }, [state, region, history]);

  return { available: Boolean(history && state), run };
}

const HistoryContext = createContext<HistoryResult | null>(null);

/** Runs the historical months once per input change and shares the result with the page. */
export function HistoryProvider({ children }: { children: ReactNode }) {
  const value = useComputedHistory();
  return (
    <HistoryContext.Provider value={value}>{children}</HistoryContext.Provider>
  );
}

/** The shared historical runs; must be under a HistoryProvider. */
export function useHistoryRun(): HistoryResult {
  const value = useContext(HistoryContext);
  if (!value) throw new Error("useHistoryRun needs a HistoryProvider");
  return value;
}
