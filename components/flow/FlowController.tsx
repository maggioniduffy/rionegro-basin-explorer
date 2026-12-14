"use client";

import type { Map as MapLibreMap, MapMovementEvent } from "maplibre-gl";
import { useEffect, useRef } from "react";
import { useRegion } from "@/components/RegionProvider";
import { FLOW_MIN_ZOOM, RESERVOIR_FLOW_MIN_ZOOM } from "@/lib/flow/config";
import {
  flowPaths,
  loadFlowIndex,
  loadNet,
  loadNets,
  loadSection,
  netIdForSection,
  peekFlowIndex,
  peekSection,
} from "@/lib/flow/data";
import { buildTrack, lngLatToMercator, type Track } from "@/lib/flow/geometry";
import { flowMaxZoom } from "@/lib/flow/imagery";
import {
  createFlowLayer,
  FLOW_BEFORE_ID,
  FLOW_LAYER_ID,
  type FlowController as FlowLayerController,
} from "@/lib/flow/layer";
import type { FlowNetPub } from "@/lib/flow/net-pub-schema";
import { distanceToTrackM, findSection } from "@/lib/flow/pick";
import type { FlowSection } from "@/lib/flow/schema";
import { mapMaxZoom } from "@/lib/map/config";
import { useMapStore } from "@/lib/store";
import { useReducedMotion } from "@/lib/use-reduced-motion";

/** Same padding the selection fits use: clear of the left controls and the right panel. */
export type FlowFitPadding = () => {
  top: number;
  bottom: number;
  left: number;
  right: number;
};

/**
 * Owns the flow layer's life on the main map: adds it once the style has loaded, keeps it in
 * step with the store (section, playing, speed), fits the camera on entering, restores the max
 * zoom on exit, and switches to the adjacent section when the view is panned onto it.
 * Renders nothing. A region with no flow data attaches nothing.
 */
