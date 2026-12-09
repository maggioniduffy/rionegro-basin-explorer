"use client";

import { useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useShallow } from "zustand/react/shallow";
import { AdmissibleChart } from "@/components/effluent/charts/AdmissibleChart";
import { Card, More, Tabs, NEGATIVE } from "@/components/effluent/analysis/ui";
import { EffluentFailure } from "@/components/effluent/EffluentFailure";
import { EffluentFlowChart } from "@/components/effluent/EffluentFlowChart";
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
  const [tab, setTab] = useState<"bod" | "coliforms" | "flow">("bod");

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

  const hasColiforms = sample?.coliforms !== undefined;
  const shownTab = tab === "coliforms" && !hasColiforms ? "bod" : tab;
  const tabs = [
    { id: "bod" as const, label: t("schedule.tabBod") },
    ...(hasColiforms
      ? [{ id: "coliforms" as const, label: t("schedule.tabColiforms") }]
      : []),
    { id: "flow" as const, label: t("schedule.tabFlow") },
  ];

  return (
    <Card
      title={t("schedule.title")}
      meta={sample ? t("schedule.meta", { days: days.length }) : undefined}
      className=""
      busy={loading}
    >
      {loading && (
        <p className="text-muted" role="status">
          {t("flow.loading")}
        </p>
      )}
      {!loading && inputFailure && <EffluentFailure />}
      {!loading && !inputFailure && !sample && (
        <p className="text-warning" role="alert">
          {te("failure.forecast")}
        </p>
      )}
      {sample && (
        <>
          <Tabs
            label={t("schedule.title")}
            value={shownTab}
            onChange={setTab}
            tabs={tabs}
          >
            {shownTab === "flow" ? (
              <EffluentFlowChart />
            ) : (
              (() => {
                const current = sample[shownTab]?.current;
                if (current === undefined) return null;
                return (
                  <AdmissibleChart
                    days={days}
                    metric={shownTab}
                    current={current}
                    unit={te(
                      shownTab === "bod"
                        ? "units.bodMgL"
                        : "units.coliformsPer100mL",
                    )}
                    formatDate={(date) => formatDate(date, shortDate)}
                    formatTick={ticks.format}
                    formatCurrent={number.format}
                  />
                );
              })()
            )}
          </Tabs>
          <div className="mt-auto flex flex-col pt-3">
            <More label={t("more.how")} className="">
              <p>{t("schedule.hint")}</p>
              <p>{t("schedule.caption")}</p>
            </More>
            <More
              label={t("schedule.table")}
              defaultOpen={hasChart ? undefined : true}
              className="mt-1"
            >
              <div className="overflow-x-auto">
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
                              className="p-2 align-top tabular-nums"
                            >
                              {result === null ? (
                                t("scenarios.unavailable")
                              ) : (
                                <>
                                  <div
                                    className={
                                      result.bod.exceeds ? NEGATIVE : undefined
                                    }
                                  >
                                    <span className="text-muted block text-xs">
                                      {t("schedule.bod")}
                                    </span>
                                    {cell(result.bod)}
                                  </div>
                                  {sample.coliforms && (
                                    <div
                                      className={`mt-1 ${result.coliforms?.exceeds ? NEGATIVE : ""}`}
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
            </More>
          </div>
        </>
      )}
    </Card>
  );
}
