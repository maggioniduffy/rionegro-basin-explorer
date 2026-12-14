import { describe, expect, it } from "vitest";
import { flowMaxZoom } from "@/lib/flow/imagery";
import { netIdForSection } from "@/lib/flow/data";
import { sourcesFor } from "@/lib/attributions";
import { snapshotAttribution } from "@/lib/map/snapshot";

const credit =
  "FUENTE: Instituto Geográfico Nacional de la República Argentina";
const description = "Aerial photos: IGN, dates not given by the service";

describe("IGN aerial photos", () => {
  it("caps flow for the active section, including a lake member, by region", () => {
    expect(flowMaxZoom("nqn", "limay-003")).toBe(17);
    expect(flowMaxZoom("nqn", "limay-102")).toBe(14.5);
    const lake = {
      region: "nqn",
      ids: [],
      reservoirSections: [],
      groups: { "lake-1": ["limay-015", "limay-016"] },
    };
    expect(netIdForSection(lake, "limay-015")).toBe(
      netIdForSection(lake, "limay-016"),
    );
    expect(lake.groups["lake-1"].map((id) => flowMaxZoom("nqn", id))).toEqual([
      17, 14.5,
    ]);
    expect(flowMaxZoom("cba", "limay-003")).toBe(14.5);
  });

  it("credits the aerial source only in nqn attributions and snapshots", () => {
    expect(sourcesFor("nqn", "Basin")).toContainEqual(
      expect.objectContaining({ id: "ignAerial", credit }),
    );
    expect(sourcesFor("cba", "Basin").some((s) => s.id === "ignAerial")).toBe(
      false,
    );
    expect(snapshotAttribution("EOX", "nqn", true, description)).toBe(
      `EOX | ${description} | ${credit}`,
    );
    const shown = `EOX | ${description} · ${credit}`;
    expect(snapshotAttribution(shown, "nqn", true, description)).toBe(shown);
    expect(snapshotAttribution("EOX", "nqn", false, description)).toBe("EOX");
    expect(snapshotAttribution("EOX", "cba", true, description)).toBe("EOX");
  });
});
