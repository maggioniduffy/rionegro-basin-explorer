import type { RegionId } from "@/regions";
import nqnCoverage from "@/regions/nqn/imagery-coverage.json";
import { FLOW_MAXZOOM } from "./config";

const coveredSections = new Set(nqnCoverage.coveredSections);

export function hasFlowAerialPhotos(region: RegionId, sectionId: string) {
  return region === "nqn" && coveredSections.has(sectionId);
}

/** Use the displayed section ID, including when it shares a lake net with its neighbours. */
export function flowMaxZoom(region: RegionId, sectionId: string) {
  return hasFlowAerialPhotos(region, sectionId) ? 17 : FLOW_MAXZOOM;
}
