import { create } from "zustand";
import {
  parseSectionId,
  type FlowDensity,
  type FlowSpeed,
} from "./flow/schema";
import type { Bbox } from "./data/schemas";
import type { Picked } from "./map/picked";
import type { FlowClass, Theme } from "./map/style";
import type { UnitSystem } from "./units";
import type { EffluentOverrides, EffluentUrl, Selection } from "./url-state";

/** localStorage key for the km/mi choice; read on mount by UnitsToggle. */
export const UNITS_STORAGE_KEY = "units";
/** localStorage key for the overview map's show/hide; read on mount by the minimap. */
export const MINIMAP_STORAGE_KEY = "minimap";
/** localStorage key for the base map (satellite or map); read on mount (use-saved-base-layer). */
export const BASE_LAYER_STORAGE_KEY = "baseLayer";

/**
 * The base under the mask: satellite imagery (EOX) or OpenStreetMap's standard map. Display
 * preference only, so it is kept out of the URL.
 */
export const BASE_LAYERS = ["satellite", "map"] as const;
export type BaseLayer = (typeof BASE_LAYERS)[number];

/**
 * Display toggles for the map's water layers (Display panel). Rivers are the
 * HydroRIVERS reaches, split by GIRES flow class; natural lakes are HydroLAKES lakes
 * and controlled lakes plus IGN water bodies, artificial ones are reservoirs.
 */
export interface LayerVisibility {
  rivers: boolean;
  flow: Record<FlowClass, boolean>;
  naturalLakes: boolean;
  artificialLakes: boolean;
  /** OSM cities, towns and villages. */
  localities: boolean;
}

export const DEFAULT_LAYERS: LayerVisibility = {
  rivers: true,
  flow: { perennial: true, nonPerennial: true, unknown: true },
  naturalLakes: true,
  artificialLakes: true,
  localities: true,
};

/** "basin" shows the basin as one; "subbasins" colours its sub-basins. */
export type ViewMode = "basin" | "subbasins";

/** Slider starts on the fourth level (~33% of the basin; data/work/mask/report.json). */
export const DEFAULT_VISIBLE_LAND = 3;

interface MapState {
  /** Visible Land slider, 0 … MASK_LEVEL_COUNT − 1 (fractional between levels). */
  visibleLand: number;
  hideEndorheic: boolean;
  theme: Theme;
  setVisibleLand: (v: number) => void;
  setHideEndorheic: (v: boolean) => void;
  setTheme: (t: Theme) => void;
  viewMode: ViewMode;
  /** Leaving the sub-basin view also clears a selected sub-basin. */
  setViewMode: (m: ViewMode) => void;
  /**
   * Selected river, reach or sub-basin; mirrored in the URL by UrlSync. Selecting a
   * sub-basin switches to the sub-basin view.
   */
  selection: Selection | null;
  /** Fit the map to the selection once its data (bbox) has loaded. */
  fitPending: boolean;
  /** Last fit request; `key` makes a repeated fit to the same bbox a change. */
  focus: { bbox: Bbox; key: number } | null;
  /** `keepIsolated` keeps the hidden rest of the basin hidden (map clicks inside it). */
  select: (
    selection: Selection | null,
    opts?: { fit?: boolean; keepIsolated?: boolean },
  ) => void;
  /**
   * A lake, dam, locality or IGN detail line the user clicked: shown in the panel, not in the URL.
   * Any selection clears it, and picking one clears the selection.
   */
  picked: Picked | null;
  pick: (picked: Picked | null, opts?: { keepIsolated?: boolean }) => void;
  focusOn: (bbox: Bbox) => void;
  /**
   * Sub-basin ids to keep visible while the rest of the basin is hidden, or null.
   * Set from the sub-basin panel; any new selection clears it, except one clicked on the
   * map (land, river or feature), which can only be inside the isolated sub-basins.
   */
  isolatedIds: string[] | null;
  setIsolatedIds: (ids: string[] | null) => void;
  /**
   * Display options panel (bottom right). While it is open, the right column splits
   * in two halves: the info panel on top, the options below.
   */
  /** km/mi; panels and the scale bar follow it, independently of the locale. */
  units: UnitSystem;
  setUnits: (u: UnitSystem) => void;
  baseLayer: BaseLayer;
  setBaseLayer: (b: BaseLayer) => void;
  /** Overview map at the top of the Display panel. */
  showMinimap: boolean;
  setShowMinimap: (v: boolean) => void;
  layers: LayerVisibility;
  setLayers: (patch: Partial<LayerVisibility>) => void;
  /**
   * Flow close-up (phase F1): the section being shown, or null. One at a time; mirrored in the
   * URL (?flow=) by UrlSync. Entering keeps the selection as it is.
   */
  flowSection: string | null;
  /** Playback multiplier (?fs=). */
  flowSpeed: FlowSpeed;
  /** Particle count multiplier (?fd=). */
  flowDensity: FlowDensity;
  /** Particles moving; not in the URL (starts paused under reduced motion). */
  flowPlaying: boolean;
  /** Fit the camera to the section once it has loaded. */
  flowFitPending: boolean;
  enterFlow: (id: string, opts?: { fit?: boolean }) => void;
  exitFlow: () => void;
  setFlowSpeed: (s: FlowSpeed) => void;
  setFlowDensity: (density: FlowDensity) => void;
  setFlowPlaying: (playing: boolean) => void;
  /** The map is zoomed out past FLOW_MIN_ZOOM while flow mode is on; published by FlowController. */
  flowZoomedOut: boolean;
  setFlowZoomedOut: (v: boolean) => void;
  /**
   * Where the user last clicked the map (not in the URL), so "View flow" opens the section
   * under it. Any selection other than the click's own clears it.
   */
  lastClick: [lng: number, lat: number] | null;
  setLastClick: (lngLat: [number, number] | null) => void;
  /**
   * Effluent mode (phase E1): the reach that receives the discharge and what the user changed
   * from the config's defaults, or null. Mirrored in the URL (?ef=) by UrlSync; entering exits
   * flow mode and the other way round.
   */
  effluent: EffluentUrl | null;
  /** Whether the map has an active effluent particle scene. */
  effluentParticlesActive: boolean;
  setEffluentParticlesActive: (active: boolean) => void;
  /**
   * The reach under the last map click (not in the URL), so "Simulate a discharge here" works
   * from a river or stream panel. Any selection clears it; the click sets it afterwards.
   */
  clickedReachId: number | null;
  setClickedReachId: (id: number | null) => void;
  /** Overrides are kept when `keepOverrides`, or set from `overrides` (the URL's). */
  enterEffluent: (
    reach: number,
    opts?: { keepOverrides?: boolean; overrides?: EffluentOverrides },
  ) => void;
  /** Moves the outfall to another reach, keeping the overrides. */
  moveOutfall: (reach: number) => void;
  /** Merges into the overrides; an undefined value resets that one to its default. */
  setEffluentOverrides: (patch: Partial<EffluentOverrides>) => void;
  exitEffluent: () => void;
}

