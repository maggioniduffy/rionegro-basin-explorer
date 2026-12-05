import { FLOW_MAX_DT_S, FLOW_TRAIL, FLOW_TRAIL_DT_S } from "./config";
import {
  buildTrackFromLine,
  lngLatToMercator,
  positionAtInto,
  type Track,
} from "./geometry";
import { FLOW_VERTEX_FLOATS, mulberry32 } from "./particles";

interface CentrelineRun {
  coords: readonly (readonly [number, number])[];
  startFrac: number;
  endFrac: number;
}

export interface CentrelineReach {
  runs: readonly CentrelineRun[];
  successor: number | null;
  gapAfter: boolean;
}

/** Supply reaches in downstream order so a handoff can only link to a later reach. */
export interface TrackReachMotion {
  id: number;
  lengthM: number;
  speedMs: number;
}

/** Returns a palette scalar in [0, 1] at the particle's model position within a reach. */
export type TrackColor = (reachId: number, fraction: number) => number;

interface DrawnRun {
  line: Track;
  reachId: number;
  startFrac: number;
  endFrac: number;
  lengthM: number;
  speedMs: number;
  next: number;
}

export interface CentrelineTracks {
  originX: number;
  originY: number;
  runs: readonly DrawnRun[];
  /** Cumulative visible model length for deterministic, length-weighted seeding. */
  spawnEnds: readonly number[];
}

function joins(a: Track, b: Track): boolean {
  return a.x.at(-1) === b.x[0] && a.y.at(-1) === b.y[0];
}

/** Builds the visible part of a downstream-ordered model path, all on one Mercator origin. */
export function buildCentrelineTracks(
  reaches: Readonly<Record<string, CentrelineReach>>,
  motion: readonly TrackReachMotion[],
): CentrelineTracks {
  let origin: readonly [number, number] | undefined;
  const runs: DrawnRun[] = [];
  const spawnEnds: number[] = [];
  const indicesByReach = new Map<number, number[]>();
  let total = 0;
  for (const { id, lengthM, speedMs } of motion) {
    const reach = reaches[id];
    if (!reach || !Number.isFinite(lengthM) || lengthM <= 0) continue;
    const indices: number[] = [];
    indicesByReach.set(id, indices);
    // Sorting by downstream end keeps every respawn candidate upstream of the gap.
    const ordered = [...reach.runs].sort((a, b) => a.endFrac - b.endFrac);
    for (const { coords, startFrac, endFrac } of ordered) {
      if (coords.length < 2 || endFrac <= startFrac) continue;
      origin ??= lngLatToMercator(...coords[0]!);
      const centre = Array<number>(coords.length).fill(0);
      const line = buildTrackFromLine(
        coords.map(([lon]) => lon),
        coords.map(([, lat]) => lat),
        centre,
        centre,
        origin,
      );
      if (line.length <= 0) continue;
      const runLength = (endFrac - startFrac) * lengthM;
      indices.push(runs.length);
      runs.push({
        line,
        reachId: id,
        startFrac,
        endFrac,
        lengthM: runLength,
        speedMs: Number.isFinite(speedMs) ? Math.max(speedMs, 0) : 0,
        next: -1,
      });
      total += runLength;
      spawnEnds.push(total);
    }
  }

  for (const [id, indices] of indicesByReach) {
    const reach = reaches[id]!;
    const successors =
      reach.gapAfter || reach.successor === null
        ? undefined
        : indicesByReach.get(reach.successor);
    const last = indices.at(-1);
    for (const index of indices) {
      const run = runs[index]!;
      // Multipart geometry can contain overlapping model fractions. Join only at an
      // actual shared vertex within the reach and keep moving downstream.
      const next = indices.find((candidate) => {
        const other = runs[candidate]!;
        return other.endFrac > run.endFrac && joins(run.line, other.line);
      });
      if (next !== undefined) {
        run.next = next;
      } else if (successors) {
        // Prefer a connected successor run, otherwise its upstream-most visible run.
        let first = -1;
        for (const candidate of successors) {
          if (candidate <= index) continue;
          if (joins(run.line, runs[candidate]!.line)) {
            first = candidate;
            break;
          }
          if (
            index === last &&
            (first < 0 || runs[candidate]!.startFrac < runs[first]!.startFrac)
          )
            first = candidate;
        }
        run.next = first;
      }
    }
  }
  return {
    originX: origin?.[0] ?? 0,
    originY: origin?.[1] ?? 0,
    runs,
    spawnEnds,
  };
}

export interface TrackParticleState {
  tracks: CentrelineTracks;
  count: number;
  run: Int32Array;
  /** Model metres from the current run's start. */
  s: Float64Array;
  age: Float32Array;
  v: Float32Array;
  trail: Float32Array;
  trailValues: Float32Array;
  head: number;
  trailClock: number;
  scratch: Float64Array;
  rng: () => number;
  colorAt: TrackColor;
}

