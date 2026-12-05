import { describe, expect, it } from "vitest";
import { reachStatus } from "@/lib/effluent/overlay";
import { prepareEffluentParticles } from "@/lib/effluent/particles";
import { getEffluentRegion } from "@/lib/effluent/registry";
import type { EffluentTracks } from "@/lib/effluent/tracks-schema";
import { runEffluent } from "@/lib/effluent/use-run";

const outfall = 61477479;
const run = runEffluent("cba", { reach: outfall, overrides: {} }, null);
if (run.status !== "ok") throw new Error("Expected a Córdoba run");
const [first, second, third, fourth] = run.result.path;
const classes = reachStatus(run.result, run.inputs.thresholds);

function track(successor: number | null): EffluentTracks["reaches"][string] {
  return {
    runs: [
      {
        coords: [
          [-64, -31],
          [-63, -31],
        ],
        startFrac: 0,
        endFrac: 1,
      },
    ],
    successor,
    gapAfter: successor === null,
  };
}

describe("prepareEffluentParticles", () => {
  it("follows nextDown from the outfall, applying the run's velocity and plume class", () => {
    const nextDown = getEffluentRegion("cba")!.net.reaches.find(
      (reach) => reach.id === outfall,
    )!.nextDown;
    const { motion, colorAt } = prepareEffluentParticles(
      run.result.path,
      classes,
      {
        [nextDown]: track(null),
        [outfall]: track(nextDown),
        1: track(null),
      },
    );

    expect(motion).toEqual([
      {
        id: outfall,
        lengthM: (first!.kmEnd - first!.kmStart) * 1000,
        speedMs: first!.velocityMs,
      },
      {
        id: nextDown,
        lengthM: (second!.kmEnd - second!.kmStart) * 1000,
        speedMs: second!.velocityMs,
      },
    ]);
    for (const { id } of motion) {
      expect(colorAt(id, 0.5)).toBe(classes.get(id) === "exceeds" ? 1 : 0);
    }
  });

  it("leaves missing geometry, zero speed and non-finite speed as gaps", () => {
    const { motion } = prepareEffluentParticles(
      [
        first!,
        { ...second!, velocityMs: 0 },
        { ...third!, velocityMs: Infinity },
        fourth!,
      ],
      classes,
      {
        [first!.id]: track(second!.id),
        [second!.id]: track(third!.id),
        [third!.id]: track(fourth!.id),
      },
    );

    expect(motion.map(({ id }) => id)).toEqual([first!.id]);
  });
});
