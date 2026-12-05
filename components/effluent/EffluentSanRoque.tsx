"use client";

import { useLocale, useTranslations } from "next-intl";
import { useRegion } from "@/components/RegionProvider";
import { getEffluentRegion } from "@/lib/effluent/registry";
import { annualInflowM3, lakeBand } from "@/lib/effluent/reservoir";
import cbaNet from "@/regions/cba/effluent-net.json";

// The raw gauge keeps the reanalysis dates, which the parsed net omits.
const inflow = cbaNet.gauges.find(
  (gauge) => gauge.id === "san-roque-inflow",
)?.climatology;

export function EffluentSanRoque() {
  const region = useRegion();
  const locale = useLocale();
  const t = useTranslations("effluents.reservoir");
  const ta = useTranslations("effluents.assumptions");
  if (region !== "cba") return null;
  const lake = getEffluentRegion(region)?.net.lake;
  if (!lake) return null;

  const meanInflowM3s = inflow?.meanM3s ?? null;
  const band =
    meanInflowM3s !== null && lake.tpLoadTPerYr.value !== null
      ? lakeBand(lake, annualInflowM3(meanInflowM3s))
      : null;
  const endpoints = band
    ? band.atLow.pLakeUgL <= band.atHigh.pLakeUgL
      ? { min: band.atLow, max: band.atHigh }
      : { min: band.atHigh, max: band.atLow }
    : null;

  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
  const n = (value: number) => number.format(value);
  const quantity = (value: number | null, unit: string) =>
    value === null ? t("unavailable") : `${n(value)} ${unit}`;
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  });
  const formatDate = (value: string) => date.format(new Date(value));
  const rows = [
    {
      label: t("load"),
      value: quantity(lake.tpLoadTPerYr.value, t("tonnesPerYear")),
      source: lake.tpLoadTPerYr.source,
    },
    {
      label: t("inflow"),
      value: inflow
        ? t("inflowValue", {
            annual: n(annualInflowM3(inflow.meanM3s)),
            mean: n(inflow.meanM3s),
          })
        : t("unavailable"),
      source: inflow
        ? t("inflowSource", {
            from: formatDate(inflow.from),
            to: formatDate(inflow.to),
          })
        : null,
    },
    ...(
      [
        ["lakeVolume", lake.volumeHm3, "hm³"],
        ["lakeArea", lake.areaKm2, "km²"],
        ["lakeDepth", lake.meanDepthM, "m"],
      ] as const
    ).map(([key, entry, unit]) => ({
      label: ta(`items.${key}`),
      value: quantity(entry.value, unit),
      source: entry.source,
    })),
    {
      label: ta("items.lakeResidence"),
      value: ta("values.residence", {
        low: n(lake.residenceYr.low),
        high: n(lake.residenceYr.high),
      }),
      source: lake.residenceYr.source,
    },
  ];

  return (
    <section
      aria-label={lake.name}
      className="bg-surface border-line-card flex flex-col gap-3 rounded-[14px] border p-4"
    >
      <h2 className="text-lg font-medium">{lake.name}</h2>
      <p className="text-secondary text-sm">
        {t("screening", { lake: lake.name })}
      </p>
      <div className="border-line-card flex flex-col gap-1 rounded-xl border p-3">
        <h3 className="text-muted text-xs font-medium tracking-wide uppercase">
          {t("predicted")}
        </h3>
        <p className="font-mono text-xl font-medium tabular-nums">
          {band
            ? t("range", { min: n(band.minUgL), max: n(band.maxUgL) })
            : t("unavailable")}
        </p>
        {endpoints && (
          <p className="text-secondary text-sm">
            {t("classes", {
              min: t(`trophic.${endpoints.min.trophic}`),
              max: t(`trophic.${endpoints.max.trophic}`),
            })}
          </p>
        )}
        <p className="text-muted text-xs">
          {ta("source", { source: t("model") })}
        </p>
      </div>
      <dl className="grid gap-3 sm:grid-cols-2">
        {rows.map(({ label, value, source }) => (
          <div key={label} className="border-line-faint border-t pt-2 text-sm">
            <dt>{label}</dt>
            <dd className="font-mono tabular-nums">{value}</dd>
            {source && (
              <dd className="text-muted text-xs">{ta("source", { source })}</dd>
            )}
          </div>
        ))}
      </dl>
    </section>
  );
}
