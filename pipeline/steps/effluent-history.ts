import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import * as prettier from "prettier";
import { z } from "zod";
import {
  fetchDailyDischarge,
  type FloodResponse,
} from "../lib/open-meteo-flood";
import { REGION_ID, regionFile, rel, workPath } from "../lib/paths";
import { writeReport } from "../lib/report";

const STEP = "effluent-history";
const WINDOW = { from: "1997-01-01", to: "2022-07-31" };
const SOURCE = "GloFAS v4 reanalysis via Open-Meteo Flood API";
const DAY_MS = 86_400_000;

const netGauges = z.object({
  region: z.literal("cba"),
  gauges: z
    .array(
      z.object({
        id: z.string(),
        cell: z.object({ lat: z.number(), lon: z.number() }),
        climatology: z.object({
          from: z.string(),
          to: z.string(),
          meanM3s: z.number().positive(),
        }),
      }),
    )
    .min(1),
});

function quantiles(values: number[]) {
  values.sort((a, b) => a - b);
  if (values.length === 0) return [];
  // Linear interpolation between adjacent ranks, including the minimum and maximum as endpoints.
  return Array.from({ length: 19 }, (_, i) => {
    const rank = ((i + 1) * (values.length - 1)) / 20;
    const lo = Math.floor(rank);
    const interpolated =
      values[lo]! + (values[Math.ceil(rank)]! - values[lo]!) * (rank - lo);
    return Number(interpolated.toFixed(3));
  });
}

function summarize(body: FloodResponse) {
  const { time, river_discharge } = body.daily;
  const monthly = Array.from({ length: 12 }, () => [] as number[]);
  const start = Date.parse(WINDOW.from);
  const expectedDays = (Date.parse(WINDOW.to) - start) / DAY_MS + 1;
  let windowMatches = time.length === expectedDays;
  let sum = 0;
  let days = 0;
  let nulls = 0;
  let invalid = 0;
  time.forEach((day, i) => {
    const expected = new Date(start + i * DAY_MS).toISOString().slice(0, 10);
    if (day !== expected) windowMatches = false;
    const value = river_discharge[i];
    if (value === null) {
      nulls++;
    } else if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      value < 0
    ) {
      invalid++;
    } else {
      monthly[Number(expected.slice(5, 7)) - 1]!.push(value);
      sum += value;
      days++;
    }
  });
  const months = monthly.map((values, i) => ({
    month: i + 1,
    days: values.length,
    quantilesM3s: quantiles(values),
  }));
  return {
    months,
    windowMatches,
    days,
    nulls,
    invalid,
    meanM3s: days ? sum / days : null,
  };
}

async function main() {
  if (REGION_ID !== "cba" || !existsSync(regionFile("effluent.config.json")))
    throw new Error(
      `effluent history is not configured for region "${REGION_ID}"`,
    );
  const net = netGauges.parse(
    JSON.parse(await readFile(regionFile("effluent-net.json"), "utf8")),
  );
  const results = [];
  for (const g of net.gauges) {
    const cache = workPath(
      STEP,
      `${g.id}_${g.cell.lat}_${g.cell.lon}_${WINDOW.from}_${WINDOW.to}.json`,
    );
    const { body, cached } = await fetchDailyDischarge(g, WINDOW, cache);
    console.log(`${g.id}: ${cached ? "reused" : "fetched"} ${rel(cache)}`);
    const { months, windowMatches, days, nulls, invalid, meanM3s } =
      summarize(body);
    const climatologyMeanM3s = g.climatology.meanM3s;
    const meanDifferencePct =
      meanM3s === null
        ? null
        : (100 * Math.abs(meanM3s - climatologyMeanM3s)) / climatologyMeanM3s;
    const snapped = {
      lat: Number(body.latitude.toFixed(3)),
      lon: Number(body.longitude.toFixed(3)),
    };
    const checks = {
      twelveMonths: months.length === 12,
      positiveDaysPerMonth: months.every((m) => m.days > 0),
      nullsCountedAndExcluded:
        invalid === 0 &&
        days + nulls === body.daily.time.length &&
        months.reduce((sum, m) => sum + m.days, 0) === days,
      quantilesNonDecreasing: months.every(
        ({ quantilesM3s: q }) =>
          q.length === 19 && q.every((v, i) => i === 0 || v >= q[i - 1]!),
      ),
      windowMatches:
        windowMatches &&
        g.climatology.from === WINDOW.from &&
        g.climatology.to === WINDOW.to,
      meanWithinOnePercent:
        meanDifferencePct !== null && meanDifferencePct <= 1,
      snappedMatchesNet:
        snapped.lat === g.cell.lat && snapped.lon === g.cell.lon,
    };
    results.push({
      id: g.id,
      months,
      report: {
        cached,
        checks,
        days,
        nulls,
        invalid,
        daysPerMonth: months.map((m) => m.days),
        meanM3s,
        climatologyMeanM3s,
        meanDifferencePct,
        snapped,
      },
    });
  }

  const gauges = Object.fromEntries(
    results.map(({ id, months }) => [id, { months }]),
  );
  const ok = results.every(({ report }) =>
    Object.values(report.checks).every(Boolean),
  );
  const outFile = regionFile("effluent-history.json");
  const output = await prettier.format(
    JSON.stringify({ window: WINDOW, source: SOURCE, gauges }),
    {
      ...(await prettier.resolveConfig(outFile)),
      parser: "json",
    },
  );
  if (ok) await writeFile(outFile, output);
  await writeReport(STEP, {
    region: REGION_ID,
    ok,
    window: WINDOW,
    gauges: Object.fromEntries(results.map(({ id, report }) => [id, report])),
    output: rel(outFile),
    fileBytes: Buffer.byteLength(output),
  });
  if (!ok) throw new Error("Effluent history checks failed; see report.json");
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
