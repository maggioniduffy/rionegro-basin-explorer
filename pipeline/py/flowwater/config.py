"""Load and validate regions/<region>/flow-water.config.json."""

import copy
import json
import math
import re
import sys
from dataclasses import dataclass, field, replace

from shapely.geometry import MultiPolygon, Polygon, shape

from flowwater.paths import config_path, flow_dir, work_dir

RANGE = re.compile(r"^(.+)\.\.(.+)$")


@dataclass(frozen=True)
class StacConfig:
    url: str
    collection: str
    datetime: str
    max_cloud_pct: float
    looks: int


@dataclass(frozen=True)
class WaterConfig:
    scl_valid: tuple[int, ...]
    mndwi_min: float
    ndvi_max: float
    min_freq: float
    min_valid_looks: int
    closing_px: int
    min_island_m2: float
    keep_corridor_m: float
    dark_nir_max: float = 0
    dark_swir_max: float = 0


@dataclass(frozen=True)
class ReservoirConfig:
    min_half_width_m: float
    min_area_km2: float
    simplify_m: float


@dataclass(frozen=True)
class NetworkConfig:
    spur_min_px: float
    spur_width_factor: float
    min_branch_width_m: float
    min_component_m: float
    port_touch_m: float
    connector_max_m: float
    orient_min_m: float
    dem_min_drop_m: float
    capacity_exponent: float
    chaikin_iterations: int
    simplify_m: float
    cover_tol_m: float


@dataclass(frozen=True)
class LakeDefinition:
    hylak_id: int
    sections: tuple[str, ...]
    resolution_m: float | None


@dataclass(frozen=True)
class LakeGroup(LakeDefinition):
    polygon: Polygon | MultiPolygon


@dataclass(frozen=True)
class Config:
    crs: str
    resolution_m: float
    corridor_m: float
    water: WaterConfig
    reservoir: ReservoirConfig
    network: NetworkConfig
    stac: StacConfig
    dem_url_template: str
    lake_margin_m: float = 500
    lake_memory_budget_mib: float = 4096
    lakes: dict[str, LakeDefinition] = field(default_factory=dict)


def _fail(msg: str) -> "None":
    print(msg, file=sys.stderr)
    raise SystemExit(2)


def load_index(region: str) -> tuple[list[str], dict[str, tuple[str, int]]]:
    """Section ids in index order and each id's river and position."""
    index = flow_dir(region) / "index.json"
    if not index.is_file():
        _fail(f"{index} not found: run pipeline:flow-sections for {region} first")
    where = {
        s["id"]: (r["slug"], s["index"])
        for r in json.loads(index.read_text())["rivers"] for s in r["sections"]
    }
    return list(where), where


def expand_range(item: str, where: dict[str, tuple[str, int]]) -> list[str]:
    match = RANGE.fullmatch(item)
    if not match:
        raise ValueError(f"expected an inclusive section range, got {item!r}")
    a, b = match.groups()
    bad = [x for x in (a, b) if x not in where]
    if bad:
        raise ValueError(f"unknown section ids in range {item}: {', '.join(bad)}")
    (ra, ia), (rb, ib) = where[a], where[b]
    if ra != rb:
        raise ValueError(f"range {item} mixes rivers ({ra}, {rb}): a range stays within one river")
    if ia > ib:
        raise ValueError(f"range {item} is reversed: {a} comes after {b}")
    return sorted((sid for sid, (r, i) in where.items() if r == ra and ia <= i <= ib),
                  key=lambda sid: where[sid][1])


def _parse_lakes(definitions: list[dict], where: dict[str, tuple[str, int]]
                 ) -> dict[str, LakeDefinition]:
    lakes = {}
    members: set[str] = set()
    for group in definitions:
        hylak = group["hylakId"]
        sid = group["id"]
        if type(hylak) is not int or hylak <= 0 or sid != f"lake-{hylak}":
            raise ValueError(f"invalid lake id {sid!r}: expected lake-<positive hylakId>")
        if sid in where or sid in lakes:
            raise ValueError(f"duplicate lake id {sid}")
        sections = tuple(expand_range(group["sections"], where))
        overlap = members.intersection(sections)
        if overlap:
            raise ValueError(f"sections in multiple lake groups: {', '.join(sorted(overlap))}")
        resolution = group.get("resolutionM")
        if "resolutionM" in group and (type(resolution) not in (float, int)
                                        or not math.isfinite(resolution) or resolution <= 0):
            raise ValueError(f"{sid}: resolutionM must be finite and positive")
        lakes[sid] = LakeDefinition(hylak, sections, resolution)
        members.update(sections)
    return lakes


