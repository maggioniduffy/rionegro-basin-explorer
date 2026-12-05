"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import type { HistoricalMonthResult } from "@/lib/effluent/history";

const WIDTH = 480;
const HEIGHT = 160;
const LEFT = 45;
const RIGHT = WIDTH - 5;
const TOP = 12;
const BOTTOM = HEIGHT - 25;
const Y_TICKS = [0, 0.25, 0.5, 0.75, 1];

export function HistoryChart({
  months,
  formatMonth,
  formatShare,
}: {
  months: HistoricalMonthResult[];
  formatMonth: (month: number) => string;
  formatShare: (share: number) => string;
}) {
  const t = useTranslations("effluents.history");
  const id = useId();
  const hasColiforms = months.some(
    (month) => month.shareAboveColiform !== null,
  );
  const cellWidth = (RIGHT - LEFT) / 12;
  const y = (share: number) => BOTTOM - share * (BOTTOM - TOP);

  return (
    <figure className="space-y-1">
      <svg
        role="img"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-description`}
        className="block w-full"
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      >
        <title id={`${id}-title`}>{t("chartTitle")}</title>
        <desc id={`${id}-description`}>{t("chartDescription")}</desc>
        {Y_TICKS.map((tick) => (
          <g key={tick}>
            <line
              x1={LEFT}
              y1={y(tick)}
              x2={RIGHT}
              y2={y(tick)}
              stroke="var(--border)"
            />
            <text
              x={LEFT - 6}
              y={y(tick)}
              dy="0.32em"
              textAnchor="end"
              className="fill-muted text-[12px]"
            >
              {formatShare(tick)}
            </text>
          </g>
        ))}
        {months.map(({ month, shareBelowDO, shareAboveColiform }) => {
          const x = LEFT + (month - 0.5) * cellWidth;
          return (
            <g key={month}>
              <rect
                x={x - (hasColiforms ? 11 : 5)}
                y={y(shareBelowDO)}
                width={10}
                height={BOTTOM - y(shareBelowDO)}
                fill="var(--accent)"
              />
              {shareAboveColiform !== null && shareAboveColiform > 0 && (
                <rect
                  x={x + 2}
                  y={y(shareAboveColiform)}
                  width={9}
                  height={BOTTOM - y(shareAboveColiform)}
                  fill="none"
                  stroke="var(--text-secondary)"
                  strokeWidth="1.5"
                />
              )}
              <text
                x={x}
                y={BOTTOM + 18}
                textAnchor="middle"
                className="fill-muted text-[13px]"
              >
                {formatMonth(month)}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption className="text-secondary flex flex-wrap gap-x-4 gap-y-1 text-xs">
        <span className="inline-flex items-center gap-2">
          <span aria-hidden className="bg-accent size-2.5" />
          {t("belowDO")}
        </span>
        {hasColiforms && (
          <span className="inline-flex items-center gap-2">
            <span aria-hidden className="size-2.5 border border-current" />
            {t("aboveColiform")}
          </span>
        )}
      </figcaption>
    </figure>
  );
}
