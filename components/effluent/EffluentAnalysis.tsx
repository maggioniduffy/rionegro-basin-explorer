"use client";

import { useTranslations } from "next-intl";
import { Controls } from "@/components/effluent/analysis/Controls";
import { Finding, Header } from "@/components/effluent/analysis/Header";
import { HistoryProvider } from "@/components/effluent/analysis/use-history";
import { CARD_CLASS } from "@/components/effluent/analysis/ui";
import { EffluentAssumptions } from "@/components/effluent/EffluentAssumptions";
import { EffluentFacts } from "@/components/effluent/EffluentFacts";
import { EffluentFailure } from "@/components/effluent/EffluentFailure";
import { EffluentHistory } from "@/components/effluent/EffluentHistory";
import { EffluentProfiles } from "@/components/effluent/EffluentProfiles";
import { EffluentRunProvider } from "@/components/effluent/EffluentRunProvider";
import { EffluentSanRoque } from "@/components/effluent/EffluentSanRoque";
import { EffluentScenarios } from "@/components/effluent/EffluentScenarios";
import { EffluentUrlSync } from "@/components/effluent/EffluentUrlSync";
import { EffluentWhenToDischarge } from "@/components/effluent/EffluentWhenToDischarge";
import { useEffluentRun } from "@/lib/effluent/use-run";
import { useMapStore } from "@/lib/store";

/** The analysis page's body: one run shared by the inputs and the results, ?ef= kept in the URL. */
export function EffluentAnalysis() {
  return (
    <EffluentRunProvider alwaysFetchForecast>
      <EffluentUrlSync />
      <HistoryProvider>
        <Body />
      </HistoryProvider>
    </EffluentRunProvider>
  );
}

/**
 * A dashboard: the finding, the inputs, the key results, then the profile with the scenarios,
 * the discharge timing with the dry-season risk, and the reservoir with the assumptions. The
 * negative colour is defined here (dark and light) and only ever marks a breach.
 */
function Body() {
  const t = useTranslations("effluents");
  const run = useEffluentRun();
  const effluent = useMapStore((s) => s.effluent);

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-4 px-4 pt-6 pb-10 [--negative:#ff8a7a] sm:pt-7 sm:pb-12 [[data-theme=light]_&]:[--negative:#b42318]">
      <Header />
      {effluent && (
        <>
          <Finding />
          <Controls />
          {run.status !== "off" &&
            !(run.status === "unavailable" && run.reason === "level") &&
            (run.status === "ok" ? (
              <EffluentFacts />
            ) : (
              <section
                className={CARD_CLASS}
                aria-busy={run.status === "loading"}
              >
                {run.status === "loading" && (
                  <p className="text-muted">{t("loading")}</p>
                )}
                {run.status === "unavailable" && <EffluentFailure />}
              </section>
            ))}
          <div className="grid grid-cols-[minmax(0,1fr)] items-stretch gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <EffluentProfiles />
            <EffluentScenarios />
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-2">
            <EffluentWhenToDischarge />
            <EffluentHistory />
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-2">
            <EffluentSanRoque />
            <EffluentAssumptions />
          </div>
        </>
      )}
    </main>
  );
}