export function FlowController({
  map,
  padding,
}: {
  map: MapLibreMap | null;
  padding: FlowFitPadding;
}) {
  const region = useRegion();
  const reduced = useReducedMotion();
  const reducedRef = useRef(reduced);
  const controllerRef = useRef<FlowLayerController | null>(null);
  const paddingRef = useRef(padding);
  useEffect(() => {
    reducedRef.current = reduced;
    controllerRef.current?.setDensity(
      reduced ? 1 : useMapStore.getState().flowDensity,
    );
  }, [reduced]);
  useEffect(() => {
    paddingRef.current = padding;
  }, [padding]);

  useEffect(() => {
    if (!map || !flowPaths(region)) return;
    const { layer, controller } = createFlowLayer();
    controllerRef.current = controller;
    controller.setDensity(
      reducedRef.current ? 1 : useMapStore.getState().flowDensity,
    );
    map.addLayer(layer, FLOW_BEFORE_ID);

    let current: {
      section: FlowSection;
      center: [number, number];
      groupNet: FlowNetPub | null;
      groupMembers: readonly string[];
    } | null = null;
    const minZoom = () =>
      current?.groupNet ? RESERVOIR_FLOW_MIN_ZOOM : FLOW_MIN_ZOOM;
    // Latest request wins; a slow load of an earlier section is dropped.
    let token = 0;
    let panToken = 0;
    let cameraFrame = 0;
    const tracks = new Map<string, Track>();
    const trackOf = (section: FlowSection) => {
      let t = tracks.get(section.id);
      if (!t) {
        t = buildTrack(section);
        tracks.set(section.id, t);
      }
      return t;
    };

    const scheduleCamera = () => {
      if (cameraFrame) return;
      cameraFrame = requestAnimationFrame(() => {
        cameraFrame = 0;
        if (map.isMoving()) return;
        const { flowSection, flowFitPending } = useMapStore.getState();
        if (flowSection && current?.section.id !== flowSection) return;
        const cap = flowSection
          ? flowMaxZoom(region, flowSection)
          : mapMaxZoom(region);
        const mustZoomOut = map.getZoom() > cap + 1e-6;
        // Setting MapLibre's max zoom above the current camera is safe. Lowering it
        // further would jump the camera, so first ease it down and install the cap at rest.
        if (!mustZoomOut && map.getMaxZoom() !== cap) map.setMaxZoom(cap);
        if (flowFitPending && current) {
          useMapStore.setState({ flowFitPending: false });
          const padding = paddingRef.current();
          if (mustZoomOut) {
            map.easeTo(
              {
                center: current.center,
                offset: [
                  (padding.left - padding.right) / 2,
                  (padding.top - padding.bottom) / 2,
                ],
                zoom: cap,
                duration: 800,
              },
              { flowCamera: true },
            );
          } else {
            map.fitBounds(
              current.groupNet?.bbox ?? current.section.bbox,
              { padding, maxZoom: cap, duration: 800 },
              { flowCamera: true },
            );
          }
        } else if (mustZoomOut) {
          map.easeTo({ zoom: cap, duration: 450 }, { flowCamera: true });
        }
      });
    };

    const show = async (id: string | null) => {
      const mine = ++token;
      if (!id) {
        current = null;
        controller.setSection(null);
        scheduleCamera();
        return;
      }
      const index = await loadFlowIndex(region);
      if (mine !== token) return;
      // An id the index doesn't know, or one that can't be shown, is dropped (URL included).
      const entry = index && findSection(index, id)?.section;
      if (!entry?.flowable) {
        useMapStore.getState().exitFlow();
        return;
      }
      // The index's flowable already counts the nets manifest's reservoir sections, which the
      // section file itself marks as not flowable.
      const manifest = await loadNets(region);
      const netId = netIdForSection(manifest, id);
      const [section, net] = await Promise.all([
        loadSection(region, id),
        // A failed net load logs (in loadNet); flowable sections fall back to the F1 track.
        netId ? loadNet(region, netId) : null,
      ]);
      if (mine !== token) return;
      // Only a section flowable on its own may fall back to the F1 track; a reservoir section
      // without its net has nothing to show.
      if (!section || (!section.flowable && !net)) {
        useMapStore.getState().exitFlow();
        return;
      }
      const groupNet = netId !== id ? net : null;
      const keepParticles = groupNet && groupNet === current?.groupNet;
      current = {
        section,
        center: entry.mid,
        groupNet,
        groupMembers: groupNet ? (manifest.groups?.[groupNet.id] ?? []) : [],
      };
      if (!keepParticles) controller.setSection(section, net, minZoom());
      scheduleCamera();
      onZoom();
      // The neighbours are what a pan can switch to; have them ready.
      for (const n of [section.prev, section.next]) {
        if (!n) continue;
        void loadSection(region, n);
        const neighborNetId = netIdForSection(manifest, n);
        if (neighborNetId) void loadNet(region, neighborNetId);
      }
    };

    const onMoveEnd = (event: MapMovementEvent) => {
      const pan = ++panToken;
      scheduleCamera();
      if ("flowCamera" in event || !current || map.getZoom() < minZoom())
        return;
      const { section, groupMembers } = current;
      if (useMapStore.getState().flowSection !== section.id) return;
      const sectionRequest = token;
      const { lng, lat } = map.getCenter();
      const [mx, my] = lngLatToMercator(lng, lat);
      const distance = (section: FlowSection) => {
        const track = trackOf(section);
        return distanceToTrackM(track, mx - track.originX, my - track.originY);
      };
      const index = peekFlowIndex(region);
      const flowableNeighbors = (from: FlowSection) =>
        [from.prev, from.next].filter(
          (id): id is string =>
            !!id && !!index && !!findSection(index, id)?.section.flowable,
        );
      const step = (from: FlowSection, neighbors: string[]) => {
        let best = from;
        let bestD = distance(from);
        for (const id of neighbors) {
          const other = peekSection(region, id);
          if (!other) continue;
          const d = distance(other);
          if (d < bestD) {
            best = other;
            bestD = d;
          }
        }
        return best;
      };
      const select = (best: FlowSection) => {
        if (best !== section)
          useMapStore.getState().enterFlow(best.id, { fit: false });
      };
      // In a lake group, keep walking until the closest member or exit is known.
      // Other sections take one step. A slow neighbour load must not lose the pan.
      const followPan = async () => {
        let best = section;
        for (;;) {
          const neighbors = flowableNeighbors(best);
          const missing = neighbors.filter((id) => !peekSection(region, id));
          if (missing.length) {
            await Promise.all(missing.map((id) => loadSection(region, id)));
            if (
              pan !== panToken ||
              sectionRequest !== token ||
              map.isMoving() ||
              map.getZoom() < minZoom()
            )
              return;
            const centre = map.getCenter();
            if (centre.lng !== lng || centre.lat !== lat) return;
          }
          const next = step(best, neighbors);
          if (next === best || !groupMembers.includes(next.id)) {
            select(next);
            return;
          }
          best = next;
        }
      };
      void followPan();
    };
    map.on("moveend", onMoveEnd);

    // Cheap: only writes the store when the boolean flips.
    const onZoom = () => {
      const out =
        useMapStore.getState().flowSection !== null &&
        map.getZoom() < minZoom();
      if (out !== useMapStore.getState().flowZoomedOut)
        useMapStore.getState().setFlowZoomedOut(out);
    };
    map.on("zoom", onZoom);

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable]")) return;
      if (useMapStore.getState().flowSection) useMapStore.getState().exitFlow();
    };
    window.addEventListener("keydown", onKey);

    const enter = () => {
      const s = useMapStore.getState();
      // Reduced motion starts paused; the user can still play.
      useMapStore.getState().setFlowPlaying(!reducedRef.current);
      controller.setPlaying(!reducedRef.current);
      void show(s.flowSection);
    };
    // The URL may have set the section before the map existed.
    controller.setSpeed(useMapStore.getState().flowSpeed);
    if (useMapStore.getState().flowSection) enter();

    const unsubscribe = useMapStore.subscribe((s, prev) => {
      if (s.flowSpeed !== prev.flowSpeed) controller.setSpeed(s.flowSpeed);
      if (s.flowDensity !== prev.flowDensity)
        controller.setDensity(reducedRef.current ? 1 : s.flowDensity);
      if (s.flowPlaying !== prev.flowPlaying)
        controller.setPlaying(s.flowPlaying);
      if (s.flowSection === prev.flowSection) {
        // "Zoom back in" re-enters the same section: fit again without reloading it.
        if (
          s.flowSection === current?.section.id &&
          s.flowFitPending &&
          !prev.flowFitPending
        )
          scheduleCamera();
        return;
      }
      if (!prev.flowSection && s.flowSection) enter();
      else void show(s.flowSection);
      // Nothing to animate once out: the layer would keep asking for repaints.
      if (!s.flowSection) {
        useMapStore.getState().setFlowPlaying(false);
        useMapStore.getState().setFlowZoomedOut(false);
      }
    });

    return () => {
      controllerRef.current = null;
      token++;
      panToken++;
      cancelAnimationFrame(cameraFrame);
      unsubscribe();
      window.removeEventListener("keydown", onKey);
      map.off("moveend", onMoveEnd);
      map.off("zoom", onZoom);
      useMapStore.getState().setFlowZoomedOut(false);
      try {
        if (map.getLayer(FLOW_LAYER_ID)) map.removeLayer(FLOW_LAYER_ID);
        map.setMaxZoom(mapMaxZoom(region));
      } catch {
        // The map was already removed.
      }
    };
  }, [map, region]);

  return null;
}
