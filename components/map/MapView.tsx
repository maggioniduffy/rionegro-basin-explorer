"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import {
  AttributionControl,
  Map as MapLibreMap,
  type MapMouseEvent,
  Popup,
  ScaleControl,
} from "maplibre-gl";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import {
  AERIAL_IMAGERY_ID,
  MASK_LEVEL_COUNT,
  mapConfigFor,
  mapMaxZoom,
  toLngLatBounds,
} from "@/lib/map/config";
import { maskLayerOpacities } from "@/lib/map/mask";
import { type Picked, toPicked, toPickedLine } from "@/lib/map/picked";
import {
  BACKGROUND_LAYER_ID,
  buildStyle,
  DAM_LAYER_ID,
  DAM_WALL_LAYER_ID,
  ENDO_MASK_LAYER_IDS,
  endoMaskOpacities,
  FLOW_CLASSES,
  HYDRORIVERS_HIDE_ZOOM,
  IGN_DETAIL_LAYER_ID,
  IGN_LAKE_FILL_LAYER_ID,
  IGN_LAKE_LINE_LAYER_ID,
  BASEMAP_LAYER_ID,
  BASE_LAYERS,
  BASE_REVEAL,
  riverColorPaint,
  LAKE_HIT_LAYER_ID,
  LAKE_LAYER_ID,
  lakeFilter,
  LOCALITY_LAYER_ID,
  localityFilter,
  MASK_LAYER_IDS,
  OUTLINE_LAYER_ID,
  REACH_LAYER_IDS,
  reachFilter,
  waterFilter,
  reachLayerId,
  FILL_DASH_LAYER_ID,
  fillDashFilter,
  UNMATCHED_LAYER_ID,
  unmatchedFilter,
  SELECTED_LAYER_ID,
  selectionFilter,
  SUBBASIN_FILL_LAYER_ID,
  SUBBASIN_LINE_LAYER_ID,
  subbasinFillOpacity,
  subbasinFilter,
  basinOutlineOpacity,
  SUBBASIN_HIDE_LAYER_ID,
  hiddenSubbasinsFilter,
  subbasinLineOpacity,
  subbasinSelectedLineOpacity,
  selectedOutlineFilter,
  SUBBASIN_SELECTED_LAYER_ID,
  THEME_COLORS,
  reachFeatureSelection,
  reachOrder,
  reachLineOpacity,
} from "@/lib/map/style";
import {
  EffluentController,
  plumeReachAt,
} from "@/components/effluent/EffluentController";
import {
  EffluentHoverCard,
  isTouchOnly,
} from "@/components/effluent/EffluentHoverCard";
import { FlowController } from "@/components/flow/FlowController";
import { useRegion } from "@/components/RegionProvider";
import { flowPaths, peekFlowIndex } from "@/lib/flow/data";
import { flowMaxZoom } from "@/lib/flow/imagery";
import { netReachIds } from "@/lib/effluent/overlay";
import { nearestSection, riverHasFlow } from "@/lib/flow/pick";
import { useAdoptSavedBaseLayer } from "@/lib/use-saved-base-layer";
import { initMaplibre } from "@/lib/map/init";
import {
  clampCameraHashZoom,
  keepCameraHash,
  openedWithCameraHash,
  restoreCameraHash,
} from "@/lib/map/camera-hash";
import { setMainMap } from "@/lib/map/main-map";
import { MapToolbar } from "./MapToolbar";
import { SHEET_PEEK_PX, sheetHeights } from "@/lib/sheet";
import { useMapStore } from "@/lib/store";
import { parseFlow, type Selection } from "@/lib/url-state";
import type { RegionId } from "@/regions";

const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c,
  );

