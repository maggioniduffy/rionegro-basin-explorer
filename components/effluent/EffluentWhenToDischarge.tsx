"use client";

import { useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useShallow } from "zustand/react/shallow";
import { AdmissibleChart } from "@/components/effluent/charts/AdmissibleChart";
import { EffluentFailure } from "@/components/effluent/EffluentFailure";
import { useRegion } from "@/components/RegionProvider";
import {
  dischargeSchedule,
  FORECAST_BANDS,
  type ScheduledConcentration,
} from "@/lib/effluent/schedule";
import {
  runEffluent,
  useEffluentRun,
  useForecast,
  useForecastDates,
  useForecastStatus,
} from "@/lib/effluent/use-run";
import { useMapStore } from "@/lib/store";

export function EffluentWhenToDischarge() {
  const t = useTranslations("effluents");
  const te = useTranslations("effluent");
  const locale = useLocale();
  const region = useRegion();
  const inputs = useMapStore(
    useShallow((s) =>
      s.effluent
        ? {
            ...s.effluent.overrides,
            reach: s.effluent.reach,
            scenario: undefined,
          }
        : null,
    ),
  );
  const run = useEffluentRun();
  const forecast = useForecast();
  const dates = useForecastDates();
  const loading = useForecastStatus() === "loading";
  const inputFailure =
    run.status === "unavailable" && run.reason !== "forecast";

  const days = useMemo(() => {
    if (!inputs || !forecast || !dates || inputFailure) return [];
    const { reach, ...overrides } = inputs;
    return dischargeSchedule(dates, (scenario) =>
      runEffluent(
        region,
        { reach, overrides: { ...overrides, scenario } },
        forecast,
      ),
    );
  }, [dates, forecast, inputFailure, inputs, region]);

  const results = days.flatMap((day) =>
    FORECAST_BANDS.map((band) => day[band]),
  );
  const sample = results.find((band) => band !== null);
  const hasChart = results.some(
    (band) =>
      band !== null &&
      (band.bod.admissible !== null || band.coliforms?.admissible != null),
  );
  const number = new Intl.NumberFormat(locale, { maximumSignificantDigits: 4 });
  const ticks = new Intl.NumberFormat(locale, {
    notation: "compact",
    maximumSignificantDigits: 3,
  });
  const shortDate = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  const fullDate = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  });
  const formatDate = (date: string, formatter: Intl.DateTimeFormat) =>
    formatter.format(new Date(`${date}T00:00:00Z`));

  function cell(result: ScheduledConcentration | null | undefined) {
    if (!result || result.exceeds === null) return t("scenarios.unavailable");
    if (result.admissible === null) {
      return t(
        result.exceeds ? "scenarios.values.none" : "scenarios.values.noLimit",
      );
    }
    const value = number.format(result.admissible);
    return result.exceeds ? t("schedule.exceeds", { value }) : value;
  }

  return (
    <section
      className="bg-surface border-line-card rounded-[14px] border p-4"
      aria-label={t("schedule.title")}
      aria-busy={loading}
    >
      <h2 className="text-lg font-medium">{t("schedule.title")}</h2>
      {loading && (
        <p className="text-muted mt-2" role="status">
          {t("flow.loading")}
        </p>
      )}
      {!loading && inputFailure && <EffluentFailure />}
      {!loading && !inputFailure && !sample && (
        <p className="text-warning mt-2" role="alert">
          {te("failure.forecast")}
        </p>
      )}
      {sample && (
        <div className="mt-2 space-y-4">
          <p className="text-secondary text-sm">{t("schedule.hint")}</p>
          {(["bod", "coliforms"] as const).map((metric) => {
            const current = sample[metric]?.current;
            if (current === undefined) return null;
            return (
              <AdmissibleChart
                key={metric}
                days={days}
                metric={metric}
                current={current}
                formatDate={(date) => formatDate(date, shortDate)}
                formatTick={ticks.format}
                formatCurrent={number.format}
              />
            );
          })}
          <details open={hasChart ? undefined : true}>
            <summary className="text-secondary cursor-pointer text-sm font-medium">
              {t("schedule.table")}
            </summary>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[28rem] text-left text-sm">
                <caption className="sr-only">{t("schedule.table")}</caption>
                <thead>
                  <tr>
                    <th scope="col" className="p-2">
                      {t("schedule.date")}
                    </th>
                    {FORECAST_BANDS.map((band) => (
                      <th scope="col" className="p-2 font-medium" key={band}>
                        {t(`schedule.${band}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-line-faint divide-y">
                  {days.map((day) => (
                    <tr key={day.date}>
                      <th
                        scope="row"
                        className="text-secondary p-2 align-top font-normal whitespace-nowrap"
                      >
                        <time dateTime={day.date}>
                          {formatDate(day.date, fullDate)}
                        </time>
                      </th>
                      {FORECAST_BANDS.map((band) => {
                        const result = day[band];
                        return (
                          <td
                            key={band}
                            className={`p-2 align-top tabular-nums ${result?.exceeds ? "bg-warning/5" : ""}`}
                          >
                            {result === null ? (
                              t("scenarios.unavailable")
                            ) : (
                              <>
                                <div
                                  className={
                                    result.bod.exceeds
                                      ? "text-warning"
                                      : undefined
                                  }
                                >
                                  <span className="text-muted block text-xs">
                                    {t("schedule.bod")}
                                  </span>
                                  {cell(result.bod)}
                                </div>
                                {sample.coliforms && (
                                  <div
                                    className={`mt-1 ${result.coliforms?.exceeds ? "text-warning" : ""}`}
                                  >
                                    <span className="text-muted block text-xs">
                                      {t("schedule.coliforms")}
                                    </span>
                                    {cell(result.coliforms)}
                                  </div>
                                )}
                              </>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </div>
      )}
      <p className="text-muted mt-3 text-xs">{t("schedule.caption")}</p>
    </section>
  );
}
