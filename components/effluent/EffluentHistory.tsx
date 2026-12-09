"use client";

import { useLocale, useTranslations } from "next-intl";
import { Card, More } from "@/components/effluent/analysis/ui";
import { useHistoryRun } from "@/components/effluent/analysis/use-history";
import { HistoryChart } from "@/components/effluent/charts/HistoryChart";
import { HISTORY_BANDS } from "@/lib/effluent/history";

/** Dry-season risk: the share of days below the DO threshold by month, from the historical runs. */
export function EffluentHistory() {
  const locale = useLocale();
  const t = useTranslations("effluents.history");
  const page = useTranslations("effluents");
  const { available, run } = useHistoryRun();
  if (!available) return null;
  const results = run?.months ?? null;

  const shortMonth = new Intl.DateTimeFormat(locale, {
    month: "short",
    timeZone: "UTC",
  });
  const narrowMonth = new Intl.DateTimeFormat(locale, {
    month: "narrow",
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
  const chartShare = new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 0,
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
    <Card title={t("title")} meta={t("meta")} className="">
      {results && run ? (
        <>
          <p className="text-muted mb-3 text-sm">
            {t("lead", {
              threshold: `${concentration.format(run.doThresholdMgL)} mg/L`,
            })}
          </p>
          <HistoryChart
            months={results}
            formatMonth={(month) => shortMonth.format(monthDate(month))}
            formatNarrowMonth={(month) => narrowMonth.format(monthDate(month))}
            formatShare={chartShare.format}
          />
          <div className="mt-auto flex flex-col pt-3">
            <More label={t("more")} className="">
              <p>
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
            </More>
            <More label={t("table")} className="mt-1">
              <div className="overflow-x-auto">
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
            </More>
          </div>
        </>
      ) : (
        <>
          <p className="text-muted text-sm">{page("scenarios.unavailable")}</p>
          <More label={t("more")}>
            <p>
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
          </More>
        </>
      )}
    </Card>
  );
}
