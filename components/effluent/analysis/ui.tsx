"use client";

import { useTranslations } from "next-intl";
import { useId, type KeyboardEvent, type ReactNode } from "react";
import { useMapStore } from "@/lib/store";

/** Flat dashboard card: one surface, a 1px border and an 8px radius. */
export const CARD_CLASS =
  "bg-surface border-line-card flex min-w-0 flex-col rounded-lg border p-4 sm:px-5 sm:py-[18px]";

/** The negative colour is only ever applied to a breach. */
export const NEGATIVE = "text-(--negative)";

/** A card with its title row (title left, a muted period or scope line right). */
export function Card({
  title,
  meta,
  children,
  className = "",
  busy,
}: {
  title: string;
  meta?: ReactNode;
  children: ReactNode;
  className?: string;
  busy?: boolean;
}) {
  const id = useId();
  return (
    <section
      className={`${CARD_CLASS} ${className}`}
      aria-labelledby={id}
      aria-busy={busy}
    >
      <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 id={id} className="text-[15px] font-semibold tracking-[-0.005em]">
          {title}
        </h2>
        {meta && (
          <span className="text-tertiary ml-auto text-[12.5px]">{meta}</span>
        )}
      </div>
      {children}
    </section>
  );
}

/** A closed-by-default toggle for the text a card keeps out of sight. */
export function More({
  label,
  children,
  defaultOpen,
  className = "mt-3",
}: {
  label: string;
  children: ReactNode;
  defaultOpen?: boolean;
  className?: string;
}) {
  return (
    <details className={`group ${className}`} open={defaultOpen}>
      <summary className="text-muted hover:text-text inline-flex min-h-8 cursor-pointer list-none items-center gap-1.5 text-[13px] [&::-webkit-details-marker]:hidden">
        <span
          aria-hidden
          className="size-1.5 -rotate-45 border-r-[1.5px] border-b-[1.5px] border-current transition-transform group-open:rotate-45"
        />
        {label}
      </summary>
      <div className="text-muted mt-2 flex max-w-[70ch] flex-col gap-2 text-[13.5px] leading-[1.55]">
        {children}
      </div>
    </details>
  );
}

export interface TabItem<T extends string> {
  id: T;
  label: string;
  disabled?: boolean;
}

/** Underlined tabs with a panel; arrow keys move between the enabled tabs. */
export function Tabs<T extends string>({
  label,
  value,
  onChange,
  tabs,
  children,
}: {
  label: string;
  value: T;
  onChange: (id: T) => void;
  tabs: TabItem<T>[];
  children: ReactNode;
}) {
  const base = useId();
  const enabled = tabs.filter((tab) => !tab.disabled);
  const move = (e: KeyboardEvent<HTMLButtonElement>, id: T) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const at = enabled.findIndex((tab) => tab.id === id);
    const step = e.key === "ArrowRight" ? 1 : -1;
    const next = enabled[(at + step + enabled.length) % enabled.length];
    if (!next) return;
    onChange(next.id);
    document.getElementById(`${base}-${next.id}`)?.focus();
  };
  return (
    <>
      <div
        role="tablist"
        aria-label={label}
        className="border-line-card -mt-1 mb-3.5 flex gap-4 overflow-x-auto border-b text-[13.5px] whitespace-nowrap"
      >
        {tabs.map((tab) => (
          <button
            key={tab.id}
            id={`${base}-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={value === tab.id}
            aria-controls={`${base}-panel`}
            aria-disabled={tab.disabled || undefined}
            tabIndex={value === tab.id ? 0 : -1}
            onClick={() => !tab.disabled && onChange(tab.id)}
            onKeyDown={(e) => move(e, tab.id)}
            className={`min-h-9 shrink-0 pb-1.5 ${
              value === tab.id
                ? "text-text shadow-[inset_0_-2px_0_var(--text)]"
                : tab.disabled
                  ? "text-tertiary cursor-not-allowed opacity-70"
                  : "text-muted hover:text-text"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id={`${base}-panel`}
        aria-labelledby={`${base}-${value}`}
        className="flex min-w-0 flex-1 flex-col"
      >
        {children}
      </div>
    </>
  );
}

/** A figure with its unit as a smaller muted suffix. */
export function Figure({
  value,
  unit,
  className = "",
}: {
  value: string;
  unit?: string;
  className?: string;
}) {
  return (
    <span className={`font-mono tracking-[-0.01em] tabular-nums ${className}`}>
      {value}
      {unit && (
        <span className="text-muted ml-1 font-sans text-[0.62em] tracking-normal">
          {unit}
        </span>
      )}
    </span>
  );
}

/** "12.3 km" into its number and unit, so the unit can be set smaller. */
export function splitUnit(text: string): [string, string] {
  const match = /^(.*?)[\s  ]+([^\s  ]+)$/.exec(text);
  return match ? [match[1]!, match[2]!] : [text, ""];
}

/** The selected river-flow scenario in words (the long-term mean, today, a forecast day or the measured level). */
export function useScenarioLabel(dates: string[] | null): string | null {
  const te = useTranslations("effluent");
  const scenario = useMapStore((s) =>
    s.effluent ? s.effluent.overrides.scenario : null,
  );
  if (scenario === null) return null;
  if (scenario === undefined) return te("scenario.mean");
  if (scenario === "today") return te("scenario.today");
  if ("level" in scenario) return te("level.label");
  const date = dates?.[scenario.day];
  return date
    ? te("scenario.dayDated", { day: scenario.day + 1, date })
    : te("scenario.day", { day: scenario.day + 1 });
}
