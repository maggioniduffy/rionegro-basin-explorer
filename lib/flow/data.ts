"use client";

import { useEffect, useState } from "react";
import { useRegion } from "@/components/RegionProvider";
import { FLOW_VERSIONS } from "@/lib/map/config";
import { PAUSED_FLOW_RIVERS, type RegionId } from "@/regions";
import { z } from "zod";
import { flowNetPubSchema, type FlowNetPub } from "./net-pub-schema";
import {
  flowIndexSchema,
  flowSectionSchema,
  isFlowNetId,
  LAKE_NET_ID,
  parseSectionId,
  type FlowIndex,
  type FlowSection,
} from "./schema";

/**
 * Versioned URLs of a region's flow files (public/flow/<region>/, hashed in next.config.ts like
 * the tiles), or null when the region has none: no flow mode, and no request for another
 * region's files.
 */
export function flowPaths(region: RegionId, versions = FLOW_VERSIONS) {
  const version = versions[region];
  if (!version) return null;
  const base = `/flow/${region}/${version}`;
  return {
    index: `${base}/index.json`,
    section: (id: string) => `${base}/${id}.json`,
    nets: `${base}/nets.json`,
    net: (id: string) => `${base}/${id}.net.json`,
  };
}

/** public/flow/<region>/nets.json: published nets and their reservoir section membership. */
export const netsManifestSchema = z.strictObject({
  region: z.string().min(1),
  ids: z.array(z.string()),
  reservoirSections: z.array(z.string()),
  groups: z
    .record(z.string().regex(LAKE_NET_ID), z.array(flowSectionSchema.shape.id))
    .optional(),
});
export type FlowNets = z.infer<typeof netsManifestSchema>;

const noNets = (region: RegionId): FlowNets => ({
  region,
  ids: [],
  reservoirSections: [],
});

/** A lake group takes precedence over any individually published section net. */
export function netIdForSection(
  nets: FlowNets,
  sectionId: string,
): string | null {
  for (const [netId, members] of Object.entries(nets.groups ?? {})) {
    if (members.includes(sectionId)) return netId;
  }
  return nets.ids.includes(sectionId) ? sectionId : null;
}

/**
 * Whether the flow view offers a section: flowable in the index, or a reservoir section the
 * nets manifest lists (those animate on their net and drift). The single place that decides.
 */
export function isSectionFlowable(
  entry: { id: string; flowable: boolean },
  nets: FlowNets,
): boolean {
  if (entry.flowable || nets.reservoirSections.includes(entry.id)) return true;
  const netId = netIdForSection(nets, entry.id);
  return netId !== null && netId !== entry.id;
}

const indexes = new Map<RegionId, Promise<FlowIndex | null>>();
const sections = new Map<string, Promise<FlowSection | null>>();
// Resolved values, for code that cannot wait (map click handlers).
const loadedIndexes = new Map<RegionId, FlowIndex>();
const loadedSections = new Map<string, FlowSection>();
const netsManifests = new Map<RegionId, Promise<FlowNets>>();
const loadedNetsManifests = new Map<RegionId, FlowNets>();
const nets = new Map<string, Promise<FlowNetPub | null>>();
const loadedNets = new Map<string, FlowNetPub>();

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.json();
}

/**
 * The region's nets manifest. A missing nets.json (404) or a region with no flow data means
 * "no nets" (empty manifest), not an error; any other failure logs, also gives the empty
 * manifest, and is retried on the next call.
 */
export function loadNets(region: RegionId): Promise<FlowNets> {
  const paths = flowPaths(region);
  if (!paths) return Promise.resolve(noNets(region));
  let p = netsManifests.get(region);
  if (!p) {
    p = fetch(paths.nets)
      .then(async (res) => {
        if (res.status === 404) return noNets(region);
        if (!res.ok) throw new Error(`${paths.nets}: ${res.status}`);
        const parsed = netsManifestSchema.safeParse(await res.json());
        if (!parsed.success || parsed.data.region !== region)
          throw new Error("flow nets manifest: unexpected shape");
        return parsed.data;
      })
      .then((manifest) => {
        loadedNetsManifests.set(region, manifest);
        return manifest;
      })
      .catch((err: unknown) => {
        console.error(err);
        netsManifests.delete(region);
        return noNets(region);
      });
    netsManifests.set(region, p);
  }
  return p;
}

