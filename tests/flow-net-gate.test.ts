import { describe, expect, it } from "vitest";
import type { FlowNet } from "@/lib/flow/net-schema";
import { endsLinked } from "@/pipeline/lib/net-gate";

const opts = {
  endTolM: 150,
  minInsideWater: 0.95,
  maxConnectorShare: 0.1,
  minPathRatio: 0.5,
};

// 1 degree of latitude is about 111.2 km; nodes sit on a meridian so s is easy to set.
const LAT0 = -40;
const dLat = (m: number) => m / 111_195;

type Arm = {
  id: string;
  from: string;
  to: string;
  kind?: "channel" | "connector";
  half?: number;
  lenM: number;
};

function build(
  nodes: [string, number, "source" | "sink" | "split" | "join"][],
  arms: Arm[],
  inside: number | null = 0.99,
): FlowNet {
  const pos = new Map(nodes.map(([id, s]) => [id, s]));
  return {
    schema: "flow-net/1",
    id: "t",
    region: "nqn",
    bbox: [-70, -41, -69, -40],
    source: {
      imagery: "",
      scenes: [],
      dates: ["", ""],
      dem: "",
      attribution: "",
    },
    model: { shares: "illustrative", capacityExponent: 1 },
    courseLengthM: 10_000,
    nodes: nodes.map(([id, s, kind]) => ({
      id,
      lon: -70,
      lat: LAT0 + dLat(s),
      s,
      kind,
      reservoir: null,
    })),
    branches: arms.map((a) => {
      const s0 = pos.get(a.from)!;
      return {
        id: a.id,
        from: a.from,
        to: a.to,
        kind: a.kind ?? "channel",
        lon: [-70, -70],
        lat: [LAT0 + dLat(s0), LAT0 + dLat(s0 + a.lenM)],
        halfWidthM: [a.half ?? 50, a.half ?? 50],
        lengthM: a.lenM,
        meanWidthM: 100,
        capacity: 1,
        share: 1,
        flux: null,
        orient: "course",
        narrow: false,
        s: [s0, s0 + a.lenM],
      };
    }),
    reservoirs: [],
    qa: {
      courseCoverage: 1,
      wetCourseCoverage: 0.4,
      courseInWater: 0.5,
      insideWater: inside,
      f1InsideWater: null,
      cycles: 0,
      connectors: 0,
      parallelArms: 0,
      lakeIoU: null,
    },
  };
}

const nodes: [string, number, "source" | "sink" | "split" | "join"][] = [
  ["a", 0, "source"],
  ["b", 10_000, "sink"],
  ["m", 5_000, "split"],
];

const course = {
  start: [-70, LAT0] as const,
  end: [-70, LAT0 + dLat(10_000)] as const,
};

function singleBranch(s: [number, number], geometryM: [number, number]) {
  const net = build(
    [
      ["a", s[0], "source"],
      ["b", s[1], "sink"],
    ],
    [
      {
        id: "arm",
        from: "a",
        to: "b",
        lenM: Math.abs(geometryM[1] - geometryM[0]),
      },
    ],
  );
  net.branches[0]!.lat = geometryM.map((m) => LAT0 + dLat(m));
  net.nodes.forEach((node, i) => {
    node.lat = net.branches[0]!.lat[i]!;
  });
  return net;
}

function reservoir(
  id: string,
  sRange: [number, number] | null,
  inlet: string,
  outlet: string,
): FlowNet["reservoirs"][number] {
  return {
    id,
    rings: [],
    areaKm2: 1,
    inlets: [inlet],
    outlets: [{ node: outlet, share: 1, flux: null }],
    drift: [1, 0],
    driftFrom: "course",
    sRange,
  };
}

