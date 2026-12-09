"use client";

import { useLocale, useTranslations } from "next-intl";
import { useMemo } from "react";
import {
  Card,
  More,
  NEGATIVE,
  splitUnit,
} from "@/components/effluent/analysis/ui";
import { EffluentLevelCompare } from "@/components/effluent/EffluentLevelCompare";
import { useRegion } from "@/components/RegionProvider";
import { useFormat } from "@/components/panel/parts";
import { reachFlow } from "@/lib/effluent/hydraulics";
import { stageToDischarge } from "@/lib/effluent/rating";
import { getEffluentRegion, ratingAtReach } from "@/lib/effluent/registry";
import {
  runEffluent,
  useEffluentRun,
  useForecast,
  useForecastStatus,
  type EffluentRun,
} from "@/lib/effluent/use-run";
import { useMapStore } from "@/lib/store";
import type { EffluentUrl } from "@/lib/url-state";

type Ok = Extract<EffluentRun, { status: "ok" }>;
type Column = "mean" | "today" | "forecast" | "level";
/** A row's value for a run: a number, or why there is none ("none" = no effluent value meets the threshold). */
type Value = number | "none" | "noLimit";

/** Pending (forecast loading) or the run; `unavailable` covers a failed forecast and unrunnable inputs. */
type Cell = "pending" | EffluentRun;

const withScenario = (
  e: EffluentUrl,
  scenario: EffluentUrl["overrides"]["scenario"],
): EffluentUrl => ({ reach: e.reach, overrides: { ...e.overrides, scenario } });

/**
 * The same inputs under the long-term mean, today and the selected forecast day (median, with
 * p25–p75 as a range), and measured level where the outfall's gauge has a rating curve.
 */
