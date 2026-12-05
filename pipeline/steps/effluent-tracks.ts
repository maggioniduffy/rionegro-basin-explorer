import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import * as prettier from "prettier";
import {
  parseEffluentNet,
  parseNetPieces,
  type NetReach,
} from "../../lib/effluent/schema";
import {
  effluentTracksSchema,
  type EffluentTrackRun,
  type EffluentTracks,
} from "../../lib/effluent/tracks-schema";
import { limitResources, lit, openDb, type Db } from "../lib/duckdb";
import {
  chainTrackParts,
  endpoints,
  locatePoint,
  simplifiedIndices,
  type ChainPart,
  type Point,
  type TrackPart,
} from "../lib/effluent-tracks";
import { ALBERS } from "../lib/ign";
import { REGION_ID, ROOT, regionFile, rel, workPath } from "../lib/paths";
import { writeReport } from "../lib/report";

const STEP = "effluent-tracks";
const TOLERANCE_M = 5;
const PUBLIC_THRESHOLD = 60_000;
const MAX_GZIP_BYTES = 100_000;
const PILOT_MISSING_IDS = ["aprhi:2398:0#0", "aprhi:958:0#0"];

const albers = (g: string) =>
  `ST_Transform(${g}, 'EPSG:4326', ${lit(ALBERS)}, always_xy := true)`;

type Line = { type: "LineString"; coordinates: Point[] };
type MultiLine = { type: "MultiLineString"; coordinates: Point[][] };

function readLine(value: unknown): Point[] {
  const geometry = JSON.parse(String(value)) as Line | MultiLine;
  if (geometry.type !== "LineString" || geometry.coordinates.length < 2)
    throw new Error(
      "Expected a reference LineString with at least two coordinates",
    );
  return geometry.coordinates;
}

function readParts(value: unknown): Point[][] {
  const geometry = JSON.parse(String(value)) as Line | MultiLine;
  if (geometry.type === "LineString") return [geometry.coordinates];
  if (geometry.type === "MultiLineString") return geometry.coordinates;
  throw new Error("Expected display geometry to contain line parts");
}

interface CoursePiece {
  river: string;
  order: number;
  line: Point[];
}

function distanceToEnds(point: Point, line: Point[]) {
  return Math.min(
    ...endpoints(line).map(([x, y]) => Math.hypot(point[0] - x, point[1] - y)),
  );
}

async function readCourses(db: Db, courseFile: string, linesFile: string) {
  const rows = await db.all(`
    SELECT c.pieceId, c.river, c."order", ST_AsGeoJSON(${albers("l.geom")}) AS xy
    FROM read_parquet(${lit(courseFile)}) c
    JOIN read_parquet(${lit(linesFile)}) l USING (pieceId)
    WHERE c."order" IS NOT NULL
    ORDER BY c.river, c."order", c.pieceId`);
  const entries = rows.map((row) => ({
    pieceId: String(row.pieceId),
    river: String(row.river),
    order: Number(row.order),
    line: readLine(row.xy),
  }));
  const courses = new Map<string, CoursePiece>();
  for (const [i, entry] of entries.entries()) {
    const downstream = entries[i - 1];
    const upstream = entries[i + 1];
    const [a, b] = endpoints(entry.line);
    // Order zero is at the mouth. Compare both assignments to the adjacent course pieces.
    const score = (neighbor: typeof entry | undefined, order: number) =>
      neighbor?.river === entry.river && neighbor.order === order
        ? distanceToEnds(a, neighbor.line) - distanceToEnds(b, neighbor.line)
        : 0;
    const forward =
      score(downstream, entry.order - 1) - score(upstream, entry.order + 1);
    if (forward !== 0)
      courses.set(entry.pieceId, {
        ...entry,
        line: forward > 0 ? entry.line : [...entry.line].reverse(),
      });
  }
  return courses;
}

async function readModels(db: Db, modelFile: string, reaches: NetReach[]) {
  const links = reaches
    .map(({ id, nextDown }) => `(${id}, ${nextDown})`)
    .join(", ");
  const rows = await db.all(`
    WITH models AS (SELECT * FROM read_parquet(${lit(modelFile)}))
    SELECT m.HYRIV_ID AS id, ST_AsGeoJSON(${albers("m.geom")}) AS xy,
           ST_AsGeoJSON(${albers("d.geom")}) AS downstream
    FROM (VALUES ${links}) n(id, successor)
    JOIN models m ON m.HYRIV_ID = n.id
    LEFT JOIN models d ON d.HYRIV_ID = coalesce(nullif(n.successor, 0), nullif(m.NEXT_DOWN, 0), m.HR_NEXT_DOWN)`);
  return new Map(
    rows.map((row) => {
      const line = readLine(row.xy);
      const next = row.downstream === null ? null : readLine(row.downstream);
      const [a, b] = endpoints(line);
      // Confirm HydroRIVERS' source-to-mouth vertex order against the effective next reach.
      const reverse =
        next && locatePoint(a, next).distance < locatePoint(b, next).distance;
      return [Number(row.id), reverse ? line.reverse() : line];
    }),
  );
}

