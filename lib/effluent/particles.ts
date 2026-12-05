import type { TrackColor, TrackReachMotion } from "@/lib/flow/tracks";
import type { ReachStatus } from "./overlay";
import type { ReachResult } from "./river";
import type { EffluentTracks } from "./tracks-schema";

export const EFFLUENT_PLAYBACK_FACTOR = 600;

/** The model path already follows nextDown from the outfall and stops before the reservoir. */
export function prepareEffluentParticles(
  path: readonly Pick<ReachResult, "id" | "kmStart" | "kmEnd" | "velocityMs">[],
  status: ReadonlyMap<number, ReachStatus>,
  reaches: EffluentTracks["reaches"],
): { motion: TrackReachMotion[]; colorAt: TrackColor } {
  const motion: TrackReachMotion[] = [];
  const colors = new Map<number, number>();
  for (const { id, kmStart, kmEnd, velocityMs } of path) {
    if (
      !reaches[id]?.runs.length ||
      !Number.isFinite(velocityMs) ||
      velocityMs <= 0
    )
      continue;
    motion.push({ id, lengthM: (kmEnd - kmStart) * 1000, speedMs: velocityMs });
    colors.set(id, status.get(id) === "exceeds" ? 1 : 0);
  }
  return { motion, colorAt: (id) => colors.get(id) ?? 0 };
}
