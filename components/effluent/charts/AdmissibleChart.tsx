"use client";

import { useId, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { niceTicks } from "@/components/effluent/charts/ProfileChart";
import { FORECAST_BANDS, type DischargeDay } from "@/lib/effluent/schedule";

const HEIGHT = 184;
const LEFT = 48;
const RIGHT = 30;
const TOP = 12;
const BOTTOM = HEIGHT - 30;
const STYLES = {
  p25: { stroke: "var(--text-secondary)", strokeDasharray: "2 4" },
  median: { stroke: "var(--accent)" },
  p75: { stroke: "var(--text-secondary)", strokeDasharray: "7 4" },
};
const CURRENT = { stroke: "var(--warning)", strokeDasharray: "4 3" };

interface Props {
  days: DischargeDay[];
  metric: "bod" | "coliforms";
  current: number;
  formatDate: (date: string) => string;
  formatTick: (value: number) => string;
  formatCurrent: (value: number) => string;
}

export function AdmissibleChart({
  days,
  metric,
  current,
  formatDate,
  formatTick,
  formatCurrent,
}: Props) {
  const t = useTranslations("effluents.schedule");
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const values = days.flatMap((day) =>
    FORECAST_BANDS.flatMap((band) => day[band]?.[metric]?.admissible ?? []),
  );
  const hasValues = values.length > 0;

  useEffect(() => {
    if (!hasValues || !ref.current) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.max(240, Math.floor(entry.contentRect.width)));
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [hasValues]);

  if (!hasValues) {
    return (
      <p className="text-secondary text-sm">
        {t(metric)} · {t("current", { value: formatCurrent(current) })}
      </p>
    );
  }
  const high = Math.max(current, ...values, 1e-9) * 1.08;
  const plotWidth = width - LEFT - RIGHT;
  const x = (i: number) =>
    LEFT + (days.length === 1 ? 0.5 : i / (days.length - 1)) * plotWidth;
  const y = (v: number) => BOTTOM - (v / high) * (BOTTOM - TOP);
  const dateStep = Math.ceil(days.length / Math.max(2, plotWidth / 75));

  return (
    <figure className="space-y-1">
      <figcaption className="text-secondary text-sm font-medium">
        {t(metric)}
      </figcaption>
      <div ref={ref}>
        <svg
          role="img"
          aria-labelledby={`${id}-title ${id}-desc`}
          className="block w-full"
          viewBox={`0 0 ${width} ${HEIGHT}`}
        >
          <title id={`${id}-title`}>{t(metric)}</title>
          <desc id={`${id}-desc`}>{t("chartDescription")}</desc>
          {niceTicks(0, high).map((tick) => (
            <g key={tick}>
              <line
                x1={LEFT}
                x2={width - RIGHT}
                y1={y(tick)}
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
                {formatTick(tick)}
              </text>
            </g>
          ))}
          {days.map(({ date }, i) =>
            i % dateStep === 0 ? (
              <text
                key={date}
                x={x(i)}
                y={BOTTOM + 18}
                textAnchor="middle"
                className="fill-muted text-[11px]"
              >
                {formatDate(date)}
              </text>
            ) : null,
          )}
          <line
            x1={LEFT}
            x2={width - RIGHT}
            y1={y(current)}
            y2={y(current)}
            {...CURRENT}
          />
          {FORECAST_BANDS.map((band) => (
            <g key={band}>
              {days.map((day, i) => {
                const result = day[band]?.[metric];
                const value = result?.admissible;
                if (value == null) return null;
                const previous = days[i - 1]?.[band]?.[metric]?.admissible;
                const cx = x(i);
                const cy = y(value);
                return (
                  <g key={day.date}>
                    {previous != null && (
                      <line
                        x1={x(i - 1)}
                        x2={cx}
                        y1={y(previous)}
                        y2={cy}
                        strokeWidth="1.5"
                        {...STYLES[band]}
                      />
                    )}
                    {result?.exceeds ? (
                      <path
                        d={`M${cx - 3} ${cy - 3}l6 6m-6 0l6 -6`}
                        stroke="var(--warning)"
                        strokeWidth="1.5"
                      />
                    ) : (
                      <circle
                        cx={cx}
                        cy={cy}
                        r="1.8"
                        fill={STYLES[band].stroke}
                      />
                    )}
                  </g>
                );
              })}
            </g>
          ))}
        </svg>
      </div>
      <div className="text-muted flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {FORECAST_BANDS.map((band) => (
          <span className="inline-flex items-center gap-1.5" key={band}>
            <svg width="18" height="8" aria-hidden="true">
              <line x2="18" y1="4" y2="4" strokeWidth="2" {...STYLES[band]} />
            </svg>
            {t(band)}
          </span>
        ))}
        <span className="inline-flex items-center gap-1.5">
          <svg width="18" height="8" aria-hidden="true">
            <line x2="18" y1="4" y2="4" strokeWidth="2" {...CURRENT} />
          </svg>
          {t("current", { value: formatCurrent(current) })}
        </span>
        <span className="text-warning">{t("chartExceeds")}</span>
      </div>
    </figure>
  );
}
