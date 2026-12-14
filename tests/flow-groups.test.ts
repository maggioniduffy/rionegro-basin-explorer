import { describe, expect, it, vi } from "vitest";
import {
  loadFlowIndex,
  netIdForSection,
  netsManifestSchema,
} from "@/lib/flow/data";
import type { FlowIndex } from "@/lib/flow/schema";

vi.mock("@/lib/map/config", () => ({
  FLOW_VERSIONS: { nqn: "test", cba: "test" },
}));

const legacyManifest = {
  region: "nqn",
  ids: ["limay-007", "limay-076"],
  reservoirSections: ["limay-076"],
};

const manifest = {
  ...legacyManifest,
  groups: { "lake-981": ["limay-076", "limay-077"] },
};

describe("flow net manifest", () => {
  it("maps every group member to its lake net, even with a section net", () => {
    const parsed = netsManifestSchema.parse(manifest);
    expect(netIdForSection(parsed, "limay-076")).toBe("lake-981");
    expect(netIdForSection(parsed, "limay-077")).toBe("lake-981");
  });

  it("maps a section with its own net to itself", () => {
    expect(netIdForSection(manifest, "limay-007")).toBe("limay-007");
  });

  it("returns null for a section without a group or a net", () => {
    expect(netIdForSection(manifest, "limay-008")).toBeNull();
  });

  it("parses a legacy manifest without groups", () => {
    const parsed = netsManifestSchema.parse(legacyManifest);
    expect(parsed).toEqual(legacyManifest);
    expect(netIdForSection(parsed, "limay-076")).toBe("limay-076");
  });
});

it("omits only the paused rivers from a region's flow index", async () => {
  const rivers: FlowIndex["rivers"] = [
    "limay",
    "neuquen",
    "negro",
    "collon-cura",
  ].map((slug) => ({
    slug,
    name: slug,
    sections: [
      {
        id: `${slug}-001`,
        index: 1,
        bbox: [-71, -40, -70, -39],
        mid: [-70.5, -39.5],
        flowable: true,
        reason: null,
      },
    ],
  }));

  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const region = url.split("/")[2];
      return url.endsWith("/nets.json")
        ? Response.json({ region, ids: [], reservoirSections: [] })
        : Response.json({ region, rivers });
    }),
  );
  try {
    expect(await loadFlowIndex("nqn")).toEqual({
      region: "nqn",
      rivers: [rivers[0], rivers[3]],
    });
    expect(await loadFlowIndex("cba")).toEqual({ region: "cba", rivers });
  } finally {
    vi.unstubAllGlobals();
  }
});
