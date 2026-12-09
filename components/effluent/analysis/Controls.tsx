"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { More } from "@/components/effluent/analysis/ui";
import {
  useEffluentInputs,
  FORECAST_STATS,
  type EffluentField,
  type ForecastStat,
  type ScenarioKind,
} from "@/components/effluent/use-effluent-inputs";
import { EffluentModelSettings } from "@/components/effluent/EffluentModelSettings";
import { OutfallSelect } from "@/components/effluent/EffluentInputs";
import {
  INPUT_BOUNDS,
  levelInputBounds,
  type InputBounds,
} from "@/lib/effluent/inputs";

/** Row 2 order of the effluent fields (the shared hook lists them in the panel's order). */
const ROW_FIELDS = [
  "flowM3s",
  "bodMgL",
  "doMgL",
  "coliformsPer100mL",
] as const satisfies readonly EffluentField[];

const CONTROL =
  "border-line bg-bg min-h-10 rounded-md border px-2.5 text-sm text-text";

/**
 * The simulation inputs in one horizontal card: outfall, river-flow scenario, effluent values,
 * removal and the model settings. Writes through the same store actions and rounding as the
 * map panel's EffluentInputs, so `?ef=` stays in step.
 */
export function Controls() {
  const t = useTranslations("effluents.inputs");
  const te = useTranslations("effluent");
  const [editing, setEditing] = useState(false);
  const editId = useId();
  const inputs = useEffluentInputs();
  if (!inputs) return null;
  const {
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
    scenarioKind: active,
    valueOf: value,
    hasOverride,
  } = inputs;
  const segments: { id: ScenarioKind; label: string; disabled?: boolean }[] = [
    { id: "mean", label: te("scenario.mean") },
    { id: "today", label: t("today") },
    { id: "forecast", label: t("forecast") },
    { id: "level", label: te("level.label"), disabled: !rating },
  ];
  const pick = (id: ScenarioKind) => {
    if (id !== active) inputs.pickScenario(id);
  };
  const fieldLabel: Record<EffluentField, string> = {
    flowM3s: te("fields.flowM3s"),
    bodMgL: te("fields.bodMgL"),
    doMgL: t("do"),
    coliformsPer100mL: te("fields.coliformsPer100mL"),
  };
  const shown = (n: number | null) => (n === null ? "–" : String(n));
  const summary = t("summary", {
    flow: `${shown(value("flowM3s"))} ${te("units.flowM3s")}`,
    bod: `${shown(value("bodMgL"))} ${te("units.bodMgL")}`,
    doValue: `${shown(value("doMgL"))} ${te("units.doMgL")}`,
  });

  return (
    <section
      aria-label={t("title")}
      className="bg-surface border-line-card relative flex flex-col gap-3 rounded-lg border px-3.5 py-3"
    >
      <div className="flex flex-wrap items-end gap-x-3 gap-y-3">
        <div className="min-w-0 max-sm:w-full">
          <OutfallSelect />
        </div>

        <div className="flex min-w-0 flex-col gap-1 max-sm:w-full">
          <span id={`${editId}-flow`} className="text-muted text-xs">
            {t("riverFlow")}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-labelledby={`${editId}-flow`}
              className="border-line bg-bg flex min-h-10 gap-0.5 overflow-x-auto rounded-md border p-0.5 max-sm:max-w-full"
            >
              {segments.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={active === s.id}
                  disabled={s.disabled}
                  onClick={() => pick(s.id)}
                  className={`rounded px-2.5 text-[13.5px] whitespace-nowrap disabled:opacity-50 ${
                    active === s.id
                      ? "bg-surface-active text-text"
                      : "text-muted hover:text-text"
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
            {forecast && (
              <>
                <select
                  aria-label={t("day")}
                  className={CONTROL}
                  value={forecast.day}
                  onChange={(e) =>
                    inputs.pickScenario(
                      "forecast",
                      Number(e.target.value),
                      forecast.stat,
                    )
                  }
                >
                  {Array.from({ length: days }, (_, i) => (
                    <option key={i} value={i}>
                      {dates?.[i]
                        ? te("scenario.dayDated", {
                            day: i + 1,
                            date: dates[i],
                          })
                        : te("scenario.day", { day: i + 1 })}
                    </option>
                  ))}
                </select>
                <select
                  aria-label={te("scenario.stat")}
                  className={CONTROL}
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
                      {te(`scenario.stats.${s}`)}
                    </option>
                  ))}
                </select>
              </>
            )}
            {level && rating && (
              <Field
                id="effluent-stageM"
                label={te("level.stage", { gauge: rating.gauge.name })}
                unit="m"
                value={stageM}
                bounds={levelInputBounds(rating.curve.validity)}
                stage
                onCommit={inputs.commitStage}
              />
            )}
          </div>
        </div>

        <div className="ml-auto flex items-center gap-2 max-sm:w-full">
          <button
            type="button"
            disabled={!hasOverride}
            onClick={inputs.clear}
            className="border-line-strong text-text min-h-10 rounded-lg border px-3.5 text-sm disabled:opacity-50"
          >
            {te("reset")}
          </button>
          <SettingsPopover label={t("settings")}>
            <EffluentModelSettings />
          </SettingsPopover>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-x-3 gap-y-3">
        {/* Phones fold the effluent fields into a summary line and an "Edit effluent" disclosure. */}
        <div className="text-muted flex w-full items-center justify-between gap-3 text-[13.5px] sm:hidden">
          <span className="min-w-0">{summary}</span>
          <button
            type="button"
            aria-expanded={editing}
            aria-controls={editId}
            onClick={() => setEditing((v) => !v)}
            className="border-line-strong text-text min-h-10 shrink-0 rounded-lg border px-3.5 text-sm"
          >
            {t("edit")}
          </button>
        </div>
        <div
          id={editId}
          className={`${editing ? "grid grid-cols-2" : "hidden"} w-full gap-3 sm:flex sm:w-auto sm:flex-wrap sm:items-end`}
        >
          {ROW_FIELDS.map((field) => (
            <Field
              key={field}
              id={`effluent-${field}`}
              label={fieldLabel[field]}
              unit={te(`units.${field}`)}
              value={value(field)}
              placeholder={defaults[field] === null ? te("notSet") : undefined}
              bounds={INPUT_BOUNDS[field]}
              onCommit={(raw) => commit(field, raw, defaults[field])}
            />
          ))}
          <Field
            id="effluent-removalPct"
            label={t("removal")}
            unit="%"
            value={inputs.removal}
            bounds={INPUT_BOUNDS.removalPct}
            onCommit={inputs.commitRemoval}
          />
        </div>
      </div>

      {stageFlow?.outOfRange && (
        <p className="text-warning text-xs" role="status">
          {te(`level.${stageFlow.outOfRange}`)}
        </p>
      )}
      {levelFailure && (
        <p className="text-warning text-sm" role="status">
          {te(`level.${levelFailure}`)}
        </p>
      )}
      <More label={t("about")} className="">
        <p>
          {te(configured ? "defaultsOutfall" : "defaultsAssumption", {
            name: base.name,
          })}
        </p>
        {!rating && ratedGauge && (
          <p>{te("level.reachOnly", { gauge: ratedGauge.name })}</p>
        )}
        {level && rating && <p>{te("level.lowFlow")}</p>}
      </More>
    </section>
  );
}

/** A compact labelled number input that commits on blur or Enter; `onCommit` returns the stored value, null to revert. */
function Field({
  id,
  label,
  unit,
  value,
  placeholder,
  bounds,
  stage = false,
  onCommit,
}: {
  id: string;
  label: string;
  unit: string;
  value: number | null;
  placeholder?: string;
  bounds: InputBounds;
  stage?: boolean;
  onCommit: (raw: string) => number | null;
}) {
  const te = useTranslations("effluent");
  const shown = value === null ? "" : String(value);
  const limit = te("limit", {
    min: bounds.min,
    max: bounds.max,
    unit,
  });
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-muted text-xs">
        {label}
      </label>
      <div className="border-line bg-bg flex min-h-10 items-center gap-1.5 rounded-md border px-2.5 sm:w-[104px]">
        <input
          // Remounts when the stored value changes (reset, URL), dropping the draft text.
          key={shown}
          id={id}
          type="number"
          inputMode="decimal"
          title={limit}
          min={bounds.min}
          max={bounds.max}
          step={stage ? (bounds.step ?? "any") : "any"}
          defaultValue={shown}
          placeholder={placeholder}
          onBlur={(e) => {
            const input = e.currentTarget;
            if (
              stage &&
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
          className="text-text placeholder:text-tertiary min-w-0 flex-1 bg-transparent font-mono text-[13.5px] tabular-nums outline-none"
        />
        <span className="text-muted shrink-0 text-xs">{unit}</span>
      </div>
    </div>
  );
}

/** The "Model settings" button and its popover (Escape or an outside click closes it). */
function SettingsPopover({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  return (
    <div
      ref={root}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          setOpen(false);
          button.current?.focus();
        }
      }}
    >
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        aria-haspopup="dialog"
        onClick={() => setOpen((v) => !v)}
        className="border-line-strong text-text min-h-10 rounded-lg border px-3.5 text-sm whitespace-nowrap"
      >
        {label}
      </button>
      {open && (
        <div
          id={id}
          role="dialog"
          aria-label={label}
          className="bg-surface-raised border-line absolute top-full right-0 left-0 z-20 mt-2 max-h-[70vh] overflow-y-auto rounded-lg border p-4 sm:left-auto sm:w-[26rem]"
        >
          {children}
        </div>
      )}
    </div>
  );
}