def load_lake_polygons(region: str, definitions: dict[str, LakeDefinition],
                       selected: list[str]) -> dict[str, LakeGroup]:
    """Resolve HydroLAKES geometry only for selected virtual sections."""
    groups = {sid: definitions[sid] for sid in selected if sid in definitions}
    if not groups:
        return {}
    lake_file = work_dir(region).parent / "lakes" / "lakes.geojson"
    if not lake_file.is_file():
        _fail(f"{lake_file} is required by selected lake groups: run pipeline:lakes for {region} first")
    hylak_ids = {group.hylak_id for group in groups.values()}
    try:
        geometries = {feature["properties"]["id"]: feature["geometry"]
                      for feature in json.loads(lake_file.read_text())["features"]
                      if feature["properties"]["id"] in hylak_ids}
        lakes = {}
        for sid, group in groups.items():
            hylak = group.hylak_id
            if hylak not in geometries:
                _fail(f"hylakId {hylak} not found in {lake_file}")
            polygon = shape(geometries[hylak])
            if not polygon.is_valid:
                polygon = polygon.buffer(0)
            if not isinstance(polygon, (Polygon, MultiPolygon)) or polygon.is_empty:
                _fail(f"hylakId {hylak} has no polygon in {lake_file}")
            lakes[sid] = LakeGroup(hylak, group.sections, group.resolution_m, polygon)
        return lakes
    except (KeyError, TypeError, ValueError) as e:
        _fail(f"{lake_file}: {e}")


def parse_overrides(items: list[str]) -> dict[str, object]:
    """CLI `key=value` strings -> {dotted key: value}; the value is JSON when it parses, else the raw string."""
    out: dict[str, object] = {}
    for item in items:
        key, eq, val = item.partition("=")
        if not eq or not key:
            _fail(f"override {item!r}: expected key=value")
        try:
            out[key] = json.loads(val)
        except ValueError:
            out[key] = val
    return out


def _apply_overrides(raw: dict, overrides: dict[str, object]) -> dict:
    """Deep copy of `raw` with each dotted key replaced; the key must name an existing leaf."""
    out = copy.deepcopy(raw)
    for key, val in overrides.items():
        *parents, leaf = key.split(".")
        node = out
        for seg in parents:
            node = node.get(seg) if isinstance(node, dict) else None
        if not isinstance(node, dict) or leaf not in node or isinstance(node[leaf], dict):
            _fail(f"unknown config override {key!r}")
        node[leaf] = val
    return out


def load_config(region: str, overrides: dict[str, object] | None = None, *,
                where: dict[str, tuple[str, int]] | None = None) -> Config:
    """Load settings and expand lake membership when a section index is supplied."""
    path = config_path(region)
    if not path.is_file():
        _fail(f"region {region} has no flow-water.config.json")
    raw = json.loads(path.read_text())
    if overrides:
        raw = _apply_overrides(raw, overrides)
    cfg = parse_config(raw, path)
    definitions = raw.get("lakes", [])
    if not isinstance(definitions, list):
        _fail(f"{path}: lakes must be a list")
    if not definitions or where is None:
        return cfg
    try:
        return replace(cfg, lakes=_parse_lakes(definitions, where))
    except (KeyError, TypeError, ValueError) as e:
        _fail(f"{path}: {e}")


