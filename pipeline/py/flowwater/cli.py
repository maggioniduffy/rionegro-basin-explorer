"""
pipeline:flow-water — water network of the flow sections from Sentinel-2 and GLO-30 (F2, batches F3).
Needs regions/<id>/flow-water.config.json and public/flow/<id>/ (pipeline:flow-sections).

    flowwater --region <id> [--only id1,limay-076..limay-102] [--rivers limay,negro] [--force] [--reselect] [--report-only]

--region is required (no default region). Without --only and --rivers every section of
public/flow/<id>/index.json is processed; the two combine as a union. A section whose outputs are up
to date (inputsHash of the config, scene lock, section file, lakes file and FLOWWATER_VERSION) is skipped unless
--force or --reselect. Writes, atomically, data/work/<id>/flow-water/out/<section>.net.json, .qa.geojson
and .report.json (deterministic, no timings), then rebuilds report.json from every out/*.report.json
(run timings only under lastRun) and flow-water.log there.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import logging
import sys
import time
from collections.abc import Callable

from shapely.ops import unary_union

from flowwater.acquire import acquire, acquire_on_grid, lake_grid_report, prepare_lake
from flowwater.config import (
    RANGE, Config, LakeDefinition, LakeGroup, expand_range, load_config, load_index, load_lake_polygons,
)
from flowwater.contract import _write, out_dir, write_section
from flowwater.network import build_network
from flowwater.paths import config_path, flow_dir, work_dir
from flowwater.water import run_water

log = logging.getLogger("flowwater")

# Bump whenever the output logic changes (water, network, contract): it invalidates every inputsHash.
FLOWWATER_VERSION = "f3.2.0"


def _die(msg: str) -> "None":
    print(msg, file=sys.stderr)
    raise SystemExit(2)


def select_ids(ids: list[str], where: dict[str, tuple[str, int]], only: str | None,
               rivers: str | None, lakes: dict[str, LakeDefinition] | None = None) -> list[str]:
    """Use lake nets for implicit members and keep any explicitly requested section."""
    groups = lakes or {}
    by_member = {member: sid for sid, group in groups.items() for member in group.sections}
    explicit: set[str] = set()
    unknown = []
    for item in (x.strip() for x in (only or "").split(",") if x.strip()):
        if RANGE.fullmatch(item):
            try:
                explicit.update(expand_range(item, where))
            except ValueError as e:
                _die(str(e))
        elif item in where or item in groups:
            explicit.add(item)
        else:
            unknown.append(item)
    if unknown:
        _die(f"unknown section ids: {', '.join(unknown)}")
    chosen = explicit.copy()
    if not only and not rivers:
        chosen.update(by_member.get(sid, sid) for sid in ids)
    elif rivers:
        slugs = [x.strip() for x in rivers.split(",") if x.strip()]
        bad = [x for x in slugs if x not in {r for r, _ in where.values()}]
        if bad:
            _die(f"unknown river slugs: {', '.join(bad)}")
        chosen.update(by_member.get(i, i) for i, (r, _) in where.items() if r in slugs)
    ordered = dict.fromkeys(i for sid in ids for i in (by_member.get(sid, sid), sid) if i in chosen)
    return list(ordered)


def inputs_hash(region: str, sid: str, lake: LakeGroup | None = None) -> str | None:
    """Hash the config, pinned scenes, course files, HydroLAKES input and pipeline version.

    A group adds its selected polygon and all member courses. Return None without a scene lock.
    """
    lock = work_dir(region) / "cache" / sid / "scenes.lock.json"
    if not lock.is_file():
        return None
    cfg = json.dumps(json.loads(config_path(region).read_text()), sort_keys=True, separators=(",", ":"))
    h = hashlib.sha256()
    lakes = work_dir(region).parent / "lakes" / "lakes.geojson"  # lakeIoU reads it
    course_parts = ((flow_dir(region) / f"{member}.json").read_bytes()
                    for member in (lake.sections if lake else (sid,)))
    for part in (FLOWWATER_VERSION.encode(), cfg.encode(), lock.read_bytes(), *course_parts,
                 hashlib.sha256(lakes.read_bytes()).digest() if lakes.is_file() else b"",
                 *((lake.polygon.wkb,) if lake else ())):
        h.update(len(part).to_bytes(8, "big"))
        h.update(part)
    return h.hexdigest()


def section_report_path(region: str, sid: str):
    return out_dir(region) / f"{sid}.report.json"


def up_to_date(region: str, sid: str, lake: LakeGroup | None = None) -> bool:
    out, rp = out_dir(region), section_report_path(region, sid)
    if not all(p.is_file() for p in (out / f"{sid}.net.json", out / f"{sid}.qa.geojson", out / f"{sid}.water.tif", rp)):
        return False
    h = inputs_hash(region, sid, lake)
    try:
        return h is not None and json.loads(rp.read_text()).get("inputsHash") == h
    except ValueError:
        return False


def _dump(obj) -> bytes:
    return (json.dumps(obj, indent=2, sort_keys=True) + "\n").encode()


def rebuild_report(region: str, last_run: dict) -> bool:
    """report.json from every out/*.report.json (sorted by id), so batches accumulate."""
    sections = {}
    for p in sorted(out_dir(region).glob("*.report.json")):
        sections[p.name[: -len(".report.json")]] = json.loads(p.read_text())
    ok = all("error" not in s and s.get("looks") for s in sections.values())
    report = {
        "ok": ok,
        "region": region,
        "sections": sections,
        "totals": {
            "sections": len(sections),
            "failed": sum("error" in s for s in sections.values()),
            "looks": sum(len(s.get("looks", [])) for s in sections.values()),
            "warnings": sum(len(s.get("warnings", [])) for s in sections.values()),
            "netBytesTotal": sum(s.get("out", {}).get("netBytes", 0) for s in sections.values()),
        },
        "lastRun": last_run,
    }
    _write(work_dir(region) / "report.json", _dump(report))
    return ok


def process(cfg: Config, region: str, sid: str, reselect: bool,
            report_lake_grid: Callable[[str, dict], None], *, lake: LakeGroup | None = None) -> dict:
    """Run one section; returns its (deterministic) report. Raises on failure."""
    if lake is None:
        st = acquire(cfg, region, sid, reselect)
        grid_report = {"crs": st.grid.crs, "height": st.grid.height, "width": st.grid.width}
    else:
        cfg, grid, course, aoi, polygon = prepare_lake(cfg, region, lake)
        grid_report = lake_grid_report(cfg, grid)
        report_lake_grid(sid, grid_report)
        if grid_report["estimatedPeakMiB"] > cfg.lake_memory_budget_mib:
            raise ValueError(f"{sid}: estimated peak {grid_report['estimatedPeakMiB']} MiB exceeds "
                             f"lakeMemoryBudgetMiB ({cfg.lake_memory_budget_mib:g} MiB)")
        st = acquire_on_grid(cfg, sid, grid, course, aoi, work_dir(region) / "cache" / sid,
                             reselect, lake=True)
    h = inputs_hash(region, sid, lake)  # after acquire: the lock exists now
    wr = run_water(cfg, region, st) if st.looks else None
    if lake is not None and wr is not None:
        detected = unary_union([poly for _, poly in wr.reservoirs])
        wr.stats["lakeIoU"] = round(detected.intersection(polygon).area / detected.union(polygon).area, 3)
        wr.stats["lakes"] = [entry for entry in wr.stats["lakes"] if entry["id"] == lake.hylak_id]
        wr.stats["waterTouchesGridBorder"] = bool(wr.water[0, :].any() or wr.water[-1, :].any()
                                                 or wr.water[:, 0].any() or wr.water[:, -1].any())
    net = build_network(cfg, st, wr) if wr is not None else None
    out = write_section(cfg, region, st, wr, net) if net is not None else None
    rep = {
        "looks": [{"date": lk.date, "itemIds": lk.item_ids, "validFraction": f}
                  for lk, f in zip(st.looks, st.look_valid_fraction)],
        "demCoverage": st.dem_coverage,
        "grid": grid_report,
        "warnings": st.warnings,
    }
    log.info("%s: %d looks, grid %dx%d, DEM %.3f", sid, len(st.looks), st.grid.height,
             st.grid.width, st.dem_coverage)
    if wr is not None:
        rep["water"] = wr.stats
        rep["network"] = net.stats
        rep["out"] = out
        rep["inputsHash"] = h
        log.info("%s: water %.3f km2, reservoir %.3f km2, %d reservoirs, lakeIoU %s", sid,
                 wr.stats["waterKm2"], wr.stats["reservoirKm2"], len(wr.reservoirs), wr.stats["lakeIoU"])
        log.info("%s: network %s", sid, net.stats)
    return rep


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="flowwater", description=__doc__.strip().splitlines()[0])
    ap.add_argument("--region", required=True)
    ap.add_argument("--only", help="comma-separated sections, ranges (limay-076..limay-102), and lake IDs (lake-981)")
    ap.add_argument("--rivers", help="comma-separated river slugs (all their sections)")
    ap.add_argument("--force", action="store_true", help="reprocess sections whose outputs are up to date")
    ap.add_argument("--reselect", action="store_true", help="redo the STAC search and rewrite the scene locks")
    ap.add_argument("--report-only", action="store_true",
                    help="only rebuild report.json from the out/*.report.json present (no processing, no downloads)")
    args = ap.parse_args(argv)

    all_ids, where = load_index(args.region)
    cfg = load_config(args.region, where=where)
    ids = select_ids(all_ids, where, args.only, args.rivers, cfg.lakes)
    lakes = {} if args.report_only else load_lake_polygons(args.region, cfg.lakes, ids)

    wd = work_dir(args.region)
    wd.mkdir(parents=True, exist_ok=True)
    out_dir(args.region).mkdir(parents=True, exist_ok=True)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s",
                        handlers=[logging.StreamHandler(sys.stdout),
                                  logging.FileHandler(wd / "flow-water.log", mode="w")])
    logging.getLogger("rasterio").setLevel(logging.WARNING)  # per-open boto3 notices
    if args.report_only:
        ok = rebuild_report(args.region, {"sectionsInRun": [], "skipped": [], "processed": [], "failed": [],
                                          "interrupted": False, "force": False, "reportOnly": True})
        log.info("report only: ok=%s", ok)
        return 0  # failed sections are filtered by flow-net-publish, not by this exit code
    log.info("region %s: %d sections in this run", args.region, len(ids))

    skipped, processed, failed = [], [], []
    interrupted = False
    lake_grids = {}

    def report_run() -> bool:
        return rebuild_report(args.region, {
            "sectionsInRun": ids, "skipped": skipped, "processed": processed, "failed": failed,
            "interrupted": interrupted, "force": bool(args.force or args.reselect),
            **({"lakeGrids": lake_grids} if lake_grids else {}),
        })

    def report_lake_grid(sid: str, grid: dict) -> None:
        lake_grids[sid] = grid
        log.info("%s grid before band reads: %s", sid, grid)
        report_run()

    try:
        for sid in ids:
            lake = lakes.get(sid)
            if not (args.force or args.reselect) and up_to_date(args.region, sid, lake):
                log.info("%s: up to date", sid)
                skipped.append(sid)
                continue
            rp = section_report_path(args.region, sid)
            rp.unlink(missing_ok=True)  # an interrupted run must not leave a valid report beside new outputs
            t0 = time.monotonic()
            try:
                rep = process(cfg, args.region, sid, args.reselect, report_lake_grid, lake=lake)
            except Exception as e:  # keep going: the report lists the failed section
                log.exception("section %s failed", sid)
                rep = {"error": f"{type(e).__name__}: {e}"}
                if sid in lake_grids:
                    rep["grid"] = lake_grids[sid]
                failed.append(sid)
            else:
                processed.append({"id": sid, "elapsedS": round(time.monotonic() - t0, 1)})
            _write(rp, _dump(rep))
    except KeyboardInterrupt:
        interrupted = True
        log.warning("interrupted: sections written so far stay valid")
    ok = report_run()
    log.info("report: ok=%s (%d processed, %d skipped, %d failed)", ok, len(processed), len(skipped),
             len(failed))
    if interrupted:
        return 130
    return 0 if ok and not failed else 1
