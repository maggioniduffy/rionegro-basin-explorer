"use client";

import { useLocale, useTranslations } from "next-intl";
import { Card, Figure, More } from "@/components/effluent/analysis/ui";
import { useRegion } from "@/components/RegionProvider";
import { getEffluentRegion } from "@/lib/effluent/registry";
import { annualInflowM3, lakeBand } from "@/lib/effluent/reservoir";
import cbaNet from "@/regions/cba/effluent-net.json";

const TROPHIC = [
  "ultraOligotrophic",
  "oligotrophic",
  "mesotrophic",
  "eutrophic",
  "hypereutrophic",
] as const;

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
  const whole = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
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

  // The classes at the two ends of the range; every step between them is marked.
  const first = endpoints ? TROPHIC.indexOf(endpoints.min.trophic) : -1;
  const last = endpoints ? TROPHIC.indexOf(endpoints.max.trophic) : -1;
  const classLabel =
    endpoints === null
      ? t("unavailable")
      : first === last
        ? t(`trophic.${TROPHIC[first]!}`)
        : `${t(`trophic.${TROPHIC[first]!}`)} – ${t(`trophic.${TROPHIC[last]!}`)}`;

  return (
    <Card title={lake.name} meta={t("meta")} className="self-start">
      <div className="flex flex-wrap gap-x-10 gap-y-3">
        <div>
          <p className="text-muted text-[13.5px]">{t("tpLabel")}</p>
          <p className="mt-1 text-[26px] font-medium sm:text-[30px]">
            {band ? (
              <Figure
                value={t("rangeValue", {
                  min: whole.format(band.minUgL),
                  max: whole.format(band.maxUgL),
                })}
                unit="µg/L"
              />
            ) : (
              <span className="text-muted text-lg">{t("unavailable")}</span>
            )}
          </p>
        </div>
        <div>
          <p className="text-muted text-[13.5px]">{t("classLabel")}</p>
          <p className="mt-1 text-[26px] font-medium sm:text-[30px]">
            {classLabel}
          </p>
        </div>
      </div>
      {endpoints && (
        <ol className="mt-4 grid grid-cols-5 gap-0.5" aria-label={t("scale")}>
          {TROPHIC.map((key, i) => {
            const hit = i >= first && i <= last;
            return (
              <li
                key={key}
                aria-current={hit ? "true" : undefined}
                aria-label={t(`trophic.${key}`)}
                className="min-w-0"
              >
                <div className={`h-2.5 ${hit ? "bg-warning" : "bg-track"}`} />
                <span
                  className={`mt-1.5 block truncate text-xs max-sm:hidden ${hit ? "text-text" : "text-tertiary"}`}
                >
                  {t(`trophicShort.${key}`)}
                </span>
              </li>
            );
          })}
        </ol>
      )}
      <More label={t("more")}>
        <p>{t("screening", { lake: lake.name })}</p>
        <p>{ta("source", { source: t("model") })}</p>
        <dl className="grid gap-3 sm:grid-cols-2">
          {rows.map(({ label, value, source }) => (
            <div key={label} className="border-line-faint border-t pt-2">
              <dt className="text-secondary">{label}</dt>
              <dd className="text-text font-mono tabular-nums">{value}</dd>
              {source && (
                <dd className="text-xs">{ta("source", { source })}</dd>
              )}
            </div>
          ))}
        </dl>
      </More>
    </Card>
  );
}
