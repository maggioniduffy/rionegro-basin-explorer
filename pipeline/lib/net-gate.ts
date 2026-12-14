/**
 * Pure checks on a finished flow-net/1 used by pipeline:flow-net-publish.
 * endsLinked: the net links the section's ends along its main arm, crossing reservoirs inlet to outlet
 * (owner rule 2026-10-24: the satellite image rules the flow view, not IGN).
 */
import type { FlowNet } from "../../lib/flow/net-schema";
import { distanceM } from "./piece-rank";

export interface EndsLinkedOpts {
  /** Metres from the course ends, measured by node chainage or branch proximity. */
  endTolM: number;
  minInsideWater: number;
  maxConnectorShare: number;
  minPathRatio: number;
}

export interface LinkedPath {
  from: string;
  to: string;
  lengthM: number;
  /** Course metres inside reservoirs crossed inlet to outlet by this path. */
  crossedReservoirM: number;
  connectorShare: number;
  minHalfWidthM: number;
  /** Number of inlet-to-outlet crossings. */
  viaReservoirs: number;
}

export interface EndsLinkedResult {
  linked: boolean;
  path: LinkedPath | null;
  reason: string | null;
  /** Reservoir pass-through edges left out because they would close a cycle. */
  skippedReservoirEdges: number;
}

type Point = readonly [number, number];
type Branch = FlowNet["branches"][number];

export interface CourseEnds {
  start?: Point;
  end?: Point;
}

type LinkAttempt = EndsLinkedResult & { linkedWithReservoirCredit?: boolean };

/** Nodes where flow enters: sources and reservoir outlets. */
export function startNodes(net: FlowNet): FlowNet["nodes"] {
  const outletNodes = new Set(
    net.reservoirs.flatMap((r) => r.outlets.map((o) => o.node)),
  );
  return net.nodes.filter((n) => n.kind === "source" || outletNodes.has(n.id));
}

interface State {
  from: string;
  lengthM: number;
  connectorM: number;
  minHalfWidthM: number;
  crossedReservoirs: number[];
}

/** A directed edge of the walk: a branch, or a reservoir pass-through (inlet to outlet). */
type Edge = { to: string } & ({ branch: number } | { reservoir: number });

/** Length of the union of the intervals, m. */
export function unionLength(ranges: [number, number][]): number {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  let total = 0;
  let end = -Infinity;
  for (const [a, b] of sorted) {
    const start = Math.max(a, end);
    if (b > start) total += b - start;
    end = Math.max(end, b);
  }
  return total;
}

/** Whether `a` is a wider main arm than `b`: wider bottleneck, then fewer connector metres. */
function better(a: State, b: State): boolean {
  if (a.minHalfWidthM !== b.minHalfWidthM)
    return a.minHalfWidthM > b.minHalfWidthM;
  return a.connectorM < b.connectorM;
}

function interpolate(values: number[], at: number): number {
  const i = Math.floor(at);
  const a = values[i]!;
  return a + ((values[i + 1] ?? a) - a) * (at - i);
}

function pointAt(b: Branch, at: number): Point {
  return [interpolate(b.lon, at), interpolate(b.lat, at)];
}

/** Fractional vertex index of the closest point on the directed polyline. */
function closestWithin(b: Branch, point: Point | undefined, tolerance: number) {
  if (!point) return undefined;
  const lonScale = Math.cos((point[1] * Math.PI) / 180);
  let nearest = Infinity;
  let at: number | undefined;
  for (let i = 0; i < b.lon.length - 1; i++) {
    const dx = (b.lon[i + 1]! - b.lon[i]!) * lonScale;
    const dy = b.lat[i + 1]! - b.lat[i]!;
    const x = (point[0] - b.lon[i]!) * lonScale;
    const y = point[1] - b.lat[i]!;
    const squared = dx * dx + dy * dy;
    const t =
      squared > 0 ? Math.max(0, Math.min(1, (x * dx + y * dy) / squared)) : 0;
    const distance = distanceM(point, pointAt(b, i + t));
    if (distance < nearest) {
      nearest = distance;
      at = i + t;
    }
  }
  return nearest <= tolerance ? at : undefined;
}

