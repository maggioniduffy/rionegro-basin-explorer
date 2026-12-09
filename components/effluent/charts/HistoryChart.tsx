"use client";

import { useId } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useChartWidth } from "@/components/effluent/charts/use-width";
import type { HistoricalMonthResult } from "@/lib/effluent/history";

const LEFT = 40;
const RIGHT = 6;
const TOP = 24;
const AXIS = 28;
const Y_TICKS = [0, 0.25, 0.5, 0.75, 1];
/** A month at or above this share of days is a breach month. */
const HALF = 0.5;

/** Chart height by width: shorter on phones, with the same 11px text. */
const heightFor = (width: number) => (width < 480 ? 190 : 220);

/**
 * The share of days below the dissolved-oxygen threshold by calendar month; months with half the
 * days or more are in the negative colour, the rest neutral. An outline bar is the coliform share.
 */
export function HistoryChart({
  months,
  formatMonth,
  formatNarrowMonth,
  formatShare,
}: {
  months: HistoricalMonthResult[];
  formatMonth: (month: number) => string;
  formatNarrowMonth: (month: number) => string;
  formatShare: (share: number) => string;
}) {
  const t = useTranslations("effluents.history");
  const locale = useLocale();
  const id = useId();
  const [ref, measured] = useChartWidth<HTMLElement>();
  const width = measured ?? 560;
  const hasColiforms = months.some(
    (month) => month.shareAboveColiform !== null,
  );

  const height = heightFor(width);
  const bottom = height - AXIS;
  const cell = (width - LEFT - RIGHT) / 12;
  const barWidth = Math.min(28, cell * (hasColiforms ? 0.4 : 0.6));
  const y = (share: number) => bottom - share * (bottom - TOP);
  // Short names when they fit (about 4 characters at 11px), the narrow form otherwise.
  const label = cell >= 36 ? formatMonth : formatNarrowMonth;
  const percent = new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 0,
  });
  const peak = months.reduce<HistoricalMonthResult | null>(
    (best, m) => (!best || m.shareBelowDO > best.shareBelowDO ? m : best),
    null,
  );

  return (
    <figure ref={ref} className="m-0 min-w-0 space-y-1">
      <div
        className="relative w-full min-w-0 overflow-hidden"
        style={{ height }}
      >
        {measured !== null && (
          <svg
            role="img"
            aria-labelledby={`${id}-title`}
            aria-describedby={`${id}-description`}
            width="100%"
            height={height}
            className="absolute top-0 left-0"
            viewBox={`0 0 ${width} ${height}`}
          >
            <title id={`${id}-title`}>{t("chartTitle")}</title>
            <desc id={`${id}-description`}>{t("chartDescription")}</desc>
            {Y_TICKS.map((tick) => (
              <g key={tick}>
                <line
                  x1={LEFT}
                  y1={y(tick)}
                  x2={width - RIGHT}
                  y2={y(tick)}
                  stroke="var(--border)"
                />
                <text
                  x={LEFT - 6}
                  y={y(tick)}
                  dy="0.32em"
                  textAnchor="end"
                  className="fill-muted text-[11px]"
                >
                  {formatShare(tick)}
                </text>
              </g>
            ))}
            {months.map(({ month, shareBelowDO, shareAboveColiform }) => {
              const x = LEFT + (month - 0.5) * cell;
              const left = hasColiforms ? x - barWidth - 1 : x - barWidth / 2;
              return (
                <g key={month}>
                  <rect
                    x={left}
                    y={y(shareBelowDO)}
                    width={barWidth}
                    height={bottom - y(shareBelowDO)}
                    fill={
                      shareBelowDO >= HALF
                        ? "var(--negative)"
                        : "var(--text-tertiary)"
                    }
                    fillOpacity={shareBelowDO >= HALF ? 1 : 0.55}
                  />
                  {shareAboveColiform !== null && shareAboveColiform > 0 && (
                    <rect
                      x={x + 1}
                      y={y(shareAboveColiform)}
                      width={barWidth}
                      height={bottom - y(shareAboveColiform)}
                      fill="none"
                      stroke="var(--text-secondary)"
                      strokeWidth="1.5"
                    />
                  )}
                  {peak && peak.month === month && shareBelowDO > 0 && (
                    <text
                      x={left + barWidth / 2}
                      y={y(shareBelowDO) - 6}
                      textAnchor="middle"
                      fontSize="11"
                      fill="var(--text)"
                    >
                      {percent.format(shareBelowDO)}
                    </text>
                  )}
                  <text
                    x={x}
                    y={bottom + 18}
                    textAnchor="middle"
                    className="fill-muted text-[11px]"
                  >
                    {label(month)}
                  </text>
                </g>
              );
            })}
          </svg>
        )}
      </div>
      <figcaption className="text-muted flex flex-wrap gap-x-4 gap-y-1 text-[12.5px]">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block size-2.5 bg-(--negative)" />
          {t("legendHalf")}
        </span>
        {hasColiforms && (
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="size-2.5 border border-current" />
            {t("aboveColiform")}
          </span>
        )}
      </figcaption>
    </figure>
  );
}
