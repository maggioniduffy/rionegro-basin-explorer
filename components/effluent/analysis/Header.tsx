"use client";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { NEGATIVE } from "@/components/effluent/analysis/ui";
import { useHistoryRun } from "@/components/effluent/analysis/use-history";
import { useRegion, useRegionPath } from "@/components/RegionProvider";
import { useFormat } from "@/components/panel/parts";
import { getEffluentRegion } from "@/lib/effluent/registry";
import { useEffluentRun, useForecast } from "@/lib/effluent/use-run";
import { useMapStore } from "@/lib/store";
import { MAP_PATH, effluentSearch } from "@/lib/url-state";

const SHARE_BREACH = 0.5;

/** Title row: the page title and outfall, the forecast stamp and the way back to the map. */
export function Header() {
  const t = useTranslations("effluents");
  const te = useTranslations("effluent");
  const locale = useLocale();
  const region = useRegion();
  const inRegion = useRegionPath();
  const f = useFormat();
  const effluent = useMapStore((s) => s.effluent);
  const forecast = useForecast();
  const run = useEffluentRun();
  const outfalls = getEffluentRegion(region)?.config.outfalls ?? [];
  const reach = effluent?.reach ?? null;
  const name =
    reach === null
      ? null
      : (outfalls.find((o) => o.reach === reach)?.name ??
        te("customReach", { id: reach }));
  const back =
    inRegion(MAP_PATH) +
    (effluent ? effluentSearch(new URLSearchParams(), effluent) : "");
  const fetched = forecast
    ? new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "UTC",
      }).format(new Date(forecast.fetchedAt))
    : null;
  const subtitle =
    name === null
      ? null
      : run.status === "ok"
        ? t("subtitle", { name, km: f("km", run.result.summary.totalKm) })
        : name;

  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-6">
      <div className="min-w-0">
        <h1 className="text-[22px] leading-[1.15] font-semibold tracking-[-0.02em] sm:text-[28px]">
          {t("title")}
        </h1>
        {subtitle && (
          <p className="text-secondary mt-1 text-[15px]">{subtitle}</p>
        )}
      </div>
      <div className="text-tertiary flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] sm:ml-auto sm:flex-nowrap">
        {fetched && (
          <span className="sm:whitespace-nowrap">
            {t("forecastStamp", { date: fetched })}
          </span>
        )}
        <Link
          href={back}
          className="border-line-strong text-text inline-flex h-9 items-center rounded-lg border px-3.5 text-sm whitespace-nowrap hover:bg-(--panel-hover)"
        >
          {t("openMap")}
        </Link>
      </div>
    </header>
  );
}

/** The months (1–12) in the longest circular run of months where the share of days is at least one half. */
function dryRun(shares: Map<number, number>): number[] {
  const flagged = new Set(
    [...shares].filter(([, s]) => s >= SHARE_BREACH).map(([m]) => m),
  );
  if (flagged.size === 0) return [];
  if (flagged.size === 12) return Array.from({ length: 12 }, (_, i) => i + 1);
  let best: number[] = [];
  for (const start of flagged) {
    const prev = start === 1 ? 12 : start - 1;
    if (flagged.has(prev)) continue; // not the start of a run
    const run = [start];
    let m = start;
    for (;;) {
      m = m === 12 ? 1 : m + 1;
      if (!flagged.has(m)) break;
      run.push(m);
    }
    if (run.length > best.length) best = run;
  }
  return best;
}

/**
 * One finding sentence computed from the data: the selected scenario's dissolved-oxygen verdict,
 * then the dry-season share of days from the historical runs (omitted without history).
 */
export function Finding() {
  const t = useTranslations("effluents.finding");
  const locale = useLocale();
  const f = useFormat();
  const run = useEffluentRun();
  const scenario = useMapStore((s) =>
    s.effluent ? s.effluent.overrides.scenario : undefined,
  );
  const { run: history } = useHistoryRun();
  if (run.status !== "ok") return null;

  const neg = (chunks: ReactNode) => <span className={NEGATIVE}>{chunks}</span>;
  const num = new Intl.NumberFormat(locale, { maximumSignificantDigits: 3 });
  const threshold = `${num.format(run.inputs.thresholds.doMinMgL)} mg/L`;
  const when =
    scenario === undefined
      ? t("at.mean")
      : scenario === "today"
        ? t("at.today")
        : "level" in scenario
          ? t("at.level")
          : t("at.forecast", { day: scenario.day + 1 });
  const length = run.result.summary.plume.do.km;
  const verdict =
    length > 0
      ? t.rich("below", { when, threshold, length: f("km", length), neg })
      : t("above", { when, threshold });

  let dry: ReactNode = null;
  if (history) {
    const shares = new Map(
      history.months.map((m) => [m.month, m.shareBelowDO]),
    );
    const months = dryRun(shares);
    if (months.length > 0) {
      const percents = months.map((m) =>
        Math.round((shares.get(m) ?? 0) * 100),
      );
      const lo = Math.min(...percents);
      const hi = Math.max(...percents);
      const n = new Intl.NumberFormat(locale);
      const range = `${lo === hi ? n.format(lo) : `${n.format(lo)}–${n.format(hi)}`} %`;
      const month = new Intl.DateTimeFormat(locale, {
        month: "long",
        timeZone: "UTC",
      });
      const name = (m: number) => month.format(new Date(Date.UTC(2000, m - 1)));
      dry =
        months.length === 12
          ? t.rich("dryYear", { range, neg })
          : t.rich("dry", {
              from: name(months[0]!),
              to: name(months[months.length - 1]!),
              range,
              neg,
            });
    }
  }

  return (
    <p className="max-w-[880px] text-[15px] sm:text-base">
      {verdict}
      {dry && <> {dry}</>}
    </p>
  );
}
