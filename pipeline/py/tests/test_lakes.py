import json
from pathlib import Path

import numpy as np
import pytest
from rasterio.transform import array_bounds
from shapely.geometry import box, mapping

from flowwater import cli, config
from flowwater.acquire import build_grid
from flowwater.cli import select_ids

CONFIG = Path(__file__).resolve().parents[3] / "regions/nqn/flow-water.config.json"


@pytest.fixture
def inputs(tmp_path, monkeypatch):
    raw = json.loads(CONFIG.read_text())
    raw["lakes"] = [{"id": "lake-9", "hylakId": 9, "sections": "limay-002..limay-003"}]
    cfg = tmp_path / "flow-water.config.json"
    (tmp_path / "lakes").mkdir()
    (tmp_path / "lakes/lakes.geojson").write_text(json.dumps({
        "features": [
            {"properties": {"id": lake}, "geometry": mapping(box(-69, -39.01, -68.95, -39))}
            for lake in (9, 10)
        ],
    }))
    index = {"rivers": [{"slug": "limay", "sections": [
        {"id": f"limay-{i:03}", "index": i} for i in range(1, 5)
    ]}]}
    (tmp_path / "index.json").write_text(json.dumps(index))
    monkeypatch.setattr(config, "flow_dir", lambda _: tmp_path)
    monkeypatch.setattr(config, "work_dir", lambda _: tmp_path / "flow-water")
    monkeypatch.setattr(config, "config_path", lambda _: cfg)
    return raw, cfg


def test_group_expansion_and_selection(inputs):
    raw, path = inputs
    path.write_text(json.dumps(raw))
    ids, where = config.load_index("nqn")
    cfg = config.load_config("nqn", where=where)
    assert cfg.lakes["lake-9"].sections == ("limay-002", "limay-003")
    assert select_ids(ids, where, None, None, cfg.lakes) == ["limay-001", "lake-9", "limay-004"]
    assert select_ids(ids, where, "limay-003,lake-9", None, cfg.lakes) == ["lake-9", "limay-003"]
    lakes = config.load_lake_polygons("nqn", cfg.lakes, ["lake-9"])
    assert lakes["lake-9"].polygon.equals(box(-69, -39.01, -68.95, -39))


def test_overlapping_groups_fail(inputs, capsys):
    raw, path = inputs
    raw["lakes"].append({"id": "lake-10", "hylakId": 10, "sections": "limay-003..limay-004"})
    path.write_text(json.dumps(raw))
    with pytest.raises(SystemExit) as exc:
        config.load_config("nqn", where=config.load_index("nqn")[1])
    assert exc.value.code == 2
    assert "limay-003" in capsys.readouterr().err


def test_explicit_section_runs_without_lakes_file(inputs, monkeypatch):
    raw, path = inputs
    path.write_text(json.dumps(raw))
    (path.parent / "lakes/lakes.geojson").unlink()
    work = path.parent / "flow-water"
    monkeypatch.setattr(cli, "work_dir", lambda _: work)
    monkeypatch.setattr(cli, "out_dir", lambda _: work / "out")
    processed = []

    def process(cfg, region, sid, reselect, report_lake_grid, *, lake):
        assert lake is None
        processed.append(sid)
        return {"looks": [{"date": "2024-01-01"}]}

    monkeypatch.setattr(cli, "process", process)
    assert cli.main(["--region", "nqn", "--only", "limay-002"]) == 0
    assert processed == ["limay-002"]
    report = json.loads((work / "report.json").read_text())
    assert report["ok"]
    assert list(report["sections"]) == ["limay-002"]


def test_grid_includes_lake_and_margin():
    raw = json.loads(CONFIG.read_text())
    raw.update(crs="EPSG:3857", corridorM=50, lakeMarginM=500)
    cfg = config.parse_config(raw, CONFIG)
    course = np.array([[0, 0], [0.001, 0]])
    lake = box(200, 300, 400, 600)
    grid, _, aoi = build_grid(cfg, course, lake)
    assert aoi.covers(lake.buffer(500))
    assert box(*array_bounds(grid.height, grid.width, grid.transform)).covers(aoi)
