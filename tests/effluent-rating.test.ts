import { describe, expect, it } from "vitest";
import { stageToDischarge } from "@/lib/effluent/rating";
import { getEffluentRegion } from "@/lib/effluent/registry";

const curve = getEffluentRegion("cba")!.config.ratingCurves!["centro-civico"]!;

describe("Centro Cívico rating curve", () => {
  it("adds the two active rectangular controls at 3 m", () => {
    // Report section 6.1: 23.5839 × (3 − 0.586023)^1.67881
    // plus 57.9548 × (3 − 2.23423)^1.68629.
    const flow = stageToDischarge(curve, 3);
    expect(flow.centralM3s).toBeCloseTo(140.5030633, 6);
    expect(flow.lowM3s).toBeCloseTo(112.4024506, 6);
    expect(flow.highM3s).toBeCloseTo(187.3374177, 6);
    expect(flow.outOfRange).toBeNull();
  });

  it("reports a stage below the first activation as zero flow", () => {
    expect(stageToDischarge(curve, -0.1)).toEqual({
      centralM3s: 0,
      lowM3s: 0,
      highM3s: 0,
      outOfRange: "below",
    });
  });
});
