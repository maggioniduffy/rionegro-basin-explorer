"use client";

import { useLocale, useTranslations } from "next-intl";
import { useRegion } from "@/components/RegionProvider";
import {
  EFFLUENT_FIELDS,
  FORECAST_STATS,
  useEffluentInputs,
  type ForecastStat,
  type ScenarioKind,
} from "@/components/effluent/use-effluent-inputs";
import {
  INPUT_BOUNDS,
  levelInputBounds,
  type InputBounds,
  type InputField,
} from "@/lib/effluent/inputs";
import { getEffluentRegion } from "@/lib/effluent/registry";
import { useMapStore } from "@/lib/store";

const SELECT =
  "border-line bg-panel-glass min-h-10 rounded-md border px-2 text-sm";

/** The outfall select; moving it keeps the overrides. */
export function OutfallSelect() {
  const t = useTranslations("effluent");
  const region = useRegion();
  const reach = useMapStore((s) => s.effluent?.reach ?? null);
  const moveOutfall = useMapStore((s) => s.moveOutfall);
  const data = getEffluentRegion(region);
  if (!data || reach === null) return null;
  const outfalls = data.config.outfalls;
  const configured = outfalls.some((o) => o.reach === reach);
  return (
    <label className="flex flex-col gap-1">
      <span className="text-muted text-xs">{t("outfall")}</span>
      <select
        className={SELECT}
        value={reach}
        onChange={(e) => moveOutfall(Number(e.target.value))}
      >
        {outfalls.map((o) => (
          <option key={o.id} value={o.reach}>
            {o.name}
          </option>
        ))}
        {!configured && (
          <option value={reach}>{t("customReach", { id: reach })}</option>
        )}
      </select>
    </label>
  );
}

/**
 * The basic inputs of the simulated discharge, shared by the map panel and the analysis page:
 * outfall (unless `outfallPicker` is off), effluent values, removal, scenario and reset.
 */