function place(state: TrackParticleState, p: number): void {
  const run = state.tracks.runs[state.run[p]!]!;
  const t = state.s[p]! / run.lengthM;
  positionAtInto(run.line, t * run.line.length, 0, state.scratch);
  const color = state.colorAt(
    run.reachId,
    run.startFrac + t * (run.endFrac - run.startFrac),
  );
  state.v[p] = Number.isFinite(color) ? Math.min(1, Math.max(0, color)) : 0;
}

function writeSample(state: TrackParticleState, p: number, slot: number): void {
  const sample = p * FLOW_TRAIL + slot;
  state.trail[sample * 2] = state.scratch[0]!;
  state.trail[sample * 2 + 1] = state.scratch[1]!;
  state.trailValues[sample] = state.v[p]!;
}

function collapseTrail(state: TrackParticleState, p: number): void {
  for (let slot = 0; slot < FLOW_TRAIL; slot++) writeSample(state, p, slot);
}

function respawn(state: TrackParticleState, p: number, lastRun: number): void {
  const ends = state.tracks.spawnEnds;
  const pick = state.rng() * ends[lastRun]!;
  let lo = 0;
  let hi = lastRun;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (pick < ends[mid]!) hi = mid;
    else lo = mid + 1;
  }
  state.run[p] = lo;
  state.s[p] = pick - (ends[lo - 1] ?? 0);
  state.age[p] = 0;
  place(state, p);
  collapseTrail(state, p);
}

export function createTrackParticles(
  tracks: CentrelineTracks,
  particleCount: number,
  seed: number,
  colorAt: TrackColor,
): TrackParticleState {
  const count = tracks.runs.length ? particleCount : 0;
  const state: TrackParticleState = {
    tracks,
    count,
    run: new Int32Array(count),
    s: new Float64Array(count),
    age: new Float32Array(count),
    v: new Float32Array(count),
    trail: new Float32Array(count * FLOW_TRAIL * 2),
    trailValues: new Float32Array(count * FLOW_TRAIL),
    head: 0,
    trailClock: 0,
    scratch: new Float64Array(2),
    rng: mulberry32(seed),
    colorAt,
  };
  for (let p = 0; p < count; p++) {
    respawn(state, p, tracks.runs.length - 1);
    state.age[p] = 0.5;
  }
  return state;
}

export function stepTrackParticles(
  state: TrackParticleState,
  dt: number,
  playback: number,
): void {
  const step = Math.min(dt, FLOW_MAX_DT_S);
  const modelTime = step * playback;
  if (step <= 0 || !Number.isFinite(modelTime) || modelTime <= 0) return;
  state.trailClock += step;
  if (state.trailClock >= FLOW_TRAIL_DT_S) {
    state.trailClock %= FLOW_TRAIL_DT_S;
    state.head = (state.head + 1) % FLOW_TRAIL;
  }

  const { runs } = state.tracks;
  particles: for (let p = 0; p < state.count; p++) {
    let remaining = modelTime;
    let breaksTrail = false;
    let index = state.run[p]!;
    let run = runs[index]!;
    let distance = run.lengthM - state.s[p]!;
    while (run.speedMs > 0 && remaining * run.speedMs >= distance) {
      if (run.next < 0) {
        respawn(state, p, index);
        continue particles;
      }
      // Preserve elapsed time so the remainder travels at the successor's speed.
      remaining = Math.max(0, remaining - distance / run.speedMs);
      index = run.next;
      const next = runs[index]!;
      breaksTrail ||= !joins(run.line, next.line);
      run = next;
      state.run[p] = index;
      state.s[p] = 0;
      distance = run.lengthM;
    }
    state.s[p] = state.s[p]! + remaining * run.speedMs;
    state.age[p] = state.age[p]! + step;
    place(state, p);
    if (breaksTrail) collapseTrail(state, p);
    else writeSample(state, p, state.head);
  }
}

/** Same x, y, value, alpha layout as the speed renderer, with a value at each sample. */
export function fillTrackSegments(
  state: TrackParticleState,
  out: Float32Array,
): number {
  let w = 0;
  for (let p = 0; p < state.count; p++) {
    const life = Math.min(1, state.age[p]! / 0.5);
    const base = p * FLOW_TRAIL;
    for (let k = 0; k < FLOW_TRAIL - 1; k++) {
      const a = base + ((state.head + 1 + k) % FLOW_TRAIL);
      const b = base + ((state.head + 2 + k) % FLOW_TRAIL);
      out[w++] = state.trail[a * 2]!;
      out[w++] = state.trail[a * 2 + 1]!;
      out[w++] = state.trailValues[a]!;
      out[w++] = (k / (FLOW_TRAIL - 1)) * life;
      out[w++] = state.trail[b * 2]!;
      out[w++] = state.trail[b * 2 + 1]!;
      out[w++] = state.trailValues[b]!;
      out[w++] = ((k + 1) / (FLOW_TRAIL - 1)) * life;
    }
  }
  return w / FLOW_VERTEX_FLOATS;
}
