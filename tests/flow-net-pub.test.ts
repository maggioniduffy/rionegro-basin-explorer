import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { decodeNet, encodeNet, maxDecodeErrorM } from "@/lib/flow/net-pub";
import { flowNetPubSchema } from "@/lib/flow/net-pub-schema";
import type { FlowNet } from "@/lib/flow/net-schema";
import { publishFlowNets } from "../pipeline/steps/flow-net-publish";

const paths = vi.hoisted(() => ({ root: "" }));
vi.mock("../pipeline/lib/paths", async () => {
  const { join } = await import("node:path");
  return {
    get ROOT() {
      return paths.root;
    },
    REGION_ID: "nqn",
    regionFile: (name: string) => join(paths.root, "regions/nqn", name),
    workPath: (...parts: string[]) =>
      join(paths.root, "data/work/nqn", ...parts),
    rel: (file: string) => file,
  };
});

const node = (
  id: string,
  lon: number,
  lat: number,
  kind: FlowNet["nodes"][number]["kind"],
  reservoir: string | null = null,
): FlowNet["nodes"][number] => ({ id, lon, lat, s: 0, kind, reservoir });
const branch = (
  id: string,
  from: string,
  to: string,
  lon: number[],
  lat: number[],
  share: number,
): FlowNet["branches"][number] => ({
  id,
  from,
  to,
  kind: "channel",
  lon,
  lat,
  halfWidthM: lon.map(() => 41.6),
  lengthM: 100,
  meanWidthM: 80,
  capacity: 1,
  share,
  flux: share,
  orient: "course",
  narrow: false,
  s: [0, 100],
});

it.each(["absent", "accepted", "rejected"] as const)(
  "publishes a manifest when the lake candidate is %s",
  async (lakeCandidate) => {
    paths.root = await mkdtemp(path.join(tmpdir(), "flow-net-pub-"));
    try {
      const put = async (file: string, data: unknown) => {
        const target = path.join(paths.root, file);
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, JSON.stringify(data));
      };
      const get = async (file: string) =>
        JSON.parse(await readFile(path.join(paths.root, file), "utf8"));
      const members = ["limay-001", "limay-002"];
      const lakeId = "lake-9";
      const ids =
        lakeCandidate === "absent" ? [members[0]!] : [lakeId, ...members];
      await put("regions/nqn/flow-water.config.json", {
        lakes: [{ id: lakeId, hylakId: 9, sections: "limay-001..limay-002" }],
      });
      await put("regions/nqn/flow-net-publish.config.json", {
        shareTol: 0.01,
        minReservoirCoverage: 0.9,
        maxTotalBytes: 10000,
        endsLinked: {
          endTolM: 150,
          minInsideWater: 0.95,
          maxConnectorShare: 0.1,
          minPathRatio: 0.5,
        },
      });
      await put("public/flow/nqn/index.json", {
        region: "nqn",
        rivers: [
          {
            slug: "limay",
            name: "Limay",
            sections: members.map((id, index) => ({
              id,
              index,
              bbox: net.bbox,
              mid: [-68.2, -38.99],
              flowable: false,
              reason: "reservoir",
            })),
          },
        ],
      });
      await put("data/work/nqn/flow-water/report.json", {
        sections: Object.fromEntries(
          ids.map((id) => [id, { inputsHash: "hash" }]),
        ),
      });
      for (const id of ids)
        await put(`data/work/nqn/flow-water/out/${id}.net.json`, {
          ...net,
          id,
          qa: {
            ...net.qa,
            cycles: id === lakeId && lakeCandidate === "rejected" ? 1 : 0,
          },
          source: {
            ...net.source,
            attribution:
              "Contains modified Copernicus Sentinel data, Copernicus WorldDEM-30",
          },
          reservoirs: net.reservoirs.map((reservoir) => ({
            ...reservoir,
            sRange: [0, net.courseLengthM],
          })),
        });

      const memberFile = `public/flow/nqn/${members[0]}.net.json`;
      await put(memberFile, { stale: true });
      await publishFlowNets();
      const lakePublished = lakeCandidate === "accepted";
      const memberIds = lakeCandidate === "absent" ? [members[0]] : members;
      expect(await get("public/flow/nqn/nets.json")).toEqual({
        region: "nqn",
        ids: lakePublished ? [lakeId] : memberIds,
        reservoirSections: lakePublished ? [] : memberIds,
        ...(lakePublished ? { groups: { [lakeId]: members } } : {}),
      });
      if (lakePublished) {
        for (const member of members)
          await expect(
            get(`public/flow/nqn/${member}.net.json`),
          ).rejects.toMatchObject({ code: "ENOENT" });
        const published = await get(`public/flow/nqn/${lakeId}.net.json`);
        expect(published.reservoirs[0].driftFrom).toBe("ports");
        const report = await get("data/work/nqn/flow-net-publish/report.json");
        expect(report.perSection).toEqual([
          expect.objectContaining({ id: lakeId, coverageBy: "reservoirs" }),
        ]);
      } else {
        expect(await get(memberFile)).toMatchObject({ id: members[0] });
      }
    } finally {
      await rm(paths.root, { recursive: true, force: true });
    }
  },
);

