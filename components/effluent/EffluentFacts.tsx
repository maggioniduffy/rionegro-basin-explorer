"use client";

import { useLocale, useTranslations } from "next-intl";
import { useMemo, type ReactNode } from "react";
import {
  Figure,
  More,
  NEGATIVE,
  splitUnit,
} from "@/components/effluent/analysis/ui";
import { useRegion } from "@/components/RegionProvider";
import { useFormat } from "@/components/panel/parts";
import { paramsWithLevels } from "@/lib/effluent/profile";
import { getEffluentRegion } from "@/lib/effluent/registry";
import { uncertaintyBand, type Band } from "@/lib/effluent/river";
import { useEffluentRun } from "@/lib/effluent/use-run";

/**
 * The key results strip: minimum dissolved oxygen, the stretch below the threshold, the
 * admissible BOD₅ and the required removal. The ranges over the 3 × 3 grid of kd (and coliform
 * decay) × Manning n and the source lines sit behind one toggle. Null unless the run is ok.
 */
export function EffluentFacts() {
  const t = useTranslations("effluents.facts");
  const te = useTranslations("effluent");
  const locale = useLocale();
  const region = useRegion();
  const run = useEffluentRun();
  const f = useFormat();
  const data = getEffluentRegion(region);

  // Nine more admissible-load runs (about 27 simulations); memoized on the run.
  const band = useMemo(() => {
    if (run.status !== "ok" || !data) return null;
    try {
      const { rawEffluent, params, scenario, thresholds } = run.inputs;
      return uncertaintyBand({
        net: data.net,
        effluent: rawEffluent,
        scenario,
        thresholds,
        paramsFor: (levels) => paramsWithLevels(data.config, params, levels),
      });
    } catch (error) {
      console.error(error);
      return null;
    }
  }, [run, data]);

  if (run.status !== "ok" || !data) return null;
  const { summary } = run.result;
  const { coefficients } = data.config;
  const flow = run.inputs.rawEffluent.flowM3s;
  const num = (n: number, digits = 3) =>
    new Intl.NumberFormat(locale, { maximumSignificantDigits: digits }).format(
      n,
    );
  const mgL = (n: number) => `${num(n)} mg/L`;
  const per100 = (n: number) => te("results.coliformsValue", { n: num(n, 2) });
  const pct = (n: number) => `${num(n, 2)} %`;

  const range = (
    b: Band | null | undefined,
    fmt: (n: number) => string,
    nullWord: string,
  ) => {
    if (!b || b.min === b.max) return null;
    const end = (v: number | null) => (v === null ? nullWord : fmt(v));
    return t("range", { lo: end(b.min), hi: end(b.max) });
  };

  const plumeValue = (p: { km: number; lastKm: number | null }) =>
    p.km === 0
      ? te("results.plumeNone")
      : p.lastKm === null
        ? f("km", p.km)
        : te("results.plumeKmLast", {
            km: f("km", p.km),
            last: f("km", p.lastKm),
          });
  const plume = (
    key: "do" | "bod" | "coliforms",
    p: { km: number; lastKm: number | null } | null,
    b: Band | null | undefined,
  ) =>
    p && (
      <Detail
        key={key}
        label={t("plume", { pollutant: te(`pollutants.${key}`) })}
        value={plumeValue(p)}
        lines={[range(b, (n) => f("km", n), t("noLimit"))]}
      />
    );

  const admissible = (
    key: "bod" | "coliforms",
    a: {
      admissible: number | null;
      baseViolates: boolean;
      cause: string | null;
      requiredRemovalPct: number | null;
    },
    concentration: Band | null | undefined,
    removal: Band | null | undefined,
    fmt: (n: number) => string,
  ) => {
    const label = te(
      key === "bod" ? "results.admissibleBod" : "results.admissibleColiforms",
    );
    if (a.baseViolates)
      return (
        <Detail
          key={key}
          label={label}
          value={te(
            `results.violates.${a.cause === "effluentDo" ? "effluentDo" : "background"}`,
          )}
          lines={[]}
        />
      );
    return (
      <Detail
        key={key}
        label={label}
        value={
          a.admissible === null ? te("results.neverBinds") : fmt(a.admissible)
        }
        lines={[
          a.admissible !== null && key === "bod"
            ? t("kgPerDay", {
                kgD: num(a.admissible * flow * 86.4),
                flow: f("m3s", flow),
              })
            : null,
          range(concentration, fmt, t("noLimit")),
          t("removal", { value: pct(a.requiredRemovalPct ?? 0) }),
          range(removal, pct, t("noRemovalEnough")),
        ]}
      />
    );
  };

  const kdBand = `${coefficients.kdPerDay.low}–${coefficients.kdPerDay.high}`;
  const nBand = `${coefficients.manningN.low}–${coefficients.manningN.high}`;

  // The four lead figures.
  const threshold = run.inputs.thresholds.doMinMgL;
  const minDo = summary.minDo;
  const breach = minDo.mgL < threshold;
  const delta = mgL(Math.abs(minDo.mgL - threshold));
  const where =
    minDo.km === 0 ? t("atOutfall") : t("atKm", { km: f("km", minDo.km) });
  const emphasis = (chunks: ReactNode) => (
    <span className={breach ? NEGATIVE : "text-text"}>{chunks}</span>
  );
  const [stretch, stretchUnit] = splitUnit(f("km", summary.plume.do.km));
  const bod = run.admissible.bod;
  const treated = run.inputs.effluent.bodMgL;
  const within = bod.admissible === null || treated <= bod.admissible;
  const removalPct = bod.requiredRemovalPct ?? 0;

  const cells: {
    label: string;
    value: ReactNode;
    sub: ReactNode;
    lead?: boolean;
  }[] = [
    {
      label: te("results.minDo"),
      lead: true,
      value: <Figure value={num(minDo.mgL)} unit="mg/L" />,
      sub: t.rich(breach ? "below" : "above", {
        delta,
        threshold: mgL(threshold),
        where,
        em: emphasis,
      }),
    },
    {
      label: t("stretch"),
      value: <Figure value={stretch} unit={stretchUnit} />,
      sub: t("ofTotal", { total: f("km", summary.totalKm) }),
    },
    {
      label: te("results.admissibleBod"),
      value: bod.baseViolates ? (
        <span className={`text-[22px] font-medium ${NEGATIVE}`}>
          {t("none")}
        </span>
      ) : bod.admissible === null ? (
        <span className="text-[22px] font-medium">{t("noLimit")}</span>
      ) : (
        <Figure value={num(bod.admissible)} unit="mg/L" />
      ),
      sub: bod.baseViolates
        ? te(
            `results.violates.${bod.cause === "effluentDo" ? "effluentDo" : "background"}`,
          )
        : bod.binding
          ? t("limitedAt", { km: f("km", bod.binding.km) })
          : null,
    },
    {
      label: t("removalLabel"),
      value: bod.baseViolates ? (
        <span className={`text-[22px] font-medium ${NEGATIVE}`}>
          {t("none")}
        </span>
      ) : (
        <Figure value={num(removalPct, 2)} unit="%" />
      ),
      sub: bod.baseViolates
        ? t("noRemovalEnough")
        : within
          ? t("treatedWithin", { value: mgL(treated) })
          : t("treatedAbove", { value: mgL(treated) }),
    },
  ];
  const edge = [
    "",
    "border-l",
    "border-t lg:border-t-0 lg:border-l",
    "border-l border-t lg:border-t-0",
  ];

  return (
    <section
      className="bg-surface border-line-card rounded-lg border"
      aria-label={t("title")}
    >
      <div className="grid grid-cols-2 lg:grid-cols-4">
        {cells.map((c, i) => (
          <div
            key={c.label}
            className={`border-line-card min-w-0 px-4 py-3.5 sm:px-5 sm:py-4 ${edge[i]}`}
          >
            <p className="text-muted text-[13.5px]">{c.label}</p>
            <p
              className={`mt-1 leading-[1.1] font-medium ${c.lead ? "text-[30px] sm:text-4xl" : "text-[22px] sm:text-[26px]"}`}
            >
              {c.value}
            </p>
            {c.sub && (
              <p className="text-muted mt-1.5 text-[13px] leading-snug">
                {c.sub}
              </p>
            )}
          </div>
        ))}
      </div>
      <div className="border-line-card border-t px-4 pb-1 sm:px-5">
        <More label={t("rangeAndSources")}>
          <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
            {plume("do", summary.plume.do, band?.plumeKm.do)}
            {plume("bod", summary.plume.bod, band?.plumeKm.bod)}
            {plume(
              "coliforms",
              summary.plume.coliforms,
              band?.plumeKm.coliforms,
            )}
            <Detail
              label={te("results.minDo")}
              value={mgL(minDo.mgL)}
              lines={[
                t("minDoWhere", {
                  km: f("km", minDo.km),
                  id: minDo.reachId,
                }),
                range(band?.minDoMgL, mgL, t("noLimit")),
              ]}
            />
            {admissible(
              "bod",
              run.admissible.bod,
              band?.admissibleBodMgL,
              band?.requiredRemovalBodPct,
              mgL,
            )}
            {run.admissible.coliforms &&
              admissible(
                "coliforms",
                run.admissible.coliforms,
                band?.admissibleColiformsPer100mL,
                band?.requiredRemovalColiformsPct,
                per100,
              )}
          </dl>
          <p>{te("results.plumeHint")}</p>
          <p>
            {band
              ? t("bandNote", {
                  kd: kdBand,
                  n: nBand,
                  runs: band.runs,
                  source: coefficients.manningN.source,
                })
              : t("bandOff")}
          </p>
          <p>{t("sourceFlow")}</p>
          <p>
            {t("sourceKd", { source: coefficients.kdPerDay.source })}
            {summary.plume.coliforms &&
              ` · ${t("sourceColiformDecay", { source: coefficients.coliformDecayPerDay.source })}`}
          </p>
          {summary.entersLake && (
            <p>{te("entersLake", { lake: data.net.lake.name })}</p>
          )}
        </More>
      </div>
    </section>
  );
}

/** One detail inside the toggle: label, central value and optional range lines (null = skipped). */
function Detail({
  label,
  value,
  lines,
}: {
  label: string;
  value: ReactNode;
  lines: (string | null)[];
}) {
  return (
    <div className="min-w-0">
      <dt className="text-secondary">{label}</dt>
      <dd className="text-text font-mono tabular-nums">{value}</dd>
      {lines.map(
        (line, i) =>
          line && (
            <dd key={i} className="text-muted text-[13px] tabular-nums">
              {line}
            </dd>
          ),
      )}
    </div>
  );
}
