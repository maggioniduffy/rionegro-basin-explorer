"use client";

import { useLocale, useTranslations } from "next-intl";
import { More } from "@/components/effluent/analysis/ui";
import { useRegion } from "@/components/RegionProvider";
import { useFormat } from "@/components/panel/parts";
import { stageToDischarge } from "@/lib/effluent/rating";
import { getEffluentRegion, ratingAtReach } from "@/lib/effluent/registry";
import { useForecast, useForecastStatus } from "@/lib/effluent/use-run";
import { useMapStore } from "@/lib/store";

/** Compare the flows at the gauge before either is scaled to the outfall reach. */
export function EffluentLevelCompare() {
  const t = useTranslations("effluent.level");
  const locale = useLocale();
  const f = useFormat();
  const region = useRegion();
  const forecast = useForecast();
  const forecastStatus = useForecastStatus();
  const effluent = useMapStore((s) => s.effluent);
  const data = getEffluentRegion(region);
  const rating = data && effluent ? ratingAtReach(data, effluent.reach) : null;
  if (!rating) return null;

  const { curve, gauge } = rating;
  const today = forecast?.gauges.find((g) => g.id === gauge.id)?.today?.m3s;
  const scenario = effluent?.overrides.scenario;
  const stage =
    typeof scenario === "object" && "level" in scenario ? scenario.level : null;
  const flow = stage === null ? null : stageToDischarge(curve, stage);
  const measured = flow && Number.isFinite(flow.highM3s) ? flow : null;
  const n = new Intl.NumberFormat(locale);
  return (
    <section aria-label={t("compare", { gauge: gauge.name })}>
      <h3 className="text-[13.5px] font-medium">
        {t("compare", { gauge: gauge.name })}
      </h3>
      <dl className="mt-2 grid grid-cols-2 gap-3 text-[13.5px]">
        <div>
          <dt className="text-secondary">{t("glofasToday")}</dt>
          <dd className="mt-1 font-mono tabular-nums">
            {today != null
              ? f("m3s", today)
              : forecastStatus === "loading"
                ? "…"
                : t("forecastUnavailable")}
          </dd>
        </div>
        <div>
          <dt className="text-secondary">{t("label")}</dt>
          {stage !== null && measured ? (
            <>
              <dd className="mt-1 font-mono tabular-nums">
                {measured.centralM3s > 0 ? f("m3s", measured.centralM3s) : "—"}
              </dd>
              <dd className="text-muted mt-1 text-xs">
                {t("estimate", {
                  stage: n.format(stage),
                  kind: t(curve.kind === "posterior" ? "posterior" : "prior"),
                })}
              </dd>
              {measured.centralM3s > 0 && (
                <dd className="text-muted mt-1 text-xs">
                  {t("band", {
                    low: f("m3s", measured.lowM3s),
                    high: f("m3s", measured.highM3s),
                  })}
                </dd>
              )}
              {measured.outOfRange && (
                <dd className="text-warning mt-1 text-xs" role="status">
                  {t(measured.outOfRange)}
                </dd>
              )}
              {measured.centralM3s === 0 && (
                <dd className="text-warning mt-1 text-xs" role="status">
                  {t("noFlow")}
                </dd>
              )}
            </>
          ) : (
            <dd className="text-muted mt-1">
              {t(stage === null ? "prompt" : "unavailable")}
            </dd>
          )}
        </div>
      </dl>
      <More label={t("more")} className="mt-1">
        <p>{t("lowFlow")}</p>
      </More>
    </section>
  );
}