function webglSupported(): boolean {
  try {
    const canvas = document.createElement("canvas");
    return !!(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

/**
 * Keep the initial basin view clear of the header and, on wide screens, the controls
 * panel; on phones, of the closed bottom sheet.
 */
function fitPadding() {
  const wide = window.innerWidth >= 768;
  return wide
    ? { top: 64, bottom: 32, right: 64, left: 312 }
    : { top: 64, bottom: 32 + SHEET_PEEK_PX, right: 64, left: 16 };
}

/**
 * Fitting to a selection also keeps clear of the info panel on the right; on phones,
 * of the bottom sheet, which a selection opens to half height.
 */
function selectionPadding() {
  const wide = window.innerWidth >= 768;
  if (wide) return { top: 80, bottom: 48, right: 400, left: 312 };
  const sheet = sheetHeights({
    viewport: window.innerHeight,
    top: 0,
    attribution: 0,
  }).half;
  return { top: 80, bottom: sheet + 16, right: 32, left: 32 };
}

/** Reach lines dim to this opacity in flow and effluent mode, so the particles read against the channel. */
const FLOW_DIMMED_REACH_OPACITY = 0.2;
/** Their opacity otherwise (the style leaves it at the default 1, except the unmatched pieces). */
const REACH_OPACITY: [string, number][] = [
  [UNMATCHED_LAYER_ID, 0.85],
  [FILL_DASH_LAYER_ID, 1],
  ...FLOW_CLASSES.map((c): [string, number] => [reachLayerId(c), 1]),
];

/** Clicks within this many px of a line hit it; river lines are thin. */
const HIT_TOLERANCE_PX = 6;

/** What a click at a point finds: a river, stream, reach or sub-basin, or a map feature. */
type Hit =
  | { type: "selection"; selection: Selection; reachId?: number }
  | { type: "picked"; picked: Picked };

/**
 * What a click at a point finds. Localities and dams first (small, drawn on top), then the reach under
 * it, preferring the largest river; then IGN streams and lakes; otherwise, in the
 * sub-basin view, the sub-basin; otherwise null.
 */
function hitAt(
  map: MapLibreMap,
  region: RegionId,
  x: number,
  y: number,
): Hit | null {
  // Hidden land behaves like the empty map around the basin.
  if (
    map.queryRenderedFeatures([x, y], { layers: [SUBBASIN_HIDE_LAYER_ID] })
      .length > 0
  )
    return null;
  const locality = hitFeature(map, x, y, [LOCALITY_LAYER_ID]);
  if (locality) return { type: "picked", picked: locality };
  const dam = hitFeature(map, x, y, [DAM_LAYER_ID, DAM_WALL_LAYER_ID]);
  if (dam) return { type: "picked", picked: dam };
  const reach =
    region === "nqn" && map.getZoom() >= HYDRORIVERS_HIDE_ZOOM
      ? null
      : hitReach(map, x, y);
  if (reach) return reach;
  const feature = hitFeature(map, x, y, [
    IGN_DETAIL_LAYER_ID,
    LAKE_HIT_LAYER_ID,
    IGN_LAKE_FILL_LAYER_ID,
  ]);
  if (feature) return { type: "picked", picked: feature };
  const subbasin = hitSubbasin(map, x, y);
  return subbasin ? { type: "selection", selection: subbasin } : null;
}

/** Layers drawn below the mask: a feature there can be rendered but covered by it. */
const BELOW_MASK_LAYER_IDS: string[] = [
  IGN_DETAIL_LAYER_ID,
  IGN_LAKE_FILL_LAYER_ID,
];

/**
 * Whether the mask covers a point (what the user sees, not what is merely under it): the
 * layers that draw the mask colour composite as 1 − Π(1 − opacity).
 */
function maskedAt(map: MapLibreMap, x: number, y: number): boolean {
  const s = useMapStore.getState();
  const layers = [
    ...maskLayerOpacities(s.visibleLand, MASK_LEVEL_COUNT).map(
      (opacity, k) => ({
        id: MASK_LAYER_IDS[k],
        opacity,
      }),
    ),
    ...endoMaskOpacities(s.visibleLand, s.hideEndorheic).map((opacity, k) => ({
      id: ENDO_MASK_LAYER_IDS[k],
      opacity,
    })),
  ].filter((l) => l.id !== undefined && l.opacity > 0);
  const found = new Set(
    map
      .queryRenderedFeatures([x, y], { layers: layers.map((l) => l.id!) })
      .map((f) => f.layer.id),
  );
  const clear = layers
    .filter((l) => found.has(l.id!))
    .reduce((a, l) => a * (1 - l.opacity), 1);
  return 1 - clear > 0.5;
}

/**
 * The first feature of `layers` (in that order) at a point. Lines and points get the
 * click tolerance; lakes need the point inside them.
 */
function hitFeature(
  map: MapLibreMap,
  x: number,
  y: number,
  layers: string[],
): Picked | null {
  const r = HIT_TOLERANCE_PX;
  for (const id of layers) {
    const area = id === LAKE_HIT_LAYER_ID || id === IGN_LAKE_FILL_LAYER_ID;
    const features = map.queryRenderedFeatures(
      area
        ? [x, y]
        : [
            [x - r, y - r],
            [x + r, y + r],
          ],
      { layers: [id] },
    );
    const feature = features[0];
    if (!feature) continue;
    if (BELOW_MASK_LAYER_IDS.includes(id) && maskedAt(map, x, y)) continue;
    const picked = toPicked(id, feature.properties);
    if (picked) return picked;
  }
  return null;
}

/** The reach of the effluent net under a point (the largest where lines cross), or null. */
function netReachAt(
  map: MapLibreMap,
  x: number,
  y: number,
  net: Set<number>,
): number | null {
  const r = HIT_TOLERANCE_PX;
  const features = map
    .queryRenderedFeatures(
      [
        [x - r, y - r],
        [x + r, y + r],
      ],
      { layers: REACH_LAYER_IDS },
    )
    .filter((f) => net.has(Number(f.id)));
  const best = features.reduce<(typeof features)[number] | undefined>(
    (a, f) =>
      !a || reachOrder(f.properties) > reachOrder(a.properties) ? f : a,
    undefined,
  );
  return best ? Number(best.id) : null;
}

function hitSubbasin(map: MapLibreMap, x: number, y: number): Selection | null {
  if (useMapStore.getState().viewMode !== "subbasins") return null;
  const [feature] = map.queryRenderedFeatures([x, y], {
    layers: [SUBBASIN_FILL_LAYER_ID],
  });
  const id: unknown = feature?.properties.id;
  return typeof id === "string" && id ? { kind: "subbasin", id } : null;
}

/**
 * The line under a point, preferring the largest river: its river, stream or reach, or, for
 * a line piece that no reach matched (cba), the piece itself from its tile properties.
 */
function hitReach(map: MapLibreMap, x: number, y: number): Hit | null {
  const r = HIT_TOLERANCE_PX;
  const features = map.queryRenderedFeatures(
    [
      [x - r, y - r],
      [x + r, y + r],
    ],
    { layers: REACH_LAYER_IDS },
  );
  const best = features.reduce<(typeof features)[number] | undefined>(
    (a, f) =>
      !a || reachOrder(f.properties) > reachOrder(a.properties) ? f : a,
    undefined,
  );
  if (!best) return null;
  const selection = reachFeatureSelection(best.properties, best.id);
  const reachId = Number(best.id);
  if (selection)
    return {
      type: "selection",
      selection,
      ...(Number.isSafeInteger(reachId) ? { reachId } : {}),
    };
  const line = toPickedLine(best.properties);
  return line ? { type: "picked", picked: line } : null;
}

type State = ReturnType<typeof useMapStore.getState>;

/** Push store state into an already-loaded map. */
function applyState(
  map: MapLibreMap,
  region: RegionId,
  s: State,
  prev?: State,
) {
  if (!prev || s.baseLayer !== prev.baseLayer) {
    // Only the chosen base's layers show.
    for (const [id, base] of BASE_LAYERS)
      if (map.getLayer(id))
        map.setLayoutProperty(
          id,
          "visibility",
          s.baseLayer === base ? "visible" : "none",
        );
    for (const [id, prop, value] of riverColorPaint(s.baseLayer))
      if (map.getLayer(id)) map.setPaintProperty(id, prop, value);
  }
  const landChanged = !prev || s.visibleLand !== prev.visibleLand;
  const endoChanged = !prev || s.hideEndorheic !== prev.hideEndorheic;
  if (landChanged) {
    maskLayerOpacities(s.visibleLand, MASK_LEVEL_COUNT).forEach(
      (opacity, k) => {
        const id = MASK_LAYER_IDS[k];
        if (id) map.setPaintProperty(id, "fill-opacity", opacity);
      },
    );
  }
  if (landChanged || endoChanged) {
    endoMaskOpacities(s.visibleLand, s.hideEndorheic).forEach((opacity, k) => {
      const id = ENDO_MASK_LAYER_IDS[k];
      if (id) map.setPaintProperty(id, "fill-opacity", opacity);
    });
  }
  const layersChanged = !prev || s.layers !== prev.layers;
  if (endoChanged || layersChanged) {
    for (const c of FLOW_CLASSES)
      map.setFilter(reachLayerId(c), reachFilter(c, s.hideEndorheic, s.layers));
    map.setFilter(
      UNMATCHED_LAYER_ID,
      unmatchedFilter(s.hideEndorheic, s.layers),
    );
    map.setFilter(
      FILL_DASH_LAYER_ID,
      fillDashFilter(s.hideEndorheic, s.layers),
    );
    for (const id of [
      LAKE_LAYER_ID,
      LAKE_HIT_LAYER_ID,
      IGN_LAKE_FILL_LAYER_ID,
      IGN_LAKE_LINE_LAYER_ID,
    ])
      map.setFilter(id, waterFilter(s.hideEndorheic, s.layers));
  }
  if (!prev || s.layers.localities !== prev.layers.localities) {
    map.setFilter(LOCALITY_LAYER_ID, localityFilter(s.layers.localities));
  }
  if (endoChanged) {
    // IGN detail lines always show; only the endorheic ones go with the option.
    for (const id of [DAM_LAYER_ID, DAM_WALL_LAYER_ID, IGN_DETAIL_LAYER_ID])
      map.setFilter(id, lakeFilter(s.hideEndorheic));
  }
  if (endoChanged || !prev || s.isolatedIds !== prev.isolatedIds) {
    for (const id of [SUBBASIN_FILL_LAYER_ID, SUBBASIN_LINE_LAYER_ID])
      map.setFilter(id, subbasinFilter(s.hideEndorheic, s.isolatedIds));
    map.setPaintProperty(
      OUTLINE_LAYER_ID,
      "line-opacity",
      basinOutlineOpacity(s.isolatedIds),
    );
  }
  if (!prev || s.selection !== prev.selection) {
    map.setFilter(SELECTED_LAYER_ID, selectionFilter(s.selection));
    map.setFilter(
      SUBBASIN_SELECTED_LAYER_ID,
      selectedOutlineFilter(s.selection),
    );
  }
  if (!prev || s.isolatedIds !== prev.isolatedIds) {
    map.setFilter(SUBBASIN_HIDE_LAYER_ID, hiddenSubbasinsFilter(s.isolatedIds));
  }
  if (!prev || s.selection !== prev.selection || s.viewMode !== prev.viewMode) {
    map.setPaintProperty(
      SUBBASIN_FILL_LAYER_ID,
      "fill-opacity",
      subbasinFillOpacity(s.viewMode, s.selection),
    );
    map.setPaintProperty(
      SUBBASIN_LINE_LAYER_ID,
      "line-opacity",
      subbasinLineOpacity(s.viewMode),
    );
    map.setPaintProperty(
      SUBBASIN_SELECTED_LAYER_ID,
      "line-opacity",
      subbasinSelectedLineOpacity(s.viewMode),
    );
  }
  const flowOn = s.flowSection !== null;
  // Effluent mode dims the reach lines the same way, so the plume reads against them.
  const dimOn = flowOn || s.effluent !== null;
  if (
    !prev ||
    dimOn !== (prev.flowSection !== null || prev.effluent !== null)
  ) {
    for (const [id, opacity] of REACH_OPACITY)
      map.setPaintProperty(
        id,
        "line-opacity",
        reachLineOpacity(region, dimOn ? FLOW_DIMMED_REACH_OPACITY : opacity),
      );
    map.setLayoutProperty(
      SELECTED_LAYER_ID,
      "visibility",
      dimOn ? "none" : "visible",
    );
  }
  if (!prev || s.theme !== prev.theme) {
    const { mask, outline, lake } = THEME_COLORS[s.theme];
    map.setPaintProperty(BACKGROUND_LAYER_ID, "background-color", mask);
    for (const id of [...MASK_LAYER_IDS, ...ENDO_MASK_LAYER_IDS])
      map.setPaintProperty(id, "fill-color", mask);
    map.setPaintProperty(OUTLINE_LAYER_ID, "line-color", outline);
    map.setPaintProperty(SUBBASIN_HIDE_LAYER_ID, "fill-color", mask);
    map.setPaintProperty(LAKE_LAYER_ID, "line-color", lake);
    map.setPaintProperty(IGN_LAKE_LINE_LAYER_ID, "line-color", lake);
  }
}

export default function MapView() {
  const t = useTranslations("map");
  // Read by the map-creating effect, which must not depend on `t`: `t` changes on a
  // locale switch, and the map should survive that (only its labels change).
  const tRef = useRef(t);
  const region = useRegion();
  // Before the map is created below (effects run in order), so it starts on the saved base.
  useAdoptSavedBaseLayer();
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  // Client-only component (ssr: false), so document is available here.
  const [supported] = useState(webglSupported);
  // Set once the style has loaded, so the flow layer can be added; null before and after.
  const [flowMap, setFlowMap] = useState<MapLibreMap | null>(null);

  useEffect(() => {
    tRef.current = t;
    // MapLibre sets the canvas label once, from the locale option; keep it current.
    mapRef.current?.getCanvas().setAttribute("aria-label", t("maplibre.title"));
  }, [t]);

  useEffect(() => {
    const t = tRef.current;
    const el = container.current;
    if (!el || !supported) return;
    initMaplibre();
    restoreCameraHash();
    openedWithCameraHash(); // record the URL camera before the map starts rewriting it
    const initial = useMapStore.getState();
    const initialSection = flowPaths(region)
      ? parseFlow(new URLSearchParams(window.location.search)).section
      : null;
    const mapConfig = mapConfigFor(region);
    const initialMaxZoom = initialSection
      ? flowMaxZoom(region, initialSection)
      : mapMaxZoom(region);
    clampCameraHashZoom(mapConfig.minzoom, initialMaxZoom);
    const link = (href: string, text: string) =>
      `<a href="${href}" target="_blank" rel="noopener">${escapeHtml(text)}</a>`;

    let map: MapLibreMap;
    try {
      map = new MapLibreMap({
        container: el,
        style: buildStyle({
          region,
          origin: window.location.origin,
          imageryUrl: process.env.NEXT_PUBLIC_IMAGERY_TILE_URL || undefined,
          imageryAttribution: process.env.NEXT_PUBLIC_IMAGERY_ATTRIBUTION,
          aerialAttribution: link(
            "https://www.ign.gob.ar/NuestrasActividades/InformacionGeoespacial/ServiciosOGC",
            t("attribution.ignAerial"),
          ),
          baseLayer: initial.baseLayer,
          dataAttribution: [
            link("https://www.hydrosheds.org", t("attribution.hydrosheds")),
            link(
              "https://doi.org/10.1038/s41586-021-03565-5",
              t("attribution.gires"),
            ),
            link(
              "https://www.hydrosheds.org/products/hydrolakes",
              t("attribution.hydrolakes"),
            ),
            link("https://www.ign.gob.ar", t("attribution.ign")),
            link(
              "https://www.openstreetmap.org/copyright",
              t("attribution.osm"),
            ),
          ].join(" | "),
          theme: initial.theme,
          hideEndorheic: initial.hideEndorheic,
          visibleLand: initial.visibleLand,
          selection: initial.selection,
          viewMode: initial.viewMode,
          isolatedIds: initial.isolatedIds,
          layers: initial.layers,
        }),
        // A valid #zoom/lat/lon in the URL wins over `bounds` (MapLibre applies it first).
        hash: true,
        bounds: toLngLatBounds(mapConfig.basinBbox),
        fitBoundsOptions: { padding: fitPadding() },
        maxBounds: toLngLatBounds(mapConfig.bounds),
        minZoom: mapConfig.minzoom,
        maxZoom: initialMaxZoom,
        renderWorldCopies: false,
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
        attributionControl: false,
        locale: {
          "Map.Title": t("maplibre.title"),
          "AttributionControl.ToggleAttribution": t(
            "maplibre.toggleAttribution",
          ),
          "AttributionControl.MapFeedback": t("maplibre.mapFeedback"),
          "ScaleControl.Kilometers": t("maplibre.kilometers"),
          "ScaleControl.Meters": t("maplibre.meters"),
          "ScaleControl.Miles": t("maplibre.miles"),
          "ScaleControl.Feet": t("maplibre.feet"),
        },
      });
    } catch (err) {
      console.error(err);
      return;
    }
    map.touchZoomRotate.disableRotation();
    map.keyboard.disableRotation();
    // Attribution stays expanded: EOX requires it to be clearly visible.
    map.addControl(new AttributionControl({ compact: false }), "bottom-right");
    // Bottom left, under the map controls: the right column reaches down to the
    // attribution, as the controls do.
    // The scale bar follows the km/mi toggle.
    const scale = new ScaleControl({ unit: initial.units });
    map.addControl(scale, "bottom-left");
    mapRef.current = map;
    setMainMap(map);
    // Test hook for e2e and scripts/perf-zoom.ts; inlined at build time, so production
    // builds without NEXT_PUBLIC_E2E carry no reference to it.
    if (process.env.NEXT_PUBLIC_E2E === "1") window.__map = map;

    // Screenshot tests wait for data-map-idle="true" after each change.
    const setIdle = (idle: boolean) =>
      el.setAttribute("data-map-idle", String(idle));
    setIdle(false);
    map.on("movestart", () => setIdle(false));
    map.on("dataloading", () => setIdle(false));
    map.on("idle", () => setIdle(true));
    map.on("error", (e) => {
      if (!("sourceId" in e) || e.sourceId !== AERIAL_IMAGERY_ID)
        console.error(e.error);
    });

    // Reveal the base maps only once the mask can cover them.
    const revealImagery = () => {
      if (!map.getLayer(BASEMAP_LAYER_ID) || !map.isSourceLoaded("mask"))
        return;
      for (const [id, prop, value] of BASE_REVEAL)
        if (map.getLayer(id)) map.setPaintProperty(id, prop, value);
      map.off("sourcedata", revealImagery);
    };
    map.on("sourcedata", revealImagery);

    // Set on "load": until then the style's layers don't exist, and querying them
    // logs an error on every pointer move.
    let loaded = false;

    // Click a line to select its river, else its stream, else the reach; in the sub-basin
    // view, click land to select its sub-basin; click elsewhere to clear. Hovering
    // something selectable shows a pointer. Hidden land can't be hit, so land, a river
    // or a feature clicked while sub-basins are isolated is inside them: keep the rest hidden.
    map.on("click", (e) => {
      if (!loaded) return;
      const store = useMapStore.getState();
      // In effluent mode a click on a reach of the net moves the outfall there, keeping the
      // inputs; a click anywhere else does nothing. A tap on the plume on a touch device shows
      // the reach card instead (EffluentHoverCard).
      if (store.effluent) {
        if (isTouchOnly() && plumeReachAt(map, e.point.x, e.point.y) !== null)
          return;
        const net = netReachIds(region);
        const id = net ? netReachAt(map, e.point.x, e.point.y, net) : null;
        if (id !== null) store.moveOutfall(id);
        return;
      }
      const hit = hitAt(map, region, e.point.x, e.point.y);
      const click: [number, number] = [e.lngLat.lng, e.lngLat.lat];
      // In flow mode a river with flow sections replaces the section, nearest the click.
      // Switch before selecting: select() keeps flow for the section's own river, so flow
      // never passes through "off" (which would reset the max zoom and the play state).
      if (store.flowSection && hit?.type === "selection") {
        const index = peekFlowIndex(region);
        const river = hit.selection.kind === "river" ? hit.selection.id : null;
        const id =
          index && river && riverHasFlow(index, river)
            ? nearestSection(index, river, click)
            : null;
        if (id) store.enterFlow(id, { fit: true });
      }
      if (hit?.type === "picked")
        store.pick(hit.picked, { keepIsolated: true });
      else store.select(hit?.selection ?? null, { keepIsolated: true });
      // After the selection, which clears it: the panel's "View flow" opens the section here.
      store.setLastClick(click);
      store.setClickedReachId(
        hit?.type === "selection" ? (hit.reachId ?? null) : null,
      );
    });
    // Hovering a locality also names it; the click opens its panel.
    const nameTip = new Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 10,
      className: "locality-tip",
    });
    const onHover = (e: MapMouseEvent) => {
      if (!loaded) return;
      const hit = hitAt(map, region, e.point.x, e.point.y);
      map.getCanvas().style.cursor = hit ? "pointer" : "";
      if (hit?.type === "picked" && hit.picked.kind === "locality") {
        nameTip
          .setLngLat(map.unproject(e.point))
          .setText(hit.picked.name)
          .addTo(map);
      } else {
        nameTip.remove();
      }
    };
    map.getCanvas().addEventListener("mouseleave", () => nameTip.remove());
    map.on("mousemove", onHover);
    if (process.env.NEXT_PUBLIC_E2E === "1") window.__mapHover = onHover;

    const fitTo = (bbox: [number, number, number, number]) =>
      map.fitBounds(bbox, {
        padding: selectionPadding(),
        maxZoom: 11,
        duration: 800,
      });

    map.on("load", () => {
      loaded = true;
      const s = useMapStore.getState();
      applyState(map, region, s);
      if (s.focus && !s.flowSection) fitTo(s.focus.bbox);
      setFlowMap(map);
    });
    const unsubscribe = useMapStore.subscribe((s, prev) => {
      if (!loaded) return;
      // Flow mode owns the camera (FlowController); a river fit would pull it out of the close-up.
      if (s.focus && s.focus !== prev.focus && !s.flowSection)
        fitTo(s.focus.bbox);
      if (s.units !== prev.units) scale.setUnit(s.units);
      // Only style state needs applying; other store fields don't touch the map.
      if (
        s.visibleLand === prev.visibleLand &&
        s.hideEndorheic === prev.hideEndorheic &&
        s.theme === prev.theme &&
        s.selection === prev.selection &&
        s.viewMode === prev.viewMode &&
        s.isolatedIds === prev.isolatedIds &&
        s.layers === prev.layers &&
        s.baseLayer === prev.baseLayer &&
        (s.flowSection === null) === (prev.flowSection === null) &&
        (s.effluent === null) === (prev.effluent === null)
      )
        return;
      setIdle(false);
      applyState(map, region, s, prev);
    });

    return () => {
      unsubscribe();
      if (process.env.NEXT_PUBLIC_E2E === "1") {
        delete window.__map;
        delete window.__mapHover;
      }
      setFlowMap(null);
      setMainMap(null);
      keepCameraHash();
      map.remove();
      mapRef.current = null;
    };
  }, [supported, region]);

  if (!supported) {
    return (
      <div className="text-muted flex h-full items-center justify-center p-6 text-center">
        {t("webglError")}
      </div>
    );
  }

  return (
    <>
      {/* MapLibre sets position: relative on its container, so size it from a wrapper. */}
      <div className="absolute inset-0">
        <div
          ref={container}
          className="h-full w-full"
          data-testid="map"
          data-map-idle="false"
        />
      </div>
      <FlowController map={flowMap} padding={selectionPadding} />
      <EffluentController map={flowMap} />
      <EffluentHoverCard map={flowMap} />
      <MapToolbar
        onZoomIn={() => mapRef.current?.zoomIn()}
        onZoomOut={() => mapRef.current?.zoomOut()}
      />
    </>
  );
}
