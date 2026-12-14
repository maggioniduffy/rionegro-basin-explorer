<!-- Phase file. Index and status: [PLAN.md](../PLAN.md). -->

# Phase E1 — Effluent impact explorer (`cba`)

Plan approved 2026-10-29 ([DECISSIONS.md](../DECISSIONS.md#phase-e1-effluent-impact-2026-10-29)). Branch
`phase-e1-effluents`. Built for the Hack to the Future hackathon (Córdoba Cluster, 12–13 Nov 2026, in person;
prior work allowed; registered teams get instructions on 2 Nov).

**Question it answers (user = the regulator, APRHI or a municipality):** for a discharge point and the river flow
now or in the coming days, how far downstream does the river exceed a threshold, what load is admissible at that
flow, and what removal is needed? Córdoba's permits are concentration-only (Decreto 847/16 bans dilution and sets no
load or receiving-water criterion); what a river can take depends on its flow.

It is a **screening model**, not a calibrated water-quality model, and the UI says so. Every coefficient is a
literature range with its citation; every assumption is listed in the panel.

## Open data checks (owner, need a browser, before E1.5 ships)

These two values are still unverified, so the config keeps them as null or labelled assumptions:

1. **Regulatory limits.** Read the thermotolerant/fecal coliform limit in Decreto 847/16 Annex I (Punto I, surface
   water) and the values for total P and ammonia N in Res. General APRHI 3/2025 (B.O. 22/04/2025). The official PDFs
   block scripted access (HTTP 403; annex tables are images), so this needs a browser. Where it lands:
   `regions/cba/effluent.config.json` → `outfalls[bajo-grande].effluent.coliformsPer100mL` (permit-limit scenario),
   plus a TP limit for the San Roque tributaries; then `pipeline/SOURCES.md` "Parameter references".
2. **Bajo Grande outfall location.** Find where EDAR Bajo Grande discharges into the Suquía (satellite imagery or an
   official source) and confirm it lies on reach 61477479. Today the model assumes the outfall is at that reach's
   upstream end, which is unverified. Where it lands: `outfalls[bajo-grande].reach` and `location` in the config;
   rerun `npm run pipeline:effluent-net -- --region cba` if the reach changes.

## Demo reaches (owner, 2026-10-29)

- **Suquía (river `primero`), Centro Cívico → Bajo Grande → downstream:** BOD + dissolved oxygen (Streeter‑Phelps)
  and fecal coliforms. Bajo Grande is probably on reach 61477479 (to confirm, owner check).
- **Cosquín / San Antonio → Embalse San Roque (`aprhi-emb-4`):** total phosphorus + OECD/Vollenweider (stretch).
  In-lake reaches 61476495 and 61476899 feed 61476496 (Primero source).

## Design

- **Flow at a reach and date** (gauges `san-roque-inflow` above the dam, `centro-civico` below): Q_reach(t) = `dischargeM3s` (HydroRIVERS, 1971–2000 natural mean) ×
  Q_glofas(t) / Q_glofas_clim. GloFAS v4 via the Open‑Meteo Flood API, at hand-checked cells; the climatology is
  GloFAS's own reanalysis mean at the same cell (non-null from 1997-01-01 to 2022-07-31). Scenarios: long-term mean, today, forecast day N
  (p25/median/p75).
- **River model** (`lib/effluent/`, pure TS, client-side): downstream walk on `nextDown` (edited links applied);
  complete mixing at the outfall; travel time L/v with v = a·Q^m; first-order decay (BOD, coliforms); Streeter‑Phelps
  DO deficit with ka by the Covar rule (O'Connor‑Dobbins / Churchill / Owens‑Gibbs); dilution at confluences.
  Outputs: concentration and exceedance per reach, plume length, minimum DO and where, admissible load (the response
  is linear in load), required removal %, low/central/high band.
- **Reservoir model** (stretch): San Roque as one completely mixed node, OECD P_lake = 1.55·[P_in/(1+√τ)]^0.82,
  OECD trophic classes; annual steady state, so annual-flow scenarios only.
- **Map:** overlay layer on the existing `rivers`/`reaches` tiles, colour by `match ["id"]` built at runtime
  (the `FlowController` pattern). No tile rebuild.
- **Map vs analysis page (owner, 2026-10-30).** The map keeps only what is spatial: the plume overlay, the outfall
  marker, the legend and a compact `EffluentPanel` (inputs plus plume length, minimum DO and admissible load).
  Charts go to a separate page, `/[region]/effluents` (next to `/[region]/attributions`): DO sag and coliform decay
  along the km downstream, mean / today / forecast side by side, historical runs (E1.H), "when to discharge"
  (admissible load per forecast day), San Roque (E1.6), and the full assumptions, periods and sources. Both views
  share state through the URL (`?ef=`, reach, scenario) with `regionPath`: "Full analysis →" opens the same
  scenario, and clicking a km on the profile goes back to the map at that reach. The chart code loads only on that
  page. The page 404s for a region without `effluent.config.json`.
- **Discharge simulator (owner, 2026-10-30): pick where, adjust the parameters.**
  - _Where:_ any reach of the effluent net (the 223-reach Suquía basin subgraph), by clicking it on the map
    ("Simulate a discharge here" in `ReachPanel`) or by picking a configured outfall (Bajo Grande). A reach outside
    the net gets no button; the panel says the simulator covers the Suquía basin only. The river model stops at San
    Roque (`entersLake`), so an outfall upstream of the lake says so instead of continuing downstream.
  - _Basic inputs, in the compact map panel:_ effluent flow, BOD₅, coliforms, effluent DO, removal % (a slider that
    scales the load), flow scenario (mean / today / forecast day N). Defaults come from the config (permit-limit
    scenario) and a "Reset" goes back to them.
  - _Advanced inputs, in a closed "Model settings" section of the analysis page:_ DO threshold and coliform threshold,
    water temperature, and each coefficient's level (kd, coliform decay, Manning n, width) as low / central / high
    within its sourced range, with its citation. No free numbers outside the sourced ranges, except the thresholds
    and the effluent values, which are assumptions and say so.
  - Every input lives in the URL state, so the map and the analysis page show the same run and a shared link
    reproduces it.
- **Data:** `pipeline:effluent-net` writes `regions/cba/effluent-net.json` (Suquía basin subgraph, gauge cells and
  their GloFAS climatology, lake node) from `regions/cba/effluent.config.json`.
- **Out of scope:** live gauge levels (Omixom has no public API; APRHI publishes station metadata only).

## Checklist

- [x] E1.0 Phase file, PLAN.md row, DECISSIONS.md entry, `pipeline/SOURCES.md` (Open‑Meteo/GloFAS; parameter references)
- [x] E1.1 `regions/cba/effluent.config.json` + `pipeline:effluent-net` → `regions/cba/effluent-net.json` + report.json
- [x] E1.2 `lib/effluent/` pure model + `tests/effluent-model.test.ts`
- [x] E1.3 `app/[region]/api/discharge/route.ts` (Open‑Meteo, validated, timeout, cached, 404 without config);
      `lib/effluent/{registry,glofas,forecast}.ts`, `scenarioFor` (day 0 = tomorrow, UTC; null on missing or misaligned dates)
- [x] E1.4 Effluent mode: store slice, `?ef=` URL param (all simulator inputs), overlay controller, legend, "Simulate a discharge here" in `ReachPanel` for any reach of the effluent net, configured outfall picker
- [x] E1.5 Compact `EffluentPanel` on the map: basic simulator inputs (flow, BOD₅, coliforms, DO, removal %, scenario, reset), plume length, minimum DO and where, admissible load, short caveat with periods, "Full analysis →" link, attribution (`lib/attributions.ts`), EN + ES
- [x] E1.7 Analysis page `/[region]/effluents` (layout guide: [e1/design/](e1/design/README.md)): DO and coliform profile along the km downstream, scenario comparison (mean / today / forecast), full assumptions, periods and sources, closed "Model settings" section (thresholds, temperature, coefficient levels), URL state shared with the map, EN + ES
- [x] E1.6 _(stretch)_ San Roque section on the analysis page: TP inflow, predicted TP range, trophic class
- [x] E1.H _(stretch)_ Historical runs over the GloFAS reanalysis on the analysis page: per month, % of days below the DO threshold and admissible-load percentiles
- [x] E1.W _(stretch)_ "When to discharge" on the analysis page: admissible load per forecast day (p25/median/p75), from the screening model, not ML
- [x] E1.R _(optional)_ Gauge level → flow through the colleague's H‑Q curves (needs their parameters and permission; the report authors join the team, 2026-10-30): a "Measured level" scenario in the panel, GloFAS vs gauge on the analysis page
- [x] E1.F _(final, spike first)_ Flow particles coloured by concentration, on a net derived from reach centrelines
- [x] E1.D Analysis page as a dashboard (owner 2026-12-07, mockup approved): one finding line under the title, inputs in one
      row, a results strip, the DO profile as the largest block beside the scenario table, then "When to discharge"
      (flow as a tab), dry-season risk by month, San Roque, and one-line assumption rows; every caption, source and
      method note behind a closed toggle. Branch `phase-e1g-dashboard`.
- [ ] Gate (orchestration.md §6) and PR

Order: E1.0 → E1.5 and E1.7 are the MVP (target 8 Nov), then E1.H / E1.W / E1.6 / E1.R, gate by 11 Nov. E1.F
only if time is left.

**Done when:** on `/cordoba`, clicking a reach on the Suquía and simulating a discharge colours the reaches
downstream; switching mean / today / forecast changes the plume length and admissible load; the panel shows
periods and attribution, and "Full analysis →" opens `/cordoba/effluents` with the same scenario, whose profile
and assumptions show in EN and ES; `?ef=` survives a reload on both pages; `/rionegro/effluents` is a 404 and
`/rionegro` is unchanged;
`pipeline:effluent-net` report ok; `npm run check` green.

## Roadmap after the hackathon (E2, not scheduled)

ML in the order it adds value: (1) GloFAS bias correction to local flow with the colleague's H‑Q curves and
APRHI/INA gaugings; (2) calibrate kd/ka/decay once water-quality monitoring data exist (INA‑CIRSA, CEQUIMAP);
(3) a discharge-scheduling policy (storage and release timing) optimised over historical and forecast runs. With a
screening model and no monitoring data, ML would only learn the model back.

## Owner checks

- [ ] Register for the hackathon by 31 Oct (https://forms.gle/JPukJPq7qyHWxhDs8); read the 2 Nov instructions.
- [ ] Regulatory limits in a browser (see "Open data checks" 1).
- [ ] Bajo Grande outfall location (see "Open data checks" 2).
- [x] Ask the colleague for permission and their posterior H‑Q curve parameters (unlocks E1.R). Permission granted (2026-12-05); parameters from the report.
- [x] Live check of E1.3 (2026-11-03): 2 gauges, 29 days, `/rionegro` 404. Needed `instrumentation.ts`: Node 24's
      250 ms happy-eyeballs attempt timeout is shorter than the ~350 ms connect to Open‑Meteo on the owner's network.
- [ ] Confirm Open‑Meteo's terms allow caching responses ~3 h (`pipeline/SOURCES.md`, "Not verified").
- [ ] Browser check E1.4 on `/cordoba`: `?ef=61477479` colours the reaches below Bajo Grande, shows the outfall
      marker and the legend block, survives a reload; "Simulate a discharge here" on a Suquía reach; in the mode a
      click on another net reach moves the plume; `_st` with the route down says "unavailable"; an outfall above San
      Roque shows the lake note; `/rionegro?ef=61477479` drops the param.
- [ ] Browser check E1.5 on `/cordoba` with tiles (checked locally 2026-11-05 without tiles: panel inputs and
      results, flow rounded to `q7.12` in `?ef=`, reload keeps it, "today" fetches `/api/discharge` once,
      `/rionegro?ef=` dropped): the plume in grey/red at 80 %, no tributary stubs (Icho Cruz, Primero at La Cañada /
      Saldán), the outfall halo, the hover card (and the tap card on a phone, where a tap on the plume must not move
      the outfall), "GloFAS forecast unavailable" + "Use the long-term mean" with the route down, slider drag speed
      (each change runs ~3–5 simulations).
- [ ] Browser check E1.7 with tiles (checked locally 2026-11-05: `/cordoba/effluents` opens on Bajo Grande and
      writes `?ef=`; profile, fact ranges, scenario table and flow chart render; kd High writes `lkh`; a profile reach
      opens `/cordoba/map?reach=…&ef=…` fitted at that reach; ES switch keeps `?ef=`; `/rionegro/effluents` 404; no
      page scroll at 375 px): the selected-reach highlight over the plume on the map, light theme, a screen reader
      on the profile's reach buttons, coliform chart once a coliform value is set.
- [ ] Browser check `/cordoba` on the phase preview; decide whether to ship to production before the event.
- [ ] Browser check the E1 extras on `/cordoba/effluents` (branch `phase-e1b-effluents`): "When to discharge" chart
      and table (exceeded days marked), San Roque section (TP 236–339 µg/L, hypereutrophic), "Measured level" in the
      map panel and the page (2.00 m ≈ 42 m³/s at Centro Cívico; out-of-range and no-flow warnings; disabled for an
      outfall above San Roque; `?ef=` with `sl` survives a reload), "Historical runs" chart and table; EN and ES;
      light theme; `/rionegro/effluents` 404.
- [ ] Browser check E1.F particles on `/cordoba?ef=61477479` (branch `phase-e1f-particles`): particles along the
      plume at close zoom (bends, tile seams), grey/red matching the plume, respawn after the 32 km gap below Bajo
      Grande, visible enough under the plume in light and dark themes, legend line only while particles show, reduced
      motion → static plume, fast input changes, a phone at ≥ 30 fps while panning; `/rionegro` flow mode unchanged.
- [ ] Browser check E1.D on `/cordoba/effluents?ef=61477479` (branch `phase-e1g-dashboard`): dark and light, EN and ES,
      1440 and 390 px; every toggle opens and closes from the keyboard; scenario switch (mean / today / forecast day /
      measured level) updates the strip, the table and the finding; "Model settings" opens; the map panel inputs behave
      as before (they now share `use-effluent-inputs.ts`). Checked headless 2026-12-09 (light, 1440 and a true 390 px
      viewport: no horizontal scroll, chart text at 11–12 px).

## Follow-ups

- Owner, 2026-12-14: the plume within the limits is green, not grey (bluish green, so it stays apart from the red
  for colour-blind readers). Mentions of grey above predate this.
- Effluent BOD/coliform values for Bajo Grande are not public: the panel defaults to the permit limit
  ("compliance scenario") and leaves them editable.
- No dissolved-oxygen objective in Córdoba's rules: 5 mg/L is an explicit, editable assumption.
- **E1.5 scope added (owner, 2026-11-04, after the E1.4 browser check; done 2026-11-05):**
  - _Run once:_ an `EffluentRunProvider` (React context) mounted once on the map page computes the run and fetches
    `/api/discharge` once; the plume layer, the panel and the hover card read it (today the controller and the panel
    each call `useEffluentRun`, so a non-mean scenario fetches twice). The analysis page reuses the provider.
  - _Inputs bounded and rounded:_ each field has min / max / step (e.g. flow 0.01–50 m³/s step 0.01, BOD 0–1000 mg/L
    step 1, coliforms 2 significant digits, removal 0–100 % step 1), rounded on commit so the store never holds a
    value `?ef=` cannot write (exponent-form numbers). The bounds are UI limits and the panel labels them as such.
  - _Two failure messages:_ the run carries a reason. Forecast failure → "GloFAS forecast unavailable" with a
    "Use the long-term mean" button (the user picks it; no silent fallback). Inputs the model rejects → "These inputs
    can't be simulated", naming the field.
  - _Tributary stubs (owner: fix):_ the plume paints the lower pieces of tributaries that `pipeline:lines` matched to
    the main reach (250 m buffer), so red/grey branches stick out of the river. Verify first; likely fix: add each net
    reach's river/stream to `effluent-net.json` and paint only pieces whose river/stream matches it (no tile rebuild).
  - _Look (owner):_ "within" plume in grey, "exceeds" in red at 80 % opacity (today too faint); a larger outfall marker
    with a light border and halo.
  - _Hover / tap card (owner: yes):_ on a plume reach, DO, BOD and coliforms there and the km from the outfall.
  - _Coverage note:_ the panel says the map paints the plume only where drawn lines match model reaches (138 of 223
    net reaches; DECISSIONS 2026-11-04); the full profile is on the analysis page.
  - _Entry with nothing selected (owner, 2026-11-04):_ a "Discharge simulation" section in the left panel's Map tab
    (cba only), under "View", with "Simulate at EDAR Bajo Grande"
