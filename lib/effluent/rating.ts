import type { RatingCurve } from "./schema";

/** Evaluate the active BaRatin control row, including extrapolation outside the validity range. */
export function stageToDischarge(curve: RatingCurve, h: number) {
  const { controls, matrix, band, validity } = curve;
  const segment = controls.findLastIndex(({ k }) => h >= k);
  const outOfRange =
    h < validity.minStageM
      ? ("below" as const)
      : h > validity.maxStageM
        ? ("above" as const)
        : null;
  let centralM3s = 0;
  let lowM3s = 0;
  let highM3s = 0;
  matrix[segment]?.forEach((active, i) => {
    if (!active) return;
    const { a, b, c } = controls[i]!;
    const q = a * Math.max(0, h - b) ** c;
    centralM3s += q;
    lowM3s += q * band.low[i]!;
    highM3s += q * band.high[i]!;
  });
  return { centralM3s, lowM3s, highM3s, outOfRange };
}
