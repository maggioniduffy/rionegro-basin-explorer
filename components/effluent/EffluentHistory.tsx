"use client";

import { useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useShallow } from "zustand/react/shallow";
import { HistoryChart } from "@/components/effluent/charts/HistoryChart";
import { useRegion } from "@/components/RegionProvider";
import { HISTORY_BANDS, runHistoricalMonths } from "@/lib/effluent/history";
import { getEffluentHistory, getEffluentRegion } from "@/lib/effluent/registry";
import { runEffluent } from "@/lib/effluent/use-run";
import { useMapStore } from "@/lib/store";

export function EffluentHistory() {
  const region = useRegion();
  const locale = useLocale();
  const t = useTranslations("effluents.history");
  const page = useTranslations("effluents");
  const history = getEffluentHistory(region);
  const state = useMapStore(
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

  const results = useMemo(() => {
    const data = getEffluentRegion(region);
    if (!state || !history || !data) return null;
    const { reach, ...overrides } = state;
    const gaugeId = data.net.reaches.find((r) => r.id === reach)?.gaugeId;
    const gaugeHistory = gaugeId ? history.gauges[gaugeId] : null;
    if (!gaugeId || !gaugeHistory) return null;
    // Resolve the simulator inputs without depending on forecast or measured-level state.
    const run = runEffluent(region, { reach, overrides }, null);
    if (run.status !== "ok") return null;
    return runHistoricalMonths(
      data.net,
      gaugeId,
      gaugeHistory.months,
      run.inputs,
    );
  }, [state, region, history]);

  if (!history || !state) return null;
  const shortMonth = new Intl.DateTimeFormat(locale, {
    month: "short",
    timeZone: "UTC",
  });
  const longMonth = new Intl.DateTimeFormat(locale, {
    month: "long",
    timeZone: "UTC",
  });
  const share = new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 1,
  });
  const concentration = new Intl.NumberFormat(locale, {
    maximumSignificantDigits: 4,
  });
  const monthDate = (month: number) => new Date(Date.UTC(2000, month - 1, 1));
  const hasColiforms = results?.some((m) => m.shareAboveColiform !== null);
  const concentrationLabel = (value: number | null) =>
    value === null
      ? page("scenarios.values.none")
      : value === Infinity
        ? page("scenarios.values.noLimit")
        : concentration.format(value);

  return (
    <section
      className="bg-surface border-line-card rounded-[14px] border p-4"
      aria-label={t("title")}
    >
      <h2 className="text-lg font-medium">{t("title")}</h2>
      {results ? (
        <div className="mt-2 space-y-4">
          <HistoryChart
            months={results}
            formatMonth={(month) => shortMonth.format(monthDate(month))}
            formatShare={share.format}
          />
          <details>
            <summary className="text-secondary cursor-pointer text-sm font-medium">
              {t("table")}
            </summary>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[28rem] text-left text-sm">
                <caption className="sr-only">{t("table")}</caption>
                <colgroup span={hasColiforms ? 3 : 2} />
                <colgroup span={3} />
                <thead>
                  <tr>
                    <th scope="col" rowSpan={2} className="p-2">
                      {t("month")}
                    </th>
                    <th scope="col" rowSpan={2} className="p-2">
                      {t("belowDO")}
                    </th>
                    {hasColiforms && (
                      <th scope="col" rowSpan={2} className="p-2">
                        {t("aboveColiform")}
                      </th>
                    )}
                    <th scope="colgroup" colSpan={3} className="p-2">
                      {page("schedule.bod")}
                    </th>
                  </tr>
                  <tr>
                    {HISTORY_BANDS.map((band) => (
                      <th key={band} scope="col" className="p-2 font-medium">
                        {t(band)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-line-faint divide-y">
                  {results.map((month) => (
                    <tr key={month.month}>
                      <th
                        scope="row"
                        className="text-secondary p-2 align-top font-normal whitespace-nowrap"
                      >
                        {longMonth.format(monthDate(month.month))}
                      </th>
                      <td className="p-2 align-top tabular-nums">
                        {share.format(month.shareBelowDO)}
                      </td>
                      {hasColiforms && (
                        <td className="p-2 align-top tabular-nums">
                          {month.shareAboveColiform === null
                            ? page("scenarios.unavailable")
                            : share.format(month.shareAboveColiform)}
                        </td>
                      )}
                      {HISTORY_BANDS.map((band) => (
                        <td key={band} className="p-2 align-top tabular-nums">
                          {concentrationLabel(month[band])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </div>
      ) : (
        <p className="text-muted mt-2 text-sm">
          {page("scenarios.unavailable")}
        </p>
      )}
      <p className="text-muted mt-3 text-xs">
        {t.rich("caption", {
          provider: (chunks) => (
            <a
              href="https://open-meteo.com/en/docs/flood-api"
              className="underline"
            >
              {chunks}
            </a>
          ),
        })}
      </p>
    </section>
  );
}