function fraction(point: Point, line: Point[]) {
  const { along, length } = locatePoint(point, line);
  return length ? Math.min(1, along / length) : 0;
}

function chainEnds({ part, reversed }: ChainPart): [Point, Point] {
  const [a, b] = endpoints(part.xy);
  return reversed ? [b, a] : [a, b];
}

function courseFractions(pieces: string[], courses: Map<string, CoursePiece>) {
  const byRiver = Map.groupBy(
    [...new Set(pieces)].flatMap((id) => {
      const course = courses.get(id);
      return course ? [{ id, ...course }] : [];
    }),
    ({ river }) => river,
  );
  const spans = new Map<
    string,
    { start: number; length: number; total: number }
  >();
  for (const entries of byRiver.values()) {
    entries.sort((a, b) => b.order - a.order || a.id.localeCompare(b.id));
    const lengths = entries.map(
      ({ line }) => locatePoint(line[0]!, line).length,
    );
    const total = lengths.reduce((sum, length) => sum + length, 0);
    let start = 0;
    for (const [i, entry] of entries.entries()) {
      const length = lengths[i]!;
      spans.set(entry.id, { start, length, total });
      start += length;
    }
  }
  return spans;
}

function chainGeometry(chain: ChainPart[]) {
  const coords: Point[] = [];
  const xy: Point[] = [];
  for (const { part, reversed } of chain) {
    const points = reversed ? [...part.coords].reverse() : part.coords;
    const metric = reversed ? [...part.xy].reverse() : part.xy;
    const offset = coords.length ? 1 : 0;
    coords.push(...points.slice(offset));
    xy.push(...metric.slice(offset));
  }
  return { coords, xy };
}

function coverage(
  start: number | undefined,
  reaches: NetReach[],
  runs: Map<number, unknown>,
) {
  const byId = new Map(reaches.map((reach) => [reach.id, reach]));
  const path: number[] = [];
  const withRuns: number[] = [];
  const gaps: number[][] = [];
  let gap: number[] | undefined;
  for (let id = start; id && !path.includes(id); id = byId.get(id)?.nextDown) {
    path.push(id);
    if (runs.has(id)) {
      withRuns.push(id);
      gap = undefined;
    } else {
      if (!gap) gaps.push((gap = []));
      gap.push(id);
    }
  }
  return {
    start,
    path,
    withRuns,
    gaps: gaps.map((reachIds) => ({
      reachIds,
      modelKm: Number(
        reachIds
          .reduce((sum, id) => sum + (byId.get(id)?.lengthKm ?? 0), 0)
          .toFixed(2),
      ),
    })),
    modelKm: Number(
      path
        .reduce((sum, id) => sum + (byId.get(id)?.lengthKm ?? 0), 0)
        .toFixed(2),
    ),
    endsAtMouth: byId.get(path.at(-1) ?? 0)?.nextDown === 0,
  };
}