export function EffluentInputs({
  outfallPicker = true,
}: {
  outfallPicker?: boolean;
}) {
  const t = useTranslations("effluent");
  const inputs = useEffluentInputs();
  if (!inputs) return null;
  const {
    overrides,
    dates,
    base,
    configured,
    defaults,
    commit,
    forecast,
    level,
    rating,
    ratedGauge,
    stageM,
    stageFlow,
    levelFailure,
    days,
    scenarioKind,
    removal,
    hasOverride,
  } = inputs;
  const scenarioValue =
    scenarioKind === "forecast" && forecast ? `d${forecast.day}` : scenarioKind;
  const pickScenario = (value: string, stat: ForecastStat) => {
    if (value.startsWith("d"))
      inputs.pickScenario("forecast", Number(value.slice(1)), stat);
    else inputs.pickScenario(value as ScenarioKind);
  };
  const clear = inputs.clear;

  return (
    <section className="flex flex-col gap-3" aria-label={t("inputs")}>
      {outfallPicker && <OutfallSelect />}
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-muted text-xs font-medium tracking-wide uppercase">
          {t("inputs")}
        </h3>
        <button
          type="button"
          disabled={!hasOverride}
          onClick={clear}
          className="border-line min-h-10 rounded-md border px-3 text-sm disabled:opacity-50"
        >
          {t("reset")}
        </button>
      </div>
      <p className="text-muted text-xs">
        {t(configured ? "defaultsOutfall" : "defaultsAssumption", {
          name: base.name,
        })}
      </p>
      {EFFLUENT_FIELDS.map((field) => (
        <NumberField
          key={field}
          field={field}
          label={t(`fields.${field}`)}
          unit={t(`units.${field}`)}
          value={overrides[field] ?? defaults[field]}
          placeholder={defaults[field] === null ? t("notSet") : undefined}
          onCommit={(raw) => commit(field, raw, defaults[field])}
        />
      ))}
      <label className="flex flex-col gap-1">
        <span className="flex justify-between text-sm">
          {t("fields.removalPct")}
          <span className="font-mono tabular-nums">{removal} %</span>
        </span>
        <input
          type="range"
          min={INPUT_BOUNDS.removalPct.min}
          max={INPUT_BOUNDS.removalPct.max}
          step={INPUT_BOUNDS.removalPct.step ?? 1}
          value={removal}
          onChange={(e) => {
            inputs.commitRemoval(e.target.value);
          }}
          style={{ "--fill": `${removal}%` } as React.CSSProperties}
          className="range-slider"
        />
        <Limit bounds={INPUT_BOUNDS.removalPct} unit="%" />
      </label>
      <div className="flex flex-col gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-muted text-xs">{t("scenario.label")}</span>
          <select
            className={SELECT}
            value={scenarioValue}
            onChange={(e) =>
              pickScenario(e.target.value, forecast?.stat ?? "median")
            }
          >
            <option value="mean">{t("scenario.mean")}</option>
            <option value="today">{t("scenario.today")}</option>
            {Array.from({ length: days }, (_, i) => (
              <option key={i} value={`d${i}`}>
                {dates?.[i]
                  ? t("scenario.dayDated", { day: i + 1, date: dates[i] })
                  : t("scenario.day", { day: i + 1 })}
              </option>
            ))}
            <option value="level" disabled={!rating}>
              {t("level.label")}
            </option>
          </select>
        </label>
        {!rating && ratedGauge && (
          <p className="text-muted text-xs">
            {t("level.reachOnly", { gauge: ratedGauge.name })}
          </p>
        )}
        {level && rating && (
          <>
            <NumberField
              field="stageM"
              bounds={levelInputBounds(rating.curve.validity)}
              label={t("level.stage", { gauge: rating.gauge.name })}
              unit="m"
              value={stageM}
              onCommit={(raw) => {
                const value = inputs.commitStage(raw);
                return value;
              }}
            />
            {stageFlow?.outOfRange && (
              <p className="text-warning text-xs" role="status">
                {t(`level.${stageFlow.outOfRange}`)}
              </p>
            )}
            {levelFailure && (
              <p className="text-warning text-sm" role="status">
                {t(`level.${levelFailure}`)}
              </p>
            )}
            <p className="text-muted text-xs">{t("level.lowFlow")}</p>
          </>
        )}
        {forecast && (
          <label className="flex flex-col gap-1">
            <span className="text-muted text-xs">{t("scenario.stat")}</span>
            <select
              className={SELECT}
              value={forecast.stat}
              onChange={(e) =>
                inputs.pickScenario(
                  "forecast",
                  forecast.day,
                  e.target.value as ForecastStat,
                )
              }
            >
              {FORECAST_STATS.map((s) => (
                <option key={s} value={s}>
                  {t(`scenario.stats.${s}`)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
    </section>
  );
}

function Limit({ bounds, unit }: { bounds: InputBounds; unit: string }) {
  const t = useTranslations("effluent");
  const locale = useLocale();
  const { min, max } = bounds;
  const n = new Intl.NumberFormat(locale);
  return (
    <span className="text-muted text-xs">
      {t("limit", { min: n.format(min), max: n.format(max), unit })}
    </span>
  );
}

/** A number field that commits on blur or Enter; `onCommit` returns the stored value, null to revert. */
export function NumberField({
  field,
  bounds,
  label,
  unit,
  value,
  placeholder,
  onCommit,
}: {
  label: string;
  unit: string;
  value: number | null;
  placeholder?: string;
  onCommit: (raw: string) => number | null;
} & (
  | { field: InputField; bounds?: never }
  | { field: "stageM"; bounds: InputBounds }
)) {
  const id = `effluent-${field}`;
  const shown = value === null ? "" : String(value);
  const limits = field === "stageM" ? bounds : INPUT_BOUNDS[field];
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <input
          // Remounts when the stored value changes (reset, URL), dropping the draft text.
          key={shown}
          id={id}
          type="number"
          inputMode="decimal"
          min={limits.min}
          max={limits.max}
          step={field === "stageM" ? (limits.step ?? "any") : "any"}
          defaultValue={shown}
          placeholder={placeholder}
          onBlur={(e) => {
            const input = e.currentTarget;
            if (
              field === "stageM" &&
              (input.validity.rangeUnderflow || input.validity.rangeOverflow)
            ) {
              input.reportValidity();
              return;
            }
            const v = onCommit(input.value);
            input.value = v === null ? shown : String(v);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          className="border-line bg-panel-glass min-h-10 w-full rounded-md border px-2 text-right font-mono text-sm tabular-nums"
        />
        <span className="text-muted w-16 shrink-0 text-xs">{unit}</span>
      </div>
      <Limit bounds={limits} unit={unit} />
    </div>
  );
}