const net: FlowNet = {
  schema: "flow-net/1",
  id: "limay-001",
  region: "nqn",
  bbox: [-68.2, -38.99, -68.1, -38.95],
  source: {
    imagery: "x",
    scenes: [],
    dates: ["2024-01-01", "2024-02-01"],
    dem: "x",
    attribution: "attr",
  },
  model: { shares: "illustrative", capacityExponent: 1 },
  courseLengthM: 4000.4,
  nodes: [
    node("a", -68.2, -38.99, "source"),
    node("b", -68.17, -38.97, "split"),
    node("c", -68.12, -38.96, "port", "r1"),
    node("d", -68.1, -38.95, "sink"),
  ],
  branches: [
    branch(
      "1",
      "a",
      "b",
      [-68.2, -68.185, -68.17],
      [-38.99, -38.98, -38.97],
      1,
    ),
    branch("2", "b", "c", [-68.17, -68.12], [-38.97, -38.96], 0.6),
    branch("3", "b", "d", [-68.17, -68.1], [-38.97, -38.95], 0.4),
  ],
  reservoirs: [
    {
      id: "r1",
      rings: [
        [
          [-68.13, -38.965],
          [-68.11, -38.965],
          [-68.11, -38.955],
          [-68.13, -38.965],
        ],
      ],
      areaKm2: 1.5,
      inlets: ["b"],
      outlets: [{ node: "c", share: 1, flux: null }],
      drift: [1, 0],
      driftFrom: "ports",
      sRange: [0, 10],
    },
  ],
  qa: {
    courseCoverage: 1,
    wetCourseCoverage: 1,
    courseInWater: 1,
    insideWater: null,
    f1InsideWater: null,
    cycles: 0,
    connectors: 0,
    parallelArms: 0,
    lakeIoU: null,
  },
};

describe("flow-net-pub/1", () => {
  it("round-trips within 1 m and keeps references", () => {
    const pub = flowNetPubSchema.parse(encodeNet(net));
    const dec = decodeNet(pub);
    expect(maxDecodeErrorM(net, dec)).toBeLessThan(1);
    expect(dec.branches.map((b) => [b.from, b.to])).toEqual([
      [0, 1],
      [1, 2],
      [1, 3],
    ]);
    expect(dec.nodes.reservoir).toEqual([-1, -1, 0, -1]);
    expect(dec.reservoirs[0]!.inlets).toEqual([1]);
    expect(dec.reservoirs[0]!.outlets).toEqual([[2, 1, null]]);
    expect(dec.branches[0]!.halfWidthM).toEqual([42, 42, 42]);
    expect(dec.branches[1]!.share).toBe(0.6);
    expect(dec.reservoirs[0]!.rings[0]!.lon).toHaveLength(4);
  });
});