function follow(
  state: State,
  branch: Branch,
  start: number,
  end: number,
): State {
  if (start >= end) return state;
  let length = 0;
  let minHalfWidthM = state.minHalfWidthM;
  for (let i = Math.floor(start); i < end; i++) {
    const a = Math.max(i, start);
    const b = Math.min(i + 1, end);
    length += distanceM(pointAt(branch, a), pointAt(branch, b));
    if (branch.kind === "channel") {
      minHalfWidthM = Math.min(
        minHalfWidthM,
        interpolate(branch.halfWidthM, a),
        interpolate(branch.halfWidthM, b),
      );
    }
  }
  return {
    ...state,
    lengthM: state.lengthM + length,
    connectorM: state.connectorM + (branch.kind === "connector" ? length : 0),
    minHalfWidthM,
  };
}

/**
 * Topological order (Kahn) of the nodes over the edges; `rest` lists the nodes it could not reach
 * (on a cycle or downstream of one).
 */
function topoOrder(
  net: FlowNet,
  out: Map<string, Edge[]>,
): { order: string[]; rest: Set<string> } {
  const indeg = new Map<string, number>();
  for (const list of out.values())
    for (const e of list) indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
  const queue = net.nodes.filter((n) => !indeg.get(n.id)).map((n) => n.id);
  const order: string[] = [];
  while (queue.length) {
    const id = queue.pop()!;
    order.push(id);
    for (const e of out.get(id) ?? []) {
      const d = indeg.get(e.to)! - 1;
      indeg.set(e.to, d);
      if (d === 0) queue.push(e.to);
    }
  }
  const done = new Set(order);
  return {
    order,
    rest: new Set(net.nodes.map((n) => n.id).filter((id) => !done.has(id))),
  };
}

export function endsLinked(
  net: FlowNet,
  opts: EndsLinkedOpts,
  course?: CourseEnds,
): EndsLinkedResult {
  const byNode = findLinked(net, opts);
  // Choose the node or geometric walk using the river-only checks as before.
  // Reservoir credit applies to the chosen path without changing that choice.
  const { linkedWithReservoirCredit, ...chosen } =
    byNode.linked || (!course?.start && !course?.end)
      ? byNode
      : findLinked(net, opts, course);
  return linkedWithReservoirCredit
    ? { ...chosen, linked: true, reason: null }
    : chosen;
}

