import { describe, expect, it } from "vitest";
import {
  buildCentrelineTracks,
  createTrackParticles,
  fillTrackSegments,
  stepTrackParticles,
} from "@/lib/flow/tracks";

const first = {
  coords: [
    [0, 0],
    [0.01, 0],
  ],
  startFrac: 0.25,
  endFrac: 0.75,
} as const;

describe("centreline particles", () => {
  it("carries the remaining model distance to the successor and keeps both trail colours", () => {
    const tracks = buildCentrelineTracks(
      {
        1: { runs: [first], successor: 2, gapAfter: false },
        2: {
          runs: [
            {
              coords: [
                [0.01, 0],
                [0.02, 0],
              ],
              startFrac: 0,
              endFrac: 1,
            },
          ],
          successor: null,
          gapAfter: false,
        },
      },
      [
        { id: 1, lengthM: 20, speedMs: 10 },
        { id: 2, lengthM: 40, speedMs: 10 },
      ],
    );
    const state = createTrackParticles(tracks, 1, 1, (reachId) => reachId - 1);
    state.run[0] = 0;
    state.s[0] = 9;
    stepTrackParticles(state, 0.06, 1);
    expect(state.s[0]).toBeCloseTo(9.6);
    expect(state.trail[state.head * 2]).toBeCloseTo((0.01 / 360) * 0.96, 10);

    stepTrackParticles(state, 0.1, 2);
    expect(state.run[0]).toBe(1);
    expect(state.s[0]).toBeCloseTo(1.6);
    expect(state.v[0]).toBe(1);
    const vertices = new Float32Array(7 * 2 * 4);
    const count = fillTrackSegments(state, vertices);
    expect(vertices[(count - 2) * 4 + 2]).toBe(0);
    expect(vertices[(count - 1) * 4 + 2]).toBe(1);
  });

  it("respawns upstream deterministically at a gap and collapses the trail", () => {
    const tracks = buildCentrelineTracks(
      { 1: { runs: [first], successor: 2, gapAfter: true } },
      [{ id: 1, lengthM: 20, speedMs: 10 }],
    );
    const respawn = (seed: number) => {
      const state = createTrackParticles(tracks, 1, seed, () => 0.5);
      state.s[0] = 9.5;
      stepTrackParticles(state, 0.1, 1);
      return state;
    };
    const a = respawn(123);
    const b = respawn(123);
    expect(a.run[0]).toBe(0);
    expect(a.s[0]).toBeGreaterThanOrEqual(0);
    expect(a.s[0]).toBeLessThan(10);
    expect(a.s[0]).toBe(b.s[0]);
    expect(a.s[0]).not.toBe(respawn(456).s[0]);
    expect(a.age[0]).toBe(0);
    expect(a.trail).toEqual(b.trail);
    expect(a.trail.every(Number.isFinite)).toBe(true);
    expect(new Set(a.trail.filter((_, i) => i % 2 === 0)).size).toBe(1);
    expect([...a.trailValues]).toEqual(Array(8).fill(0.5));
  });
});