async function build(db: Db) {
  const netFile = regionFile("effluent-net.json");
  const displayFile = workPath("tiles/reaches.geojson");
  const courseFile = workPath("river-lines/course.parquet");
  const modelFile = workPath("rivers/reaches.parquet");
  const linesFile = workPath("lines/lines.parquet");
  const raw = JSON.parse(await readFile(netFile, "utf8"));
  const net = parseEffluentNet(raw);
  if (net.region !== REGION_ID)
    throw new Error(`${rel(netFile)} belongs to region ${net.region}`);
  const kept = parseNetPieces(raw);
  const ids = [...new Set([...kept.values()].flat())].sort();

  // Gate on exact tile IDs before reading any reference line geometry.
  await db.conn.run(`
    CREATE TEMP TABLE display AS
    SELECT piece, geom FROM ST_Read(${lit(displayFile)})
    WHERE piece IN (${ids.length ? ids.map(lit).join(", ") : "NULL"})`);
  const found = new Set(
    (await db.all("SELECT piece FROM display")).map(({ piece }) =>
      String(piece),
    ),
  );
  const missingIds = ids
    .filter((id) => !found.has(id))
    .map((pieceId) => ({
      pieceId,
      reachIds: [...kept]
        .filter(([, pieces]) => pieces.includes(pieceId))
        .map(([id]) => id)
        .sort((a, b) => a - b),
    }));
  const idMatch =
    missingIds.length === 0 ||
    (REGION_ID === "cba" &&
      missingIds.length === PILOT_MISSING_IDS.length &&
      missingIds.every(({ pieceId }, i) => pieceId === PILOT_MISSING_IDS[i]));
  if (!idMatch) {
    await writeReport(STEP, {
      ok: false,
      region: REGION_ID,
      checks: { idMatch },
      missingIds,
    });
    throw new Error(
      "Kept piece IDs do not match the display export. See report.json.",
    );
  }

  const display = new Map<string, TrackPart[]>();
  for (const row of await db.all(`
    SELECT piece, ST_AsGeoJSON(geom) AS coords, ST_AsGeoJSON(${albers("geom")}) AS xy
    FROM display ORDER BY piece`)) {
    const pieceId = String(row.piece);
    if (display.has(pieceId))
      throw new Error(`Duplicate display piece ID: ${pieceId}`);
    const metric = readParts(row.xy);
    display.set(
      pieceId,
      readParts(row.coords).map((coords, partIndex) => ({
        pieceId,
        partIndex,
        coords,
        xy: metric[partIndex]!,
      })),
    );
  }
  const courses = await readCourses(db, courseFile, linesFile);
  const models = await readModels(db, modelFile, net.reaches);
  const byReach = new Map<number, EffluentTrackRun[]>();
  const dropped: {
    reachId: number;
    pieceId: string;
    partIndex: number;
    reason: string;
  }[] = [];
  const fractionSources = { hydroRivers: 0, course: 0 };
  let agreement = 0;

  for (const { id } of [...net.reaches].sort((a, b) => a.id - b.id)) {
    const model = models.get(id);
    if (!model) throw new Error(`Missing HydroRIVERS geometry for reach ${id}`);
    const pieces = [...(kept.get(id) ?? [])].sort();
    const spans = courseFractions(
      pieces.filter((piece) => display.has(piece)),
      courses,
    );
    const parts = pieces.flatMap((piece) => display.get(piece) ?? []);
    const runs: EffluentTrackRun[] = [];
    const drop = (part: TrackPart, reason: string) => {
      dropped.push({
        reachId: id,
        pieceId: part.pieceId,
        partIndex: part.partIndex,
        reason,
      });
    };
    for (const part of parts) {
      if (part.coords.length < 2) drop(part, "fewerThanTwoVertices");
    }
    const chains = chainTrackParts(
      parts.filter(({ coords }) => coords.length >= 2),
    );
    const courseVote = ({ part, reversed }: ChainPart) => {
      const course = courses.get(part.pieceId);
      if (!course) return 0;
      const [a, b] = chainEnds({ part, reversed });
      return Math.sign(fraction(b, course.line) - fraction(a, course.line));
    };
    for (const chain of chains) {
      const votes = new Set(chain.map(courseVote).filter(Boolean));
      // A shared vertex can connect distinct courses. Keep their pieces separate if they disagree.
      const candidates = votes.size > 1 ? chain.map((part) => [part]) : [chain];
      for (const candidate of candidates) {
        const a = chainEnds(candidate[0]!)[0];
        const b = chainEnds(candidate.at(-1)!)[1];
        const af = fraction(a, model);
        const bf = fraction(b, model);
        const direction =
          candidate.map(courseVote).find(Boolean) ?? Math.sign(bf - af);
        if (direction === 0) {
          for (const { part } of candidate) drop(part, "ambiguousDirection");
          continue;
        }

        const reversed = direction < 0;
        let [startFrac, endFrac] = reversed ? [bf, af] : [af, bf];
        const agrees = startFrac < endFrac;
        if (!agrees) {
          const first = (reversed ? candidate.at(-1) : candidate[0])!.part
            .pieceId;
          const last = (reversed ? candidate[0] : candidate.at(-1))!.part
            .pieceId;
          const firstCourse = courses.get(first);
          const lastCourse = courses.get(last);
          const firstSpan = spans.get(first);
          const lastSpan = spans.get(last);
          if (
            firstCourse &&
            lastCourse &&
            firstCourse.river === lastCourse.river &&
            firstSpan?.total &&
            lastSpan?.total
          ) {
            startFrac =
              (firstSpan.start +
                firstSpan.length *
                  fraction(reversed ? b : a, firstCourse.line)) /
              firstSpan.total;
            endFrac = Math.min(
              1,
              (lastSpan.start +
                lastSpan.length * fraction(reversed ? a : b, lastCourse.line)) /
                lastSpan.total,
            );
          }
          if (startFrac >= endFrac) {
            for (const { part } of candidate) drop(part, "unresolvedFractions");
            continue;
          }
        }

        const { coords, xy } = chainGeometry(candidate);
        // Retain original display vertices, avoiding a projection round trip.
        const simplified = simplifiedIndices(xy, TOLERANCE_M).map(
          (i) => coords[i]!.map((value) => Number(value.toFixed(5))) as Point,
        );
        if (reversed) simplified.reverse();
        const rounded = simplified.filter(
          (point, i) =>
            i === 0 ||
            point[0] !== simplified[i - 1]![0] ||
            point[1] !== simplified[i - 1]![1],
        );
        if (rounded.length < 2) {
          for (const { part } of candidate)
            drop(part, "collapsedAfterRounding");
          continue;
        }
        if (agrees) agreement++;
        fractionSources[agrees ? "hydroRivers" : "course"]++;
        runs.push({ coords: rounded, startFrac, endFrac });
      }
    }
    if (runs.length)
      byReach.set(
        id,
        runs.sort((a, b) => a.startFrac - b.startFrac || a.endFrac - b.endFrac),
      );
  }

  const reaches: EffluentTracks["reaches"] = {};
  for (const { id, nextDown } of net.reaches) {
    const runs = byReach.get(id);
    if (runs)
      reaches[id] = {
        runs,
        successor: nextDown || null,
        gapAfter: nextDown !== 0 && !byReach.has(nextDown),
      };
  }
  const files = [netFile, displayFile, courseFile, modelFile, linesFile].sort();
  const generatedFrom = [];
  for (const file of files)
    generatedFrom.push({
      file: rel(file),
      mtime: (await stat(file)).mtime.toISOString(),
    });
  const asset: EffluentTracks = {
    version: "effluent-tracks/1",
    region: REGION_ID,
    tolerance_m: TOLERANCE_M,
    generatedFrom,
    reaches,
  };
  const validated = effluentTracksSchema.safeParse(asset);
  const minified = JSON.stringify(asset);
  const minifiedBytes = Buffer.byteLength(minified);
  const output =
    minifiedBytes > PUBLIC_THRESHOLD
      ? path.join(ROOT, "public", "effluent", REGION_ID, "tracks.json")
      : regionFile("effluent-tracks.json");
  // public/effluent/ is prettier-ignored and shipped minified; the small regions/ file stays formatted.
  const formatted =
    minifiedBytes > PUBLIC_THRESHOLD
      ? minified
      : await prettier.format(minified, {
          ...(await prettier.resolveConfig(output)),
          parser: "json",
        });
  const gzipBytes = gzipSync(formatted).length;
  const runCount = fractionSources.hydroRivers + fractionSources.course;
  const agreementPct = runCount ? (100 * agreement) / runCount : 0;
  const bajoGrande = coverage(
    net.outfalls.find(({ id }) => id === "bajo-grande")?.reach,
    net.reaches,
    byReach,
  );
  const checks = {
    idMatch,
    reachesWithRuns: byReach.size >= 130,
    validRuns: validated.success,
    orientationAgreement: agreementPct >= 95,
    bajoGrandeGap:
      REGION_ID !== "cba" ||
      (bajoGrande.endsAtMouth &&
        bajoGrande.gaps.length === 1 &&
        bajoGrande.gaps[0]!.reachIds.length === 5),
    gzipSize: gzipBytes < MAX_GZIP_BYTES,
  };
  const ok = Object.values(checks).every(Boolean);
  if (ok) {
    await mkdir(path.dirname(output), { recursive: true });
    await writeFile(output, formatted);
  }
  await writeReport(STEP, {
    ok,
    region: REGION_ID,
    checks,
    missingIds,
    dropped,
    reachesWithRuns: byReach.size,
    runCount,
    orientation: {
      agrees: agreement,
      total: runCount,
      percent: Number(agreementPct.toFixed(2)),
    },
    fractionSources,
    bajoGrande,
    minifiedBytes,
    gzipBytes,
    fileBytes: Buffer.byteLength(formatted),
    gzipMinifiedBytes: gzipSync(minified).length,
    ...(validated.success ? {} : { schemaIssues: validated.error.issues }),
    ...(ok ? { output: rel(output) } : {}),
  });
  if (!ok) throw new Error(`Checks failed: ${JSON.stringify(checks)}`);
}

async function main() {
  const config = regionFile("effluent.config.json");
  if (!existsSync(config))
    throw new Error(
      `Missing ${rel(config)}. Effluent tracks are unavailable for region ${REGION_ID}.`,
    );
  const scratch = await mkdtemp(path.join(tmpdir(), "effluent-tracks-"));
  try {
    const db = await openDb();
    try {
      await limitResources(db, scratch);
      await db.conn.run("SET memory_limit='2GB'; SET threads=2");
      await build(db);
    } finally {
      db.close();
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