export function EffluentScenarios() {
  const t = useTranslations("effluents.scenarios");
  const te = useTranslations("effluent");
  const locale = useLocale();
  const region = useRegion();
  const f = useFormat();
  const effluent = useMapStore((s) => s.effluent);
  const run = useEffluentRun();
  const forecast = useForecast();
  const forecastStatus = useForecastStatus();

  const selected = effluent?.overrides.scenario;
  const level =
    typeof selected === "object" && "level" in selected ? selected : null;
  const data = getEffluentRegion(region);
  const rating = data && effluent ? ratingAtReach(data, effluent.reach) : null;
  const active: Column =
    selected === undefined
      ? "mean"
      : selected === "today"
        ? "today"
        : level
          ? "level"
          : "forecast";
  // The forecast column is the selected day, else the first one.
  const day =
    typeof selected === "object" && "day" in selected ? selected.day : 0;

  const cells = useMemo(() => {
    if (!effluent) return null;
    const go = (scenario: EffluentUrl["overrides"]["scenario"]): Cell =>
      runEffluent(region, withScenario(effluent, scenario), forecast);
    const needsForecast = (build: () => Cell): Cell =>
      forecastStatus === "loading" ? "pending" : build();
    return {
      mean: go(undefined),
      today: needsForecast(() => go("today")),
      median: needsForecast(() => go({ day, stat: "median" })),
      p25: needsForecast(() => go({ day, stat: "p25" })),
      p75: needsForecast(() => go({ day, stat: "p75" })),
    };
  }, [region, effluent, forecast, forecastStatus, day]);

  if (run.status !== "ok" || !cells) {
    // A measured level that cannot run yet still shows the gauge-flow comparison.
    return active === "level" ? (
      <Card title={t("title")} className="h-full">
        <EffluentLevelCompare />
      </Card>
    ) : null;
  }

  const num = (n: number, digits = 3) =>
    new Intl.NumberFormat(locale, { maximumSignificantDigits: digits }).format(
      n,
    );
  // Units are listed once, in a muted line under the table.
  const flowUnit = splitUnit(f("m3s", 1))[1];
  const kmUnit = splitUnit(f("km", 1))[1];
  const rows: {
    key: string;
    label: string;
    unit: string;
    value: (r: Ok) => Value;
    fmt: (n: number) => string;
    /** True when the value is a breach, shown in the negative colour. */
    breach: (r: Ok, v: Value) => boolean;
  }[] = [
    {
      key: "flow",
      label: t("rows.flow"),
      unit: flowUnit,
      value: (r) => r.result.path[0]?.qM3s ?? "none",
      fmt: (n) => splitUnit(f("m3s", n))[0],
      breach: () => false,
    },
    {
      key: "minDo",
      label: t("rows.minDo"),
      unit: "mg/L",
      value: (r) => r.result.summary.minDo.mgL,
      fmt: (n) => num(n),
      breach: (r, v) =>
        typeof v === "number" && v < r.inputs.thresholds.doMinMgL,
    },
    {
      key: "plume",
      label: t("rows.plume"),
      unit: kmUnit,
      value: (r) => r.result.summary.plume.do.km,
      fmt: (n) => (n === 0 ? "0" : splitUnit(f("km", n))[0]),
      breach: (_r, v) => typeof v === "number" && v > 0,
    },
    {
      key: "bod",
      label: t("rows.bod"),
      unit: "mg/L",
      value: (r) =>
        r.admissible.bod.baseViolates
          ? "none"
          : (r.admissible.bod.admissible ?? "noLimit"),
      fmt: (n) => num(n),
      breach: (_r, v) => v === "none",
    },
    {
      key: "removal",
      label: t("rows.removal"),
      unit: "%",
      value: (r) =>
        r.admissible.bod.baseViolates
          ? "none"
          : (r.admissible.bod.requiredRemovalPct ?? 0),
      fmt: (n) => num(n, 2),
      breach: (_r, v) => v === "none",
    },
  ];

  const text = (v: Value, fmt: (n: number) => string) =>
    typeof v === "number" ? fmt(v) : t(`values.${v}`);
  const cell = (
    c: Cell,
    row: (typeof rows)[number],
    range?: [Cell, Cell],
    flowSpread?: string,
  ) => {
    if (c === "pending") return <span className="text-muted">…</span>;
    if (c.status !== "ok")
      return <span className="text-muted">{t("unavailable")}</span>;
    const v = row.value(c);
    const breach = row.breach(c, v);
    let spread = flowSpread;
    if (range && range[0] !== "pending" && range[1] !== "pending") {
      const of = (r: EffluentRun) => (r.status === "ok" ? row.value(r) : null);
      const a = of(range[0]);
      const b = of(range[1]);
      if (
        typeof a === "number" &&
        typeof b === "number" &&
        typeof v === "number"
      ) {
        const lo = row.fmt(Math.min(a, b));
        const hi = row.fmt(Math.max(a, b));
        if (lo !== hi) spread = t("spread", { lo, hi });
      }
    }
    return (
      <>
        <span className={breach ? NEGATIVE : undefined}>
          {text(v, row.fmt)}
        </span>
        {spread && (
          <span className="text-muted block text-xs font-normal whitespace-nowrap">
            {spread}
          </span>
        )}
      </>
    );
  };

  const dateLabel = forecast?.gauges[0]?.days[day]?.date;
  // The measured-level column only appears when that scenario is selected.
  const showLevel = Boolean(rating) && active === "level";
  const heads: { col: Column; title: string; sub?: string }[] = [
    { col: "mean", title: t("columns.mean") },
    { col: "today", title: t("columns.today") },
    {
      col: "forecast",
      title: t("columns.forecast", { day: day + 1 }),
      sub: dateLabel
        ? new Intl.DateTimeFormat(locale, {
            month: "short",
            day: "numeric",
            timeZone: "UTC",
          }).format(new Date(`${dateLabel}T00:00:00Z`))
        : undefined,
    },
  ];
  if (showLevel) heads.push({ col: "level", title: te("level.label") });
  let levelSpread: string | undefined;
  if (rating && level?.level != null) {
    const { lowM3s, highM3s } = stageToDischarge(rating.curve, level.level);
    const totalFlow = (gaugeFlow: number) =>
      reachFlow(rating.reach, gaugeFlow, rating.gauge.climatologyMeanM3s) +
      run.inputs.effluent.flowM3s;
    levelSpread = te("level.band", {
      low: f("m3s", totalFlow(lowM3s)),
      high: f("m3s", totalFlow(highM3s)),
    });
  }
  const tint = (col: Column) => (col === active ? "bg-accent/10" : "");

  return (
    <Card title={t("title")} meta={t("sameEffluent")} className="h-full">
      <div className="flex flex-1 flex-col">
        <table className="h-full w-full border-collapse text-[13.5px]">
          <thead>
            <tr>
              <th scope="col" className="pb-2" />
              {heads.map((h) => (
                <th
                  key={h.col}
                  scope="col"
                  aria-current={h.col === active ? "true" : undefined}
                  className={`px-2 pb-2 text-right align-bottom text-[12.5px] font-medium ${
                    h.col === active ? "text-text rounded-t-md" : "text-muted"
                  } ${tint(h.col)}`}
                >
                  {h.title}
                  {h.sub && (
                    <span className="text-muted block text-xs font-normal">
                      {h.sub}
                    </span>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className="border-line-faint border-t">
                <th
                  scope="row"
                  className="text-muted py-2 pr-2 text-left align-middle font-normal whitespace-nowrap"
                >
                  {row.label}
                </th>
                <td
                  className={`px-2 py-2 text-right align-middle font-mono tabular-nums ${tint("mean")}`}
                >
                  {cell(cells.mean, row)}
                </td>
                <td
                  className={`px-2 py-2 text-right align-middle font-mono tabular-nums ${tint("today")}`}
                >
                  {cell(cells.today, row)}
                </td>
                <td
                  className={`px-2 py-2 text-right align-middle font-mono tabular-nums ${tint("forecast")}`}
                >
                  {cell(cells.median, row, [cells.p25, cells.p75])}
                </td>
                {showLevel && (
                  <td
                    className={`px-2 py-2 text-right align-middle font-mono tabular-nums ${tint("level")}`}
                  >
                    {active === "level" ? (
                      cell(
                        run,
                        row,
                        undefined,
                        row.key === "flow" ? levelSpread : undefined,
                      )
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-tertiary mt-2.5 text-[12.5px]">
        {rows.map((row) => row.unit).join(" · ")}
      </p>
      {active === "level" && (
        <div className="border-line-faint mt-3 border-t pt-3">
          <EffluentLevelCompare />
        </div>
      )}
      <More label={t("more")} className="mt-auto pt-3">
        <p>{t("hint")}</p>
        <p>{t("forecastNote")}</p>
        <p>{t("noneWhy")}</p>
      </More>
    </Card>
  );
}
