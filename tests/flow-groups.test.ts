import { describe, expect, it } from "vitest";
import { netIdForSection, netsManifestSchema } from "@/lib/flow/data";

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