function findLinked(
  net: FlowNet,
  opts: EndsLinkedOpts,
  course?: CourseEnds,
): LinkAttempt {
  const fail = (reason: string, skipped = 0): EndsLinkedResult => ({
    linked: false,
    path: null,
    reason,
    skippedReservoirEdges: skipped,
  });
  const branchOut = new Map<string, Edge[]>();
  net.branches.forEach((b, i) => {
    const l = branchOut.get(b.from) ?? [];
    l.push({ to: b.to, branch: i });
    branchOut.set(b.from, l);
  });
  // Reservoirs are crossable: each inlet links to each outlet. Edges that would close a cycle are
  // dropped (nets have no cycles, so this is only a guard).
  const virtual: [string, string, number][] = [];
  net.reservoirs.forEach((r, i) => {
    for (const inlet of r.inlets)
      for (const o of r.outlets) virtual.push([inlet, o.node, i]);
  });
  let kept = virtual;
  let out = branchOut;
  const withVirtual = () => {
    const m = new Map([...branchOut].map(([k, v]) => [k, [...v]]));
    for (const [a, b, reservoir] of kept) {
      const l = m.get(a) ?? [];
      l.push({ to: b, reservoir });
      m.set(a, l);
    }
    return m;
  };
  let topo: ReturnType<typeof topoOrder>;
  for (;;) {
    out = withVirtual();
    topo = topoOrder(net, out);
    if (topo.rest.size === 0) break;
    const next = kept.filter(
      ([a, b]) => !(topo.rest.has(a) && topo.rest.has(b)),
    );
    if (next.length === kept.length) break; // a cycle of branches alone: nothing more to drop
    kept = next;
  }
  const skipped = virtual.length - kept.length;
  const onBranch = course
    ? net.branches.map((branch) => ({
        start: closestWithin(branch, course.start, opts.endTolM),
        end: closestWithin(branch, course.end, opts.endTolM),
      }))
    : [];

  // Best state per node, relaxed in topological order.
  const best = new Map<string, State>();
  const seed = (id: string): State => ({
    from: id,
    lengthM: 0,
    connectorM: 0,
    minHalfWidthM: Infinity,
    crossedReservoirs: [],
  });
  for (const n of startNodes(net))
    if (n.s <= opts.endTolM) best.set(n.id, seed(n.id));
  // A reservoir that starts at the course start feeds its outlets.
  const endNodes = new Set<string>();
  for (const r of net.reservoirs) {
    if (!r.sRange) continue;
    if (r.sRange[0] <= opts.endTolM)
      for (const o of r.outlets) best.set(o.node, seed(o.node));
    if (r.sRange[1] >= net.courseLengthM - opts.endTolM)
      for (const inlet of r.inlets) endNodes.add(inlet);
  }
  if (best.size === 0 && !onBranch.some((entry) => entry.start !== undefined))
    return fail("no start within the course start tolerance", skipped);

  const finish: { best?: { to: string; state: State } } = {};
  const considerEnd = (to: string, state: State) => {
    if (state.lengthM > 0 && (!finish.best || better(state, finish.best.state)))
      finish.best = { to, state };
  };
  const relax = (to: string, state: State) => {
    const old = best.get(to);
    if (!old || better(state, old)) best.set(to, state);
  };
  for (const id of topo.order) {
    const cur = best.get(id);
    for (const e of out.get(id) ?? []) {
      if ("reservoir" in e) {
        if (cur)
          relax(e.to, {
            ...cur,
            crossedReservoirs: [...cur.crossedReservoirs, e.reservoir],
          });
        continue;
      }
      const branch = net.branches[e.branch]!;
      const last = branch.lon.length - 1;
      const { start, end } = onBranch[e.branch] ?? {};
      if (cur) {
        if (end !== undefined) considerEnd(e.to, follow(cur, branch, 0, end));
        relax(e.to, follow(cur, branch, 0, last));
      }
      if (start !== undefined) {
        const entry = seed(id);
        if (end !== undefined && start < end)
          considerEnd(e.to, follow(entry, branch, start, end));
        relax(e.to, follow(entry, branch, start, last));
      }
    }
  }

  for (const n of net.nodes) {
    const isEnd =
      (n.kind === "sink" && n.s >= net.courseLengthM - opts.endTolM) ||
      endNodes.has(n.id);
    if (!isEnd) continue;
    const st = best.get(n.id);
    if (st) considerEnd(n.id, st);
  }
  const top = finish.best;
  if (!top)
    return fail("no path from the course start to a sink at its end", skipped);

  const { state } = top;
  const crossedReservoirM = Math.min(
    net.courseLengthM,
    unionLength(
      state.crossedReservoirs.flatMap((i) => {
        const range = net.reservoirs[i]!.sRange;
        return range ? [range] : [];
      }),
    ),
  );
  const path: LinkedPath = {
    from: state.from,
    to: top.to,
    lengthM: Math.round(state.lengthM * 10) / 10,
    crossedReservoirM: Math.round(crossedReservoirM * 10) / 10,
    connectorShare:
      state.lengthM > 0
        ? Math.round((state.connectorM / state.lengthM) * 1000) / 1000
        : 0,
    minHalfWidthM: Number.isFinite(state.minHalfWidthM)
      ? Math.round(state.minHalfWidthM * 10) / 10
      : 0,
    viaReservoirs: state.crossedReservoirs.length,
  };
  const notLinked = (reason: string): EndsLinkedResult => ({
    linked: false,
    path,
    reason,
    skippedReservoirEdges: skipped,
  });
  const inside = net.qa.insideWater;
  if (inside === null || inside < opts.minInsideWater)
    return notLinked(
      `insideWater ${inside ?? "null"} < ${opts.minInsideWater}`,
    );
  if (state.connectorM / state.lengthM > opts.maxConnectorShare)
    return notLinked(
      `connector share ${path.connectorShare} > ${opts.maxConnectorShare}`,
    );
  const minimumM = opts.minPathRatio * net.courseLengthM;
  if (state.lengthM < minimumM) {
    const crossed =
      crossedReservoirM > 0
        ? ` + ${path.crossedReservoirM} m crossed reservoirs`
        : "";
    return {
      ...notLinked(
        `path ${path.lengthM} m${crossed} < ${opts.minPathRatio} of the course (${net.courseLengthM} m)`,
      ),
      linkedWithReservoirCredit: state.lengthM + crossedReservoirM >= minimumM,
    };
  }
  return {
    linked: true,
    path,
    reason: null,
    skippedReservoirEdges: skipped,
  };
}