export const useMapStore = create<MapState>()((set) => ({
  visibleLand: DEFAULT_VISIBLE_LAND,
  hideEndorheic: false,
  theme: "dark",
  setVisibleLand: (visibleLand) => set({ visibleLand }),
  setHideEndorheic: (hideEndorheic) => set({ hideEndorheic }),
  setTheme: (theme) => set({ theme }),
  viewMode: "basin",
  setViewMode: (viewMode) =>
    set((s) => ({
      viewMode,
      ...(viewMode === "basin" && s.selection?.kind === "subbasin"
        ? { selection: null, isolatedIds: null }
        : {}),
    })),
  selection: null,
  fitPending: false,
  focus: null,
  select: (selection, opts) =>
    set((s) => ({
      // Flow mode stays only for a selection of the section's own river (a map click on it).
      ...(s.flowSection &&
      !(
        selection?.kind === "river" &&
        selection.id === parseSectionId(s.flowSection)?.river
      )
        ? { flowSection: null, flowFitPending: false }
        : {}),
      selection,
      picked: null,
      lastClick: null,
      clickedReachId: null,
      isolatedIds: opts?.keepIsolated && selection ? s.isolatedIds : null,
      fitPending: Boolean(selection && opts?.fit),
      viewMode: selection?.kind === "subbasin" ? "subbasins" : s.viewMode,
    })),
  picked: null,
  pick: (picked, opts) =>
    set((s) => ({
      picked,
      selection: null,
      isolatedIds: opts?.keepIsolated && picked ? s.isolatedIds : null,
    })),
  focusOn: (bbox) =>
    set((s) => ({
      fitPending: false,
      focus: { bbox, key: (s.focus?.key ?? 0) + 1 },
    })),
  isolatedIds: null,
  setIsolatedIds: (isolatedIds) => set({ isolatedIds }),
  units: "metric",
  setUnits: (units) => set({ units }),
  baseLayer: "satellite",
  setBaseLayer: (baseLayer) => set({ baseLayer }),
  showMinimap: true,
  setShowMinimap: (showMinimap) => set({ showMinimap }),
  layers: DEFAULT_LAYERS,
  setLayers: (patch) => set((s) => ({ layers: { ...s.layers, ...patch } })),
  flowSection: null,
  flowSpeed: 1,
  flowDensity: 1,
  flowPlaying: false,
  flowFitPending: false,
  enterFlow: (id, opts) =>
    set({
      flowSection: id,
      flowFitPending: Boolean(opts?.fit),
      effluent: null,
    }),
  exitFlow: () => set({ flowSection: null, flowFitPending: false }),
  setFlowSpeed: (flowSpeed) => set({ flowSpeed }),
  setFlowDensity: (flowDensity) => set({ flowDensity }),
  setFlowPlaying: (flowPlaying) => set({ flowPlaying }),
  flowZoomedOut: false,
  setFlowZoomedOut: (flowZoomedOut) => set({ flowZoomedOut }),
  lastClick: null,
  setLastClick: (lastClick) => set({ lastClick }),
  effluent: null,
  effluentParticlesActive: false,
  setEffluentParticlesActive: (effluentParticlesActive) =>
    set((s) =>
      s.effluentParticlesActive === effluentParticlesActive
        ? s
        : { effluentParticlesActive },
    ),
  clickedReachId: null,
  setClickedReachId: (clickedReachId) => set({ clickedReachId }),
  enterEffluent: (reach, opts) =>
    set((s) => ({
      effluent: {
        reach,
        overrides: opts?.keepOverrides
          ? (s.effluent?.overrides ?? {})
          : (opts?.overrides ?? {}),
      },
      flowSection: null,
      flowFitPending: false,
    })),
  moveOutfall: (reach) =>
    set((s) =>
      s.effluent ? { effluent: { ...s.effluent, reach } } : { effluent: null },
    ),
  setEffluentOverrides: (patch) =>
    set((s) => {
      if (!s.effluent) return {};
      const overrides: EffluentOverrides = {
        ...s.effluent.overrides,
        ...patch,
      };
      for (const key of Object.keys(overrides) as (keyof EffluentOverrides)[])
        if (overrides[key] === undefined) delete overrides[key];
      return { effluent: { ...s.effluent, overrides } };
    }),
  exitEffluent: () => set({ effluent: null }),
}));
