"""Generate the nqn flow zoom allowlist from the published stations and IGN tile alpha."""

import argparse
import csv
import io
import json
import math
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from itertools import pairwise, zip_longest
from pathlib import Path
from threading import Lock
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener

from PIL import Image

WORK = Path("data/work/nqn/i1-2")
MAX_REQUESTS = 1500
WORKERS = 2
ZOOM = 16
TILE_SIZE = 256
SOURCE = "IGN mosaicos_vuelos (EPSG:3857)"


def course_is_opaque(course, tile_alpha):
    """A mixed tile is acceptable only when every course pixel on it is opaque."""
    return bool(course) and all(
        (alpha := tile_alpha(key)) is not None
        and all(alpha.getpixel(pixel) == 255 for pixel in pixels)
        for key, pixels in course.items()
    )


def world_pixel(lon, lat):
    size = TILE_SIZE * 2**ZOOM
    return (
        (lon + 180) / 360 * size,
        (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * size,
    )


def crossings(start, end):
    if start != end:
        for line in range(math.floor(min(start, end)) + 1, math.ceil(max(start, end))):
            yield (line - start) / (end - start)


def course_pixels(stations):
    """Walk each projected station interval at every pixel-grid crossing."""
    course = {}
    points = [
        world_pixel(lon, lat)
        for lon, lat in zip(stations["lon"], stations["lat"], strict=True)
    ]
    if len(points) < 2:
        raise ValueError("course has fewer than two stations")
    for (x, y), (end_x, end_y) in pairwise(points):
        breaks = sorted({0, 1, *crossings(x, end_x), *crossings(y, end_y)})
        samples = [0, *((a + b) / 2 for a, b in pairwise(breaks)), 1]
        for t in samples:
            tx, px = divmod(math.floor(x + t * (end_x - x)), TILE_SIZE)
            ty, py = divmod(math.floor(y + t * (end_y - y)), TILE_SIZE)
            course.setdefault((tx, ty), set()).add((px, py))
    return course


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *_args, **_kwargs):
        return None


def get(url):
    request = Request(url, headers={"User-Agent": "Basin research client"})
    with build_opener(NoRedirect()).open(request, timeout=15) as response:
        return response.read()


class Tiles:
    def __init__(self, template, cache, checked, prior_requests):
        self.template = template
        self.cache = cache
        self.cache.mkdir(parents=True, exist_ok=True)
        self.checked = checked
        self.prior_requests = prior_requests
        self.requested = 0
        self.flow_requests = 0
        self.cached = 0
        self.errors = []
        self.stop = None
        self.lock = Lock()

    def fetch(self, url, *, flow=False):
        with self.lock:
            used = self.prior_requests + self.requested + self.flow_requests
            if used >= MAX_REQUESTS and not self.stop:
                self.stop = "request budget reached"
            if self.stop:
                return None
            if flow:
                self.flow_requests += 1
            else:
                self.requested += 1
        return get(url)

    def record_error(self, label, error):
        with self.lock:
            self.errors.append(f"{label}: {error}")
            if isinstance(error, HTTPError) and error.code in (403, 429):
                self.stop = f"HTTP {error.code}"
            elif len(self.errors) >= 3 and not self.stop:
                self.stop = "three request or decoding errors"

    def alpha(self, key):
        x, y = key
        path = self.cache / f"{ZOOM}-{x}-{y}.png"
        try:
            if not path.exists():
                for research_tile in (
                    WORK / f"tile-{ZOOM}-{x}-{y}.png",
                    WORK / "coverage-tiles" / path.name,
                ):
                    if not research_tile.is_file():
                        continue
                    tile_date = date.fromtimestamp(research_tile.stat().st_mtime)
                    if tile_date.isoformat() == self.checked:
                        path = research_tile
                        break
            if path.exists():
                with self.lock:
                    self.cached += 1
                data = path.read_bytes()
            else:
                data = self.fetch(self.template.format(z=ZOOM, x=x, y=y))
                if data is None:
                    return None
            with Image.open(io.BytesIO(data)) as image:
                if image.size != (TILE_SIZE, TILE_SIZE):
                    raise ValueError(f"unexpected tile size {image.size}")
                alpha = image.convert("RGBA").getchannel("A")
            if not path.exists():
                path.write_bytes(data)
            return alpha
        except (OSError, ValueError) as error:
            self.record_error(f"{ZOOM}/{x}/{y}", error)
            return None


