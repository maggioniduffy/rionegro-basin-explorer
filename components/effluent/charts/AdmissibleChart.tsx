"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import { useChartWidth } from "@/components/effluent/charts/use-width";
import { niceTicks } from "@/components/effluent/charts/ProfileChart";
import { FORECAST_BANDS, type DischargeDay } from "@/lib/effluent/schedule";

const LEFT = 44;
const RIGHT = 8;
const TOP = 24;
const AXIS = 30;
const TREATED = { stroke: "var(--text-secondary)", strokeDasharray: "4 4" };

/** Chart height by width: shorter on phones, with the same 11px text. */
const heightFor = (width: number) => (width < 480 ? 190 : 220);

interface Props {
  days: DischargeDay[];
  metric: "bod" | "coliforms";
  current: number;
  /** Unit of the axis, drawn horizontally above it. */
  unit: string;
  formatDate: (date: string) => string;
  formatTick: (value: number) => string;
  formatCurrent: (value: number) => string;
}

/**
 * Admissible concentration by forecast day: a bar at the median flow, a whisker over the p25 to
 * p75 flows, and the treated effluent as a dashed line. A day with no admissible value is a
 * cross at the axis; bars the treated effluent exceeds take the negative colour.
 */
export function AdmissibleChart({
  days,
  metric,
  current,
  unit,
  formatDate,
  formatTick,
  formatCurrent,
}: Props) {
  const t = useTranslations("effluents.schedule");
  const tv = useTranslations("effluents.scenarios.values");
  const id = useId();
  const values = days.flatMap((day) =>
    FORECAST_BANDS.flatMap((band) => day[band]?.[metric]?.admissible ?? []),
  );
  const hasValues = values.length > 0;
  const [ref, measured] = useChartWidth<HTMLDivElement>(hasValues);
  const width = measured ?? 640;

  if (!hasValues) {
    return (
      <p className="text-secondary text-sm">
        {t(metric)} · {t("current", { value: formatCurrent(current) })}
      </p>
    );
  }
  const height = heightFor(width);
  const bottom = height - AXIS;
  const high = Math.max(current, ...values, 1e-9) * 1.08;
  const plotWidth = width - LEFT - RIGHT;
  const slot = plotWidth / days.length;
  const barWidth = Math.min(30, slot * 0.5);
  const x = (i: number) => LEFT + slot * (i + 0.5);
  const y = (v: number) => bottom - (v / high) * (bottom - TOP);
  const dateStep = Math.ceil(days.length / Math.max(2, plotWidth / 80));

  return (
    <figure className="m-0 min-w-0 space-y-1">
      <div
        ref={ref}
        className="relative w-full min-w-0 overflow-hidden"
        style={{ height }}
      >
        {measured !== null && (
          <svg
            role="img"
            aria-labelledby={`${id}-title ${id}-desc`}
            width="100%"
            height={height}
            className="absolute top-0 left-0"
            viewBox={`0 0 ${width} ${height}`}
          >
            <title id={`${id}-title`}>{t(metric)}</title>
            <desc id={`${id}-desc`}>{t("chartDescription")}</desc>
            <text
              x={0}
              y={10}
              fontSize="11"
              fill="var(--text-secondary)"
              textAnchor="start"
            >
              {unit}
            </text>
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
                  y={bottom + 18}
                  textAnchor="middle"
                  className="fill-muted text-[11px]"
                >
                  {formatDate(date)}
                </text>
              ) : null,
            )}
            {days.map((day, i) => {
              const median = day.median?.[metric];
              const limits = FORECAST_BANDS.flatMap(
                (band) => day[band]?.[metric]?.admissible ?? [],
              );
              const cx = x(i);
              const bar = median?.admissible;
              return (
                <g key={day.date}>
                  {bar != null && (
                    <rect
                      x={cx - barWidth / 2}
                      y={y(bar)}
                      width={barWidth}
                      height={Math.max(bottom - y(bar), 0)}
                      fill={
                        median?.exceeds ? "var(--negative)" : "var(--accent)"
                      }
                    />
                  )}
                  {limits.length > 1 && (
                    <line
                      x1={cx}
                      x2={cx}
                      y1={y(Math.max(...limits))}
                      y2={y(Math.min(...limits))}
                      stroke="var(--text)"
                      strokeWidth="1.5"
                    />
                  )}
                  {bar == null && median && (
                    <>
                      {median.exceeds ? (
                        <path
                          d={`M${cx - 6} ${bottom - 12}l12 12m-12 0l12 -12`}
                          stroke="var(--negative)"
                          strokeWidth="2"
                        />
                      ) : null}
                      <text
                        x={cx}
                        y={bottom - 18}
                        textAnchor="middle"
                        fontSize="11"
                        fill={
                          median.exceeds
                            ? "var(--negative)"
                            : "var(--text-secondary)"
                        }
                      >
                        {median.exceeds ? tv("none") : tv("noLimit")}
                      </text>
                    </>
                  )}
                </g>
              );
            })}
            <line
              x1={LEFT}
              x2={width - RIGHT}
              y1={bottom}
              y2={bottom}
              stroke="var(--text-secondary)"
              strokeOpacity="0.5"
            />
            <line
              x1={LEFT}
              x2={width - RIGHT}
              y1={y(current)}
              y2={y(current)}
              {...TREATED}
            />
          </svg>
        )}
      </div>
      <figcaption className="text-muted flex flex-wrap gap-x-4 gap-y-1 text-[12.5px]">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="bg-accent inline-block size-2.5" />
          {t("median")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="bg-text inline-block h-3 w-[1.5px]" />
          {t("whisker")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="18" height="8" aria-hidden="true">
            <line x2="18" y1="4" y2="4" strokeWidth="2" {...TREATED} />
          </svg>
          {t("current", { value: formatCurrent(current) })}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block size-2.5 bg-(--negative)" />
          {t("chartExceeds")}
        </span>
      </figcaption>
    </figure>
  );
}