/** One published net, cached by net id so all members share one request and result. */
export function loadNet(
  region: RegionId,
  netId: string,
): Promise<FlowNetPub | null> {
  const paths = flowPaths(region);
  if (!paths || !isFlowNetId(netId)) return Promise.resolve(null);
  const key = `${region}/${netId}`;
  let p = nets.get(key);
  if (!p) {
    p = fetchJson(paths.net(netId))
      .then((raw) => {
        const parsed = flowNetPubSchema.safeParse(raw);
        if (!parsed.success || parsed.data.region !== region)
          throw new Error(`flow net ${netId}: bad shape`);
        loadedNets.set(key, parsed.data);
        return parsed.data;
      })
      .catch((err: unknown) => {
        console.error(err);
        nets.delete(key);
        return null;
      });
    nets.set(key, p);
  }
  return p;
}

/** The section's net if both the manifest and the resolved net have loaded. */
export function peekNet(region: RegionId, sectionId: string) {
  const manifest = loadedNetsManifests.get(region);
  const netId = manifest && netIdForSection(manifest, sectionId);
  return netId ? loadedNets.get(`${region}/${netId}`) : undefined;
}

/**
 * The region's section index; null if the region has no flow data or it can't be loaded.
 * `flowable` is already merged with the nets manifest (isSectionFlowable), so every reader
 * (buttons, nearest section, switching, panels) agrees; reservoir sections read as flowable
 * with no reason.
 */
export function loadFlowIndex(region: RegionId): Promise<FlowIndex | null> {
  const paths = flowPaths(region);
  if (!paths) return Promise.resolve(null);
  let p = indexes.get(region);
  if (!p) {
    p = Promise.all([fetchJson(paths.index), loadNets(region)])
      .then(([raw, manifest]) => {
        const parsed = flowIndexSchema.safeParse(raw);
        if (!parsed.success) throw new Error("flow index: unexpected shape");
        const paused = PAUSED_FLOW_RIVERS[region] ?? [];
        const merged: FlowIndex = {
          ...parsed.data,
          rivers: parsed.data.rivers
            .filter((r) => !paused.includes(r.slug))
            .map((r) => ({
              ...r,
              sections: r.sections.map((s) =>
                !s.flowable && isSectionFlowable(s, manifest)
                  ? { ...s, flowable: true, reason: null }
                  : s,
              ),
            })),
        };
        loadedIndexes.set(region, merged);
        return merged;
      })
      .catch((err: unknown) => {
        console.error(err);
        indexes.delete(region); // allow a retry
        return null;
      });
    indexes.set(region, p);
  }
  return p;
}

/** The index if it has already loaded. */
export const peekFlowIndex = (region: RegionId) => loadedIndexes.get(region);

/** One section file; null for an id that isn't a section id, or on a failed load. */
export function loadSection(
  region: RegionId,
  id: string,
): Promise<FlowSection | null> {
  const paths = flowPaths(region);
  if (!paths || !parseSectionId(id)) return Promise.resolve(null);
  const key = `${region}/${id}`;
  let p = sections.get(key);
  if (!p) {
    p = fetchJson(paths.section(id))
      .then((raw) => {
        const parsed = flowSectionSchema.safeParse(raw);
        if (!parsed.success) throw new Error(`flow section ${id}: bad shape`);
        loadedSections.set(key, parsed.data);
        return parsed.data;
      })
      .catch((err: unknown) => {
        console.error(err);
        sections.delete(key);
        return null;
      });
    sections.set(key, p);
  }
  return p;
}

/** The section if it has already loaded. */
export const peekSection = (region: RegionId, id: string) =>
  loadedSections.get(`${region}/${id}`);

/** The current region's flow index: null until it loads, and for a region with no flow data. */
export function useFlowIndex(): FlowIndex | null {
  const region = useRegion();
  const [loaded, setLoaded] = useState<{
    region: RegionId;
    index: FlowIndex | null;
  } | null>(null);
  useEffect(() => {
    let alive = true;
    void loadFlowIndex(region).then((index) => {
      if (alive) setLoaded({ region, index });
    });
    return () => {
      alive = false;
    };
  }, [region]);
  return loaded?.region === region ? loaded.index : null;
}
