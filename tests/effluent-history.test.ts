import { describe, expect, it } from "vitest";
import { summarizeHistoryMonth } from "@/lib/effluent/history";

const quantiles = Array.from({ length: 19 }, (_, i) => i + 1);

describe("summarizeHistoryMonth", () => {
  it("counts each flow once and reads admissible BOD at p10, p50 and p90", () => {
    const calls: number[] = [];
    const month = summarizeHistoryMonth(
      quantiles,
      (flow, includeAdmissible) => {
        calls.push(flow);
        return {
          belowDO: flow < 5,
          aboveColiform: flow > 16,
          admissibleBod: includeAdmissible ? flow * 2 : null,
        };
      },
    );

    expect(calls).toEqual(quantiles);
    expect(month).toEqual({
      shareBelowDO: 4 / 19,
      shareAboveColiform: 3 / 19,
      admissibleP10: 4,
      admissibleP50: 20,
      admissibleP90: 36,
    });
  });

  it("reports a full failure share and omits unsimulated coliforms", () => {
    const month = summarizeHistoryMonth(quantiles, () => ({
      belowDO: true,
      aboveColiform: null,
      admissibleBod: null,
    }));
    expect(month).toEqual({
      shareBelowDO: 1,
      shareAboveColiform: null,
      admissibleP10: null,
      admissibleP50: null,
      admissibleP90: null,
    });
  });
});