def parse_config(raw: dict, path) -> Config:
    """Build and validate a Config from the raw JSON dict; `path` only names the source in messages."""
    try:
        s = raw["stac"]
        w, rv, nw = raw["water"], raw["reservoir"], raw["network"]
        cfg = Config(
            crs=str(raw["crs"]),
            resolution_m=float(raw["resolutionM"]),
            corridor_m=float(raw["corridorM"]),
            water=WaterConfig(
                scl_valid=tuple(int(c) for c in w["sclValid"]),
                mndwi_min=float(w["mndwiMin"]),
                ndvi_max=float(w["ndviMax"]),
                min_freq=float(w["minFreq"]),
                min_valid_looks=int(w["minValidLooks"]),
                closing_px=int(w["closingPx"]),
                min_island_m2=float(w["minIslandM2"]),
                keep_corridor_m=float(w["keepCorridorM"]),
                dark_nir_max=float(w.get("darkNirMax", 0)),
                dark_swir_max=float(w.get("darkSwirMax", 0)),
            ),
            reservoir=ReservoirConfig(
                min_half_width_m=float(rv["minHalfWidthM"]),
                min_area_km2=float(rv["minAreaKm2"]),
                simplify_m=float(rv["simplifyM"]),
            ),
            network=NetworkConfig(
                spur_min_px=float(nw["spurMinPx"]),
                spur_width_factor=float(nw["spurWidthFactor"]),
                min_branch_width_m=float(nw["minBranchWidthM"]),
                min_component_m=float(nw["minComponentM"]),
                port_touch_m=float(nw["portTouchM"]),
                connector_max_m=float(nw["connectorMaxM"]),
                orient_min_m=float(nw["orientMinM"]),
                dem_min_drop_m=float(nw["demMinDropM"]),
                capacity_exponent=float(nw["capacityExponent"]),
                chaikin_iterations=int(nw["chaikinIterations"]),
                simplify_m=float(nw["simplifyM"]),
                cover_tol_m=float(nw["coverTolM"]),
            ),
            stac=StacConfig(
                url=str(s["url"]),
                collection=str(s["collection"]),
                datetime=str(s["datetime"]),
                max_cloud_pct=float(s["maxCloudPct"]),
                looks=int(s["looks"]),
            ),
            dem_url_template=str(raw["dem"]["urlTemplate"]),
            lake_margin_m=float(raw.get("lakeMarginM", 500)),
            lake_memory_budget_mib=float(raw.get("lakeMemoryBudgetMiB", 4096)),
        )
    except KeyError as e:
        _fail(f"{path}: missing key {e}")
    if not math.isfinite(cfg.lake_margin_m) or cfg.lake_margin_m < 0:
        _fail(f"{path}: lakeMarginM must be finite and non-negative")
    if not math.isfinite(cfg.lake_memory_budget_mib) or cfg.lake_memory_budget_mib <= 0:
        _fail(f"{path}: lakeMemoryBudgetMiB must be finite and positive")
    if cfg.resolution_m <= 0 or cfg.corridor_m <= 0 or cfg.stac.looks < 1:
        _fail(f"{path}: resolutionM, corridorM and stac.looks must be positive")
    w, rv = cfg.water, cfg.reservoir
    if not w.scl_valid or any(not 0 <= c <= 11 for c in w.scl_valid):
        _fail(f"{path}: water.sclValid must list SCL classes 0..11")
    if not (-1 <= w.mndwi_min <= 1 and -1 <= w.ndvi_max <= 1 and 0 < w.min_freq <= 1):
        _fail(f"{path}: water.mndwiMin/ndviMax must be in [-1, 1] and minFreq in (0, 1]")
    if not (0 <= w.dark_nir_max <= 1 and 0 <= w.dark_swir_max <= 1):
        _fail(f"{path}: water.darkNirMax/darkSwirMax must be reflectances in [0, 1]")
    if not 1 <= w.min_valid_looks <= cfg.stac.looks:
        _fail(f"{path}: water.minValidLooks must be between 1 and stac.looks")
    if w.closing_px < 1 or w.min_island_m2 < 0 or w.keep_corridor_m <= 0:
        _fail(f"{path}: water.closingPx >= 1, minIslandM2 >= 0 and keepCorridorM > 0 required")
    if rv.min_half_width_m <= 0 or rv.min_area_km2 < 0 or rv.simplify_m < 0:
        _fail(f"{path}: reservoir.minHalfWidthM > 0, minAreaKm2 >= 0 and simplifyM >= 0 required")
    nw = cfg.network
    if min(nw.spur_min_px, nw.spur_width_factor, nw.min_branch_width_m, nw.min_component_m,
           nw.port_touch_m, nw.connector_max_m, nw.orient_min_m, nw.dem_min_drop_m,
           nw.capacity_exponent, nw.simplify_m, nw.cover_tol_m) < 0 or nw.chaikin_iterations < 0:
        _fail(f"{path}: network values must be non-negative")
    if nw.capacity_exponent <= 0:
        _fail(f"{path}: network.capacityExponent must be positive")
    for k in ("{lat}", "{lon}"):
        if k not in cfg.dem_url_template:
            _fail(f"{path}: dem.urlTemplate must contain {k}")
    return cfg