def candidates(index):
    with (WORK / "sections.csv").open() as source:
        positives = {row["section"] for row in csv.DictReader(source) if row["z10"] == "yes"}
    limay = []
    other_rivers = []
    for river in index["rivers"]:
        sections = river["sections"]
        neighbors = {i + offset for i, s in enumerate(sections) if s["id"] in positives
                     for offset in (-1, 0, 1)}
        selection = [(river["slug"], s) for i, s in enumerate(sections) if i in neighbors]
        if river["slug"] == "limay":
            limay = selection
        elif selection:
            other_rivers.append(selection)
    # Check the owner's active priority first, then share the remaining budget across rivers.
    return limay + [
        candidate
        for batch in zip_longest(*other_rivers)
        for candidate in batch
        if candidate is not None
    ]


def write_coverage(report):
    """Write the browser allowlist from observed full-course verdicts."""
    metadata = {key: report[key] for key in ("checked", "source", "zoom")}
    covered = sorted(
        section_id
        for sections in report["sections"].values()
        for section_id, verdict in sections.items()
        if verdict == "covered"
    )
    Path("regions/nqn/imagery-coverage.json").write_text(
        json.dumps({**metadata, "coveredSections": covered}, indent=2) + "\n"
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("published_flow", help="Versioned public flow directory URL or local copy")
    parser.add_argument(
        "--prior-requests", type=int, default=0,
        help="Reserve part of the 1,500-request budget for earlier probes",
    )
    options = parser.parse_args()
    if not 0 <= options.prior_requests < MAX_REQUESTS:
        parser.error("--prior-requests must be between 0 and 1,499")
    published = options.published_flow.rstrip("/")
    checked = date.today().isoformat()
    template = json.loads(Path("regions/nqn/imagery.config.json").read_text())["url"]
    tiles = Tiles(template, WORK / f"coverage-tiles-{checked}", checked, options.prior_requests)

    def read_flow(filename):
        if published.startswith("https://"):
            return tiles.fetch(f"{published}/{filename}", flow=True)
        return (Path(published) / filename).read_bytes()

    try:
        index = json.loads(read_flow("index.json"))
    except (OSError, ValueError) as error:
        raise SystemExit(f"Cannot read the published index: {error}") from error
    if index["region"] != "nqn":
        raise ValueError("published index must be for nqn")
    cache = {}
    report = {river["slug"]: {} for river in index["rivers"]}

    def tile_alpha(key):
        return cache.get(key)

    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        for river, entry in candidates(index):
            section_id = entry["id"]
            if not re.fullmatch(r"[a-z0-9-]+-\d{3}", section_id):
                raise ValueError(f"invalid section ID {section_id}")
            if tiles.stop:
                report[river][section_id] = "unchecked"
                continue
            try:
                payload = read_flow(f"{section_id}.json")
                if payload is None:
                    report[river][section_id] = "unchecked"
                    continue
                section = json.loads(payload)
                if section["id"] != section_id:
                    raise ValueError("published section ID does not match the index")
                pixels = course_pixels(section["stations"])
            except (OSError, ValueError, KeyError, TypeError) as error:
                tiles.record_error(section_id, error)
                report[river][section_id] = "unverified"
                continue
            verdict = "covered"
            keys = list(pixels)
            # Screen the two ends and midpoint first, then prove opacity in every intervening tile.
            order = list(dict.fromkeys([keys[0], keys[-1], keys[len(keys) // 2], *keys]))
            for key in order:
                if key not in cache:
                    # Warm one following tile while the current tile is in flight.
                    batch = [key] + [k for k in order if k != key and k not in cache][:1]
                    cache.update(zip(batch, pool.map(tiles.alpha, batch), strict=True))
                alpha = tile_alpha(key)
                if alpha is None:
                    verdict = "unverified"
                elif not course_is_opaque({key: pixels[key]}, tile_alpha):
                    verdict = "transparent" if alpha.getextrema()[1] == 0 else "edge"
                else:
                    continue
                break
            report[river][section_id] = verdict
            print(section_id, verdict, tiles.requested, flush=True)

    metadata = {"checked": checked, "source": SOURCE, "zoom": ZOOM}
    details = {
        **metadata,
        "index": published,
        "requests": tiles.requested + tiles.flow_requests,
        "imageryRequests": tiles.requested,
        "flowRequests": tiles.flow_requests,
        "reservedPriorRequests": tiles.prior_requests,
        "cachedTiles": tiles.cached,
        "stop": tiles.stop,
        "errors": tiles.errors,
        "sections": report,
    }
    (WORK / "coverage-report.json").write_text(json.dumps(details, indent=2) + "\n")
    if tiles.stop and tiles.stop != "request budget reached":
        raise SystemExit(f"Coverage stopped: {tiles.stop}; see coverage-report.json")
    write_coverage(details)


if __name__ == "__main__":
    main()
