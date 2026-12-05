"use client";

import type { Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import { useRegion } from "@/components/RegionProvider";
import { reachStatus } from "@/lib/effluent/overlay";
import {
  EFFLUENT_PLAYBACK_FACTOR,
  prepareEffluentParticles,
} from "@/lib/effluent/particles";
import {
  effluentTracksSchema,
  type EffluentTracks,
} from "@/lib/effluent/tracks-schema";
import type { EffluentRun } from "@/lib/effluent/use-run";
import { createFlowLayer, type TrackFlowController } from "@/lib/flow/layer";
import { buildCentrelineTracks } from "@/lib/flow/tracks";
import { useMapStore } from "@/lib/store";
import { EFFLUENT_COLORS } from "@/lib/theme-tokens";
import { useReducedMotion } from "@/lib/use-reduced-motion";

const LAYER_ID = "effluent-particles";
const PARTICLE_COUNT = 500;
const REBUILD_DELAY_MS = 120;
const loggedFallbacks = new Set<string>();

function logFallback(reason: string) {
  if (process.env.NODE_ENV !== "development" || loggedFallbacks.has(reason))
    return;
  loggedFallbacks.add(reason);
  console.warn(`Effluent particles unavailable: ${reason}`);
}

function rgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [
    ((value >> 16) & 255) / 255,
    ((value >> 8) & 255) / 255,
    (value & 255) / 255,
  ];
}

/** Mounted by the overlay only while the configured Córdoba effluent mode is on. */
export function EffluentParticles({
  map,
  run,
  before,
}: {
  map: MapLibreMap;
  run: EffluentRun;
  before: string;
}) {
  const region = useRegion();
  const theme = useMapStore((s) => s.theme);
  const setActive = useMapStore((s) => s.setEffluentParticlesActive);
  const reduced = useReducedMotion();
  const [asset, setAsset] = useState<EffluentTracks | null>(null);
  const playback = useRef<TrackFlowController | null>(null);
  const reaches = asset?.region === region ? asset.reaches : null;

  useEffect(() => {
    if (reduced) {
      logFallback("reduced motion is enabled");
      return;
    }
    if (!map.getCanvas().getContext("webgl2")) {
      logFallback("WebGL2 is unavailable");
      return;
    }
    const request = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/effluent/${region}/tracks.json`, {
          signal: request.signal,
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const tracks = effluentTracksSchema.parse(await response.json());
        if (tracks.region !== region) throw new Error("Track region mismatch");
        if (!request.signal.aborted) setAsset(tracks);
      } catch {
        if (!request.signal.aborted)
          logFallback("the tracks asset could not be loaded");
      }
    }
    void load();
    return () => request.abort();
  }, [map, reduced, region]);

  useEffect(() => {
    if (reduced || !reaches) return;
    const { within, exceeds } = EFFLUENT_COLORS[theme];
    // The renderer fixes its palette at creation, so a theme change swaps the layer.
    const { layer, controller } = createFlowLayer({
      particleCount: PARTICLE_COUNT,
      palette: [rgb(within), rgb(exceeds)],
    });
    const remove = () => {
      try {
        if (map.getLayer(LAYER_ID)) map.removeLayer(LAYER_ID);
      } catch {
        // The map was already removed.
      }
    };
    try {
      map.addLayer({ ...layer, id: LAYER_ID }, before);
    } catch {
      remove();
      logFallback("the particle layer could not be initialized");
      return;
    }
    playback.current = controller;
    controller.setSpeed(EFFLUENT_PLAYBACK_FACTOR);
    // The renderer pauses while the tab is hidden and fades out at low zoom.
    controller.setPlaying(true);
    return () => {
      playback.current = null;
      remove();
    };
  }, [before, map, reaches, reduced, theme]);

  useEffect(() => {
    const controller = playback.current;
    // Keep the plume visible while inputs settle, without rendering particles from an older run.
    controller?.setTracks(null);
    setActive(false);
    if (!controller || !reaches || run.status !== "ok") return;
    const timeout = window.setTimeout(() => {
      const status = reachStatus(run.result, run.inputs.thresholds);
      const { motion, colorAt } = prepareEffluentParticles(
        run.result.path,
        status,
        reaches,
      );
      const tracks = buildCentrelineTracks(reaches, motion);
      if (tracks.runs.length === 0) {
        logFallback("the current run has no drawable tracks");
        return;
      }
      controller.setTracks({ tracks, seed: motion[0]!.id, colorAt });
      setActive(true);
    }, REBUILD_DELAY_MS);
    return () => {
      window.clearTimeout(timeout);
      setActive(false);
    };
  }, [before, map, reaches, reduced, run, setActive, theme]);

  return null;
}