describe("endsLinked", () => {
  it("credits only the union of lake ranges crossed by the linked river path", () => {
    const net = build(
      [
        ["a", 0, "source"],
        ["i1", 1_000, "join"],
        ["o1", 3_000, "source"],
        ["i2", 3_500, "join"],
        ["o2", 8_000, "source"],
        ["i3", 8_500, "join"],
        ["o3", 9_000, "source"],
        ["b", 10_000, "sink"],
      ],
      [
        { id: "u", from: "a", to: "i1", lenM: 1_000 },
        { id: "m1", from: "o1", to: "i2", lenM: 500 },
        { id: "m2", from: "o2", to: "i3", lenM: 500 },
        { id: "d", from: "o3", to: "b", lenM: 1_000 },
      ],
    );
    net.reservoirs = [
      reservoir("r1", [1_000, 4_000], "i1", "o1"),
      reservoir("r2", [3_500, 8_000], "i2", "o2"),
      reservoir("r3", null, "i3", "o3"),
    ];
    const result = endsLinked(net, { ...opts, minPathRatio: 1 });
    expect(result.linked).toBe(true);
    expect(result.path).toMatchObject({
      lengthM: 3_000,
      crossedReservoirM: 7_000,
      viaReservoirs: 3,
      connectorShare: 0,
    });
  });

  it("gives no length credit for a lake outside the chosen path", () => {
    const net = singleBranch([0, 10_000], [0, 3_000]);
    net.nodes.push(
      { ...net.nodes[0]!, id: "in", kind: "port", s: 1_000 },
      { ...net.nodes[0]!, id: "out", kind: "port", s: 8_000 },
    );
    net.reservoirs = [reservoir("off-path", [1_000, 8_000], "in", "out")];
    const result = endsLinked(net, opts);
    expect(result.linked).toBe(false);
    expect(result.path).toMatchObject({ lengthM: 3_000, crossedReservoirM: 0 });
  });

  it("still rejects a too-short river path with no lake", () => {
    const result = endsLinked(singleBranch([0, 10_000], [0, 3_000]), opts);
    expect(result.linked).toBe(false);
    expect(result.reason).toBe("path 3000 m < 0.5 of the course (10000 m)");
    expect(result.path).toMatchObject({ lengthM: 3_000, crossedReservoirM: 0 });
  });

  it("starts partway along a branch when the source projects past the start tolerance", () => {
    const net = singleBranch([616, 10_000], [-2_000, 10_000]);
    const result = endsLinked(net, opts, course);
    expect(result.linked).toBe(true);
    expect(result.path?.lengthM).toBeCloseTo(10_000);
  });

  it("ends partway along a branch when the sink projects before the end tolerance", () => {
    const net = singleBranch([0, 9_000], [0, 12_000]);
    const result = endsLinked(net, opts, course);
    expect(result.linked).toBe(true);
    expect(result.path?.lengthM).toBeCloseTo(10_000);
  });

  it("rejects a path whose branches never reach the start tolerance", () => {
    const net = singleBranch([600, 10_000], [600, 10_000]);
    const result = endsLinked(net, opts, course);
    expect(result.linked).toBe(false);
    expect(result.reason).toBe("no start within the course start tolerance");
  });

  it("rejects a single branch flowing from the course end to the start", () => {
    const net = singleBranch([10_000, 0], [12_000, -2_000]);
    expect(endsLinked(net, opts, course).linked).toBe(false);
  });

  it("passes a linked main arm and picks the wider of two parallel arms", () => {
    const n = build(nodes, [
      { id: "n1", from: "a", to: "b", half: 20, lenM: 10_000 },
      { id: "s1", from: "a", to: "m", half: 80, lenM: 5_000 },
      { id: "s2", from: "m", to: "b", half: 60, lenM: 5_000 },
    ]);
    const r = endsLinked(n, opts);
    expect(r.linked).toBe(true);
    expect(r.path?.minHalfWidthM).toBe(60);
    expect(r.path?.connectorShare).toBe(0);
  });

  it("fails when the path stops short of the downstream end", () => {
    const n = build(nodes, [{ id: "s1", from: "a", to: "m", lenM: 5_000 }]);
    expect(endsLinked(n, opts).linked).toBe(false);
  });

  it("fails when the path is mostly connectors", () => {
    const n = build(nodes, [
      { id: "c", from: "a", to: "b", kind: "connector", lenM: 10_000 },
    ]);
    const r = endsLinked(n, opts);
    expect(r.linked).toBe(false);
    expect(r.reason).toMatch(/connector/);
  });

  it("fails when insideWater is low or null", () => {
    const arms: Arm[] = [{ id: "n1", from: "a", to: "b", lenM: 10_000 }];
    expect(endsLinked(build(nodes, arms, 0.5), opts).linked).toBe(false);
    expect(endsLinked(build(nodes, arms, null), opts).linked).toBe(false);
  });

  it("crosses a reservoir from an inlet to an outlet", () => {
    const ns: [string, number, "source" | "sink" | "split" | "join"][] = [
      ["a", 0, "source"],
      ["in", 4_000, "join"],
      ["out", 6_000, "source"],
      ["b", 10_000, "sink"],
    ];
    const n = build(ns, [
      { id: "u", from: "a", to: "in", lenM: 4_000 },
      { id: "d", from: "out", to: "b", lenM: 4_000 },
    ]);
    n.reservoirs = [
      {
        id: "r1",
        rings: [],
        areaKm2: 1,
        inlets: ["in"],
        outlets: [{ node: "out", share: 1, flux: null }],
        drift: [1, 0],
        driftFrom: "course",
        sRange: [4_000, 6_000],
      },
    ];
    const r = endsLinked(n, opts);
    expect(r.linked).toBe(true);
    expect(r.path?.from).toBe("a");
    expect(r.path?.to).toBe("b");
    expect(r.path?.viaReservoirs).toBe(1);
    expect(r.skippedReservoirEdges).toBe(0);
    // Without the reservoir the path stops at "in".
    expect(endsLinked({ ...n, reservoirs: [] }, opts).linked).toBe(false);
  });

  it("ends the path at a reservoir that reaches the end of the course", () => {
    const ns: [string, number, "source" | "sink" | "split" | "join"][] = [
      ["a", 0, "source"],
      ["in", 6_000, "join"],
      ["out", 9_900, "source"],
    ];
    const n = build(ns, [{ id: "u", from: "a", to: "in", lenM: 6_000 }]);
    n.reservoirs = [
      {
        id: "r1",
        rings: [],
        areaKm2: 1,
        inlets: ["in"],
        outlets: [{ node: "out", share: 1, flux: null }],
        drift: [1, 0],
        driftFrom: "course",
        sRange: [6_000, 10_000],
      },
    ];
    const r = endsLinked(n, opts);
    expect(r.linked).toBe(true);
    expect(r.path?.to).toBe("in");
    expect(r.path?.viaReservoirs).toBe(0);
  });
});
