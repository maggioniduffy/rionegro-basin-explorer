# DECISSIONS.md — Río Negro Basin Explorer

Dated decisions made while working through [PLAN.md](PLAN.md), with the figures and the reasons
behind them. When a choice revises an earlier one, the entry that changes it says so.
The standing architecture decisions stay in PLAN.md; data licenses are in `pipeline/SOURCES.md`.

## I1.T narrow side arms (2026-12-14)

WP-T4e (`f3.6.0`) keeps a narrow branch when it and the shortest alternate route enclose dry
land at least `minBranchWidthM` wide. The width is the diameter at the widest dry point, measured
on the existing water mask. At 10 m resolution the current 30 m cutoff rejects single-pixel
separations. The four recovered arms enclose dry land 46.6–295.3 m wide and survive at
20, 30, and 40 m. At 50 m the Limay 076 arm is lost, and at 55 m the older Limay 068 arm is lost too.
The synthetic loop around a 10 m strip survives at 10 m and is dropped from 20 m up.

The paired replays recovered 1.128 km in Limay 003, 0.450 km in the older Limay 068,
0.146 km in the older Limay 076, and 1.066 km in the WP-T4b Limay 102. All 51 paired publish
verdicts agree and all networks have zero cycles. The small Limay 003 arc has a free skeleton
tip around 67 m from the nearest distinct skeleton segment, with dry pixels between them.
It remains disconnected.

## I1.6 published tiles and flow in the build (2026-12-14)

PR #12 introduced versioned R2 rewrites. PR #13 disabled Vercel CDN caching for
them after a cached first PMTiles `206` was returned for every range. Vercel
does not document serving byte ranges from a cached external rewrite. I1.6
packages the current, hash-verified tile and flow files as static assets before
`next build` and reuses them from `.next/cache` on subsequent builds.

Existing and older URLs still reach the origin when there is no matching static
file. The same header rule matches both paths, so it keeps the one-year immutable
browser policy and `Vercel-CDN-Cache-Control: no-store`. The Preview gate checks
whether Vercel serves the packaged static ranges from the CDN under that rule.
It does: the owner confirmed correct ranges and `HIT` on repeats (2026-12-14).

## I1.T course tails and reservoir crossings (2026-12-14)

WP-T4d (`f3.5.0`) moves dangling channel tips onto the closest point to a course end within the
existing terminal tolerance. It preserves the branch between the course ends. The publish gate
credits the union of crossed reservoir ranges towards its path-length minimum, with river and
reservoir metres reported separately. Main-arm selection, connector share and tolerances are unchanged.

| Run 49348185761 net | Publish before → after | River m after | Reservoir m credited |
| ------------------- | ---------------------- | ------------: | -------------------: |
| limay-000           | reject → reject        |             — |                    — |
| limay-003           | reject → endsLinked    |       4,317.9 |                    0 |
| limay-007           | reject → endsLinked    |       4,098.3 |                    0 |
| limay-009           | reject → endsLinked    |       4,104.4 |                    0 |
| lake-10571          | reject → endsLinked    |       5,080.1 |             19,015.1 |
| lake-10580          | reject → endsLinked    |       9,869.6 |             15,468.5 |
| lake-10590          | reject → endsLinked    |       6,867.2 |             33,501.1 |

All 14 previously published older nets and all nine WP-T4b candidates still pass, with no net
changes from tail trimming on those passes. The older saved limay-055 rejects while both matched
raster replays pass, so the paired replay shows no verdict change from the trim.

## Self-hosted application fonts (2026-12-14)

WP-FONTS serves Instrument Sans, JetBrains Mono and Instrument Serif from
checked-in WOFF2 files so builds work independently of the Google Fonts API.
The root layout retains the existing font variables and swaps in preloaded
Latin faces for the same weights. JetBrains Mono's Greek subset loads on
demand and covers θ in the effluent model assumptions. The fallback faces
retain the system fonts and metric overrides previously emitted by Next.
See [Application fonts](../pipeline/SOURCES.md#application-fonts-2026-12-14)
for the exact files and licences.

## I1.T geometric course ends (2026-12-14)

WP-T4c lets the publish gate enter or leave a directed branch at its closest point to a course
end station within the existing 150 m tolerance. The walk counts only the branch span it
traverses. A lake group uses the first member's start and the last member's end station. Valid
node- and reservoir-based paths still qualify under the existing checks.

Limay 005's source projects to chainage 616.1 m even though the same branch passes about 17 m
from the start station. The geometric walk links its ends over 5,783.6 m with zero connectors.
The nine WP-T4b nets now all publish locally. Of the 35 older nets, the same 14 pass and the
same 21 fail. Older Limay 068 now clears the endpoint check and still fails for its directed cycle.

## I1 temporary flow-view pause (2026-12-14)

The owner paused the Río Neuquén and Río Negro flow views until the Limay
flow is settled. The app omits these two river slugs from the `nqn` flow
index. Remove `neuquen` and `negro` from `PAUSED_FLOW_RIVERS` at the end of
the phase to restore their flow views.

## I1.T dark water and network continuity (2026-12-14)

WP-T4a (`3bbd5cc`) protects free ends at a grid border or near a course end. It extends the
course chainage past both ends and reverses the least reliable edge when directed branches still
form a cycle. Limay 056 and 068 passed the publish gate after the network fix.

WP-T4b (`f3.4.0`) adds a dark-water branch to the existing MNDWI and NDVI rule. A valid look
counts as wet when both NIR reflectance is below 0.04 and SWIR16 reflectance is below 0.06.
Across the nine cached sections, section medians for existing water were 0.0069–0.0144 (NIR)
and 0.0128–0.0201 (SWIR16), versus 0.1848–0.2640 and 0.1838–0.2403 for outside-corridor
non-water. Those are mask-based samples. The selected pair was the lowest-area tested pair
that recovered 006 and kept all seven existing publish passes. An NDVI limit or excluding
SCL class 2 from the dark branch lost the 006 pass in the sweep.

Of the 1.904 km² added to the final mask, 0.627 km² lies within the 150 m course corridor
and 1.276 km² outside. Before closing and component filtering, 0.618 km² of new pixels
lay inside the corridor, 1.196 km² outside touched a component containing prior water or
the corridor, and 0.066 km² was isolated from both. Measuring a false-positive rate would
require labeled shadow and dark land.

Comparison against `3bbd5cc`. The two added-area figures are inside and outside the course
corridor. Publish verdicts come from the unchanged local gate.

| Limay     | Water km²     | Added km² in/out | Branches | Sources/sinks | Cycles | Wet-course coverage | Gate                    |
| --------- | ------------- | ---------------- | -------- | ------------- | ------ | ------------------- | ----------------------- |
| limay-005 | 0.038 → 0.380 | 0.1446/0.1973    | 0 → 1    | 0/0 → 1/1     | 0 → 0  | 0.0000 → 1.0000     | reject → reject         |
| limay-006 | 0.078 → 0.419 | 0.1212/0.2199    | 0 → 3    | 0/0 → 1/1     | 0 → 0  | 0.0000 → 1.0000     | reject → endsLinked     |
| limay-056 | 1.168 → 1.472 | 0.1130/0.1908    | 10 → 9   | 2/2 → 1/2     | 0 → 0  | 0.8156 → 0.8571     | endsLinked → endsLinked |
| limay-068 | 1.683 → 1.988 | 0.0692/0.2360    | 26 → 37  | 2/4 → 2/5     | 0 → 0  | 0.9618 → 0.8988     | endsLinked → endsLinked |
| limay-102 | 1.419 → 1.551 | 0.0455/0.0862    | 15 → 15  | 2/1 → 2/1     | 0 → 0  | 0.4369 → 0.3488     | endsLinked → endsLinked |
| limay-107 | 1.225 → 1.348 | 0.0332/0.0900    | 13 → 15  | 1/1 → 2/1     | 0 → 0  | 0.9785 → 0.9479     | endsLinked → endsLinked |
| limay-109 | 1.336 → 1.437 | 0.0280/0.0736    | 14 → 16  | 2/3 → 3/3     | 0 → 0  | 0.8028 → 0.7600     | endsLinked → endsLinked |
| limay-110 | 1.329 → 1.477 | 0.0392/0.1084    | 18 → 18  | 1/2 → 1/2     | 0 → 0  | 1.0000 → 1.0000     | endsLinked → endsLinked |
| limay-111 | 1.356 → 1.463 | 0.0334/0.0740    | 18 → 18  | 2/1 → 2/1     | 0 → 0  | 0.9516 → 0.9521     | endsLinked → endsLinked |

Limay 005 now has one branch but its source is at chainage 616.1 m, beyond the 150 m
publish start tolerance. The gate reports “no start within the course start tolerance”.
Higher dark-water thresholds in the sweep produced the same source location. Limay 006
now links its ends with a 2.5% connector share. Limay 068 retains an end-to-end path with
zero connectors and a 25 m minimum half-width, compared with 23.3 m before. Its wet-course
coverage falls from 0.9618 to 0.8988 as the mask expands.

## I1.7 whole reservoirs (2026-12-09)

The owner confirmed these Limay groups (HydroLAKES ID and section range): Alicurá 10590,
`limay-014..limay-023`; Piedra del Águila 986, `limay-024..limay-047`; Pichi Picún Leufú 10580,
`limay-048..limay-054`; El Chocón 981, `limay-076..limay-094`; and Arroyito 10571,
`limay-095..limay-100`. Use 20 m cells for Piedra del Águila and El Chocón and the default 10 m
for the other three. Use a 500 m buffer around each HydroLAKES polygon in addition to the course buffer.

## Phase E1: effluent impact (2026-10-29)

Plan approved by the owner on 2026-10-29 ([e1-effluents.md](phases/e1-effluents.md)), for the Hack to the Future
hackathon (12–13 Nov 2026).

- **User = the regulator; two demo reaches** (owner): Suquía through Bajo Grande (BOD/DO, coliforms) and the
  Cosquín/San Antonio into San Roque (TP, OECD model). Region `cba` only; nothing changes in `nqn`.
- **Forecast = GloFAS via the Open‑Meteo Flood API** (owner), scaled to each reach by the ratio to GloFAS's own
  1997–2022 reanalysis mean at the gauge cell (the API documents 1984, but these cells are null before 1997), so HydroRIVERS and GloFAS means are never mixed. Cells are hand-checked: the API
  picks "the largest river in 5 km" (a test point at -31.383, -64.12 returned 0.06 m³/s, a tributary; Centro Cívico
  snapped to -31.425, -64.175 and returned 4.5–7 m³/s, 2026-10-29). **Two gauges** (2026-10-29 probes, 2015–2020
  means): `centro-civico` cell -31.425, -64.175 (13.75 m³/s 1997–2022; HydroRIVERS 10.97) for the Suquía below the
  dam, and `san-roque-inflow` cell -31.375, -64.475 (5.01 m³/s 2015–2020, 6.40 m³/s 1997–2022; ILEC total inflow 5.25) for everything upstream of
  the dam. Per-tributary cells were rejected: GloFAS's San Antonio cells give 0.03–0.56 m³/s against 1.63 m³/s
  (ILEC), and the Cosquín cell -31.325, -64.475 gives 2.28 m³/s against 2.87.
- **No live gauge levels:** Omixom offers no public API and APRHI's portal publishes station metadata only
  (`Punto_de_medición_de_niveles` feature service). The colleague's H‑Q curves (UNC report, Aug 2026) enter as an
  optional manual "gauge level" input once they share parameters and permission.
- **Screening model, literature coefficients as ranges** (Chapra 1997; Bowie et al. 1985): kd 0.05–0.5 /d,
  coliform decay 0.5–2 /d, ka by the Covar rule, v = a·Q^m. Bajo Grande's effluent concentrations are not public, so
  the default is the permit limit (DBO₅ 40 mg/L, Decreto 847/16 + Res. APRHI 31/2022); its flow default is the
  ~2.8 m³/s design capacity (press, 2022). The DO threshold (5 mg/L) is an assumption: Córdoba sets no DO objective.
- **ML is post-hackathon (E2)**: without monitoring data it would only learn the screening model back. "When to
  discharge" is answered first by historical runs (E1.H): the response is linear in load.
- **Charts on a separate page, not on the map (owner, 2026-10-30).** The map already has floating panels on both
  sides, and time series and percentiles are not spatial. The map keeps the plume, the outfall, the legend and a
  compact panel with three numbers; `/[region]/effluents` holds the downstream profile, scenario comparison,
  historical runs, "when to discharge", San Roque and the full assumptions. URL state (`?ef=`, reach, scenario) is
  shared between the two, and the chart code is not loaded on the map. "When to discharge" (E1.W) is computed from
  the screening model over the forecast, not ML.
- **Discharge simulator: basic inputs on the map, model settings on the analysis page (owner, 2026-10-30).** Any
  reach of the effluent net can be the outfall. The compact panel takes flow, BOD₅, coliforms, effluent DO, removal %
  and scenario; thresholds, temperature and coefficient levels go in a closed "Model settings" section of the
  analysis page, so the map panel stays small. Coefficients move only between their sourced low / central / high
  levels (Rule 2); thresholds and effluent values are labelled assumptions. All inputs are URL state.

- **Effluent mode on the map (E1.4, owner, 2026-11-04).** In the mode a click on a reach of the effluent net moves
  the outfall there and keeps the inputs; a click outside the net does nothing. The plume has two classes: "exceeds"
  (DO below its threshold, or coliforms/BOD above a threshold that has a value) and "within". `?ef=` holds the reach
  and only the overrides (`<reach>_q…_b…_c…_o…_x…_s…_td…_tc…_w…_lk/ln/lw…`; `sd<N><l|m|h>`, N = 1 is tomorrow), so
  defaults always come from the config. A reach without a configured outfall takes the first outfall's permit-limit
  values (`defaultsFrom: "permitLimitAssumption"`, to label in E1.5). A forecast scenario that can't be built is
  "unavailable", never the mean.

- **Plume drawn only where tile lines carry the reach id (owner, 2026-11-04).** In cba's `reaches` tiles 85 of the
  223 effluent-net reaches (581 of 1284 km) have no piece with their id: `pipeline:lines` matches APRHI/IGN parts to
  the nearest reach within 250/1000 m, and 75 of the 85 have no drawn line within 1 km (below Córdoba the HydroRIVERS
  path runs 3–5 km off the mapped Suquía channel). Tagging pieces with a `netReach` attribute would not help, so the
  map paints the 138 covered reaches and the panel says so; the analysis page carries the full downstream profile.
  Rejected: drawing HydroRIVERS lines (off the channel on the plains) and painting along the course by chainage
  (a spike, after the MVP if needed).

- **Map panel run (E1.5, 2026-11-05).** One `EffluentRunProvider` per page computes the run and fetches
  `/api/discharge` once. An unavailable run names its reason (`forecast`, `inputs` with the field, `outsideNet`,
  `config`); a forecast failure offers "Use the long-term mean" and never switches by itself. The admissible load is
  computed on the untreated effluent (before the removal %), so "required removal" is against the raw values; the
  admissible concentration doesn't depend on the effluent's own concentration (linear response). Basic inputs have
  UI limits (`lib/effluent/inputs.ts`: flow 0.01–50 m³/s, BOD₅ 0–1000 mg/L, coliforms 0–1e9 /100 mL at 2 significant
  digits, DO 0–15 mg/L, removal 0–100 %), rounded on commit so `?ef=` can always write them; the panel labels them as
  UI limits, not physical or regulatory ones. Copernicus notice year = the forecast's year.

- **Plume pieces by name and line (owner, 2026-11-05).** Filtering the plume by `river`/`stream` drops nothing:
  `pipeline:lines` matches by distance and `export` copies the reach's river/stream onto each piece, so a tributary's
  lower piece carries the main stem's identity. `pipeline:effluent-net` now writes the kept tile `piece` ids per net
  reach: a piece named as a different watercourse than its reach is dropped; on a reach with no river or stream, a
  piece is dropped when most of its line lies on one other net reach; unnamed pieces stay. Names compare without
  case, accents or one leading "Río"/"Arroyo" ("Río Saldán" = "Arroyo Saldán"; an interpretation, to revisit if a
  case shows up). cba: 445 pieces, 343 kept (101 dropped by name, 1 by line); the 138 drawn reaches keep at least one
  piece each. `effluent-net.json` must be regenerated after `pipeline:lines`, `river-lines` or `export` reruns.

- **Analysis page (E1.7, 2026-11-05).** `/[region]/effluents` 404s without an effluent config. Charts are hand-written
  SVG (no chart dependency, nothing loaded on the map). The page has its own `?ef=`-only sync (`EffluentUrlSync`,
  active only on that path) because `UrlSync` also writes the map's selection and flow params; its language links keep
  the query (`keepSearch`). It always fetches the forecast once (`alwaysFetchForecast`) for the scenario table and
  flow chart; the run still uses the mean when the scenario is the mean. Ranges on the page are the 3×3 kd × Manning n
  grid (`paramsWithLevels`, shared by the profile band and the fact cards). A profile reach opens the map with
  `?reach=` + `?ef=`; in effluent mode the map now fits to a selected reach (`EffluentFit`). The page's model text
  follows the code (`hydraulics.ts`), not the phase file's shorthand.
- **When to discharge (E1.W, 2026-12-05).** Admissible BOD₅/coliform concentration per forecast day at p25 / median
  / p75 flow (90 memoised runs, ~76 ms), compared with the treated effluent (after removal %). Same run and
  `scenarioFor` as the scenario table; no extra fetch.
- **San Roque section (E1.6, 2026-12-05).** Annual inflow = the `san-roque-inflow` gauge's stored GloFAS v4 mean
  (1997-01-01–2022-07-31): 6.40 m³/s, 22 % above ILEC's 5.25 m³/s and below the 8.93 m³/s sum of HydroRIVERS
  in-reaches. With ILEC's 190 t/yr TP, OECD gives 236–339 µg/L over the 0.1–1.1 yr residence range, hypereutrophic at
  both ends. Annual steady state: the section ignores the scenario selector and says so; no effluent TP input (no
  sourced value).
- **Measured level from the UNC H‑Q curve (E1.R, 2026-12-05).** Authors' permission granted (owner). Suquía at
  Centro Cívico only: posterior curve of the report's optimal Configuration 2 (final equation after Ilustración 61,
  matrix from Ilustración 59; priors Tabla 3), controls 1 → 2 → 2+3, Q = Σ a·(h−b)^c, cease-to-flow at −0.027 m,
  gauged range to ≈3.83 m (read from a figure). Band = Manning-roughness sensitivity (n/(n±Δn) on each term), not
  the posterior uncertainty, and labelled so. Q_reach scaled like GloFAS (`dischargeM3s` × Q_gauge / Q_clim); no
  river flow at the stage → unavailable run, the reviewed solver is unchanged. All 137 Centro Cívico-scaled starts
  stay on that gauge downstream. Reviewer: approve with fixes, applied. Follow-up: `lib/url-state.ts` imports the cba
  config for the stage bounds (works because only cba has an effluent config; make it region-driven if a second
  region gets a curve). Cosquín (Tablas 4–5, config 2) and San Antonio (Tablas 6–8, config 1) not yet in the app.
- **Historical runs (E1.H, 2026-12-05).** `pipeline:effluent-history` fetches the GloFAS v4 daily reanalysis per
  gauge (Open‑Meteo, 1997-01-01–2022-07-31, 9,343 days, no nulls; one gauge at a time with the shared retry helper
  `pipeline/lib/open-meteo-flood.ts`) and publishes per-month p5…p95 flow quantiles (3 decimals) in
  `regions/cba/effluent-history.json` (6.4 KB); its mean matches the stored climatology within 0.01 %. "Share of
  days" = share of the 19 quantile flows where the run fails, so the driest/wettest ~2.5 % of days are not sampled
  (stated in the caption). The section ignores the scenario selector and the measured level. Bajo Grande at the
  default inputs: DO below 5 mg/L on ~79 % of August days, ~74 % in June and July. Follow-up: the step accepts only
  `cba` in code (`z.literal("cba")`); make it config-driven if another region gets an effluent net.
- **Plume particle tracks (E1.F, F.1, 2026-12-05).** Spike verdict: go-reduced pilot (reuse the `nqn` WebGL particle
  renderer on centrelines, colour from the effluent run). `pipeline:effluent-tracks` orients the kept display pieces
  of `data/work/cba/tiles/reaches.geojson` (13 Oct geometry, copied from the main checkout; no pipeline rerun) along
  named courses or exact endpoint chains, fractions by HydroRIVERS linear referencing, Douglas–Peucker 5 m, 5
  decimals → `public/effluent/cba/tracks.json` (237 KB minified, 62 KB gzip, committed, not in
  `content/versions.json`). 138 reaches, 336 runs, 99.1 % agree with HydroRIVERS direction, 7 ambiguous parts
  dropped. Owner: the 2 kept pieces missing from that geometry (`aprhi:2398:0#0` reach 61473035, `aprhi:958:0#0`
  reach 61476495) become gaps. Bajo Grande run: 11 reaches drawn, a 5-reach gap of 31.8 of 143.4 model km where
  particles respawn. Follow-up: after a `lines`/`export` rerun, loosen the step's fixed Bajo Grande gap check and the
  2-id allow-list.
- **Plume particles on the map (E1.F, F.2–F.3, 2026-12-05).** The `nqn` particle layer gained a caller palette and a
  centreline-track mode (`lib/flow/tracks.ts`: downstream-ordered reaches, successor handoff carrying the leftover
  time, seeded length-weighted respawn upstream at gaps, per-sample trail colour); with no options `nqn` takes the
  old path unchanged (reviewed). In cba effluent mode 500 particles run under the plume, coloured by the plume's own
  within/exceeds classes (`reachStatus`), at the run's `velocityMs` × 600 (display factor, stated in the legend only
  while particles are drawn). Reaches without tracks or with non-positive speed are gaps. Static plume alone with
  reduced motion (no paused layer: effluent mode has no play control), no WebGL2, a failed tracks fetch or no tracked
  reach. Follow-ups: "cba" is hard-coded in `EffluentController`/the particles gate (move to the effluent config if a
  second region gets a net); particle visibility under the 80 % plume to judge in a browser; flow mode and effluent
  mode both mount on the map, but flow content exists only for `nqn`.

- **Analysis page as a dashboard (owner, 2026-12-07/09, E1.D)**: results first (finding line, 4-figure strip, DO profile as the
  largest block), inputs in one row, every caption and source behind a closed toggle. The panel and the page share the
  input logic in `components/effluent/use-effluent-inputs.ts`; history runs are computed once (HistoryProvider). Charts
  draw at their measured CSS width (`charts/use-width.ts`) so text stays 11–12 px on phones. `--negative` for breaches is
  defined on the page (not in `globals.css`). Local `next dev` (Turbopack) fails on next/font here; `next dev --webpack` works.

## Map UI compact (2026-10-24, branch `map-ui-compact`)

- **Flow controls live in the flow panel on desktop (owner).** The 480 px floating bar ran under both side panels
  between 768 and 1280 px. On desktop the icon row (play/pause, speed, upstream/downstream, legend) sits under the
  section header and the panel's X exits flow mode; on phones it stays a floating icon bar at the top that
  collapses to a pill. The long section notes fold into a closed "Section notes" disclosure; values, the
  discharge source/period and the caveats stay visible (Rule 4).
- **One left panel with Map / Display tabs (owner).** "Visualización" leaves the right column and becomes a tab of
  the map controls panel, mirroring the phone sheet; the right column holds only the info panel, full height
  between `--panel-top` and `--panel-bottom`. `optionsOpen` left the store.
- **One map toolbar (owner).** Zoom, snapshot and, from 640 px up, sources, theme and language share one card at
  the top right; the header keeps only the wordmark and search (phones keep the header menu).
- **Delegation (owner).** `context/orchestration.md` overrides global "inline by default" orchestrator rules:
  scouts read, builders write every code change, Opus plans, reviews and commits (CLAUDE.md rule 10).

## Phase I1 (2026-10-19)

- **I1 and B1 merged (owner).** B1 closes with B1.1–B1.3 and the untrack done. Its leftovers move into I1: the
  Vercel CDN cache (B1.5 → I1.6) and whole reservoirs (B1.4 → I1.7). Both old phase files are replaced by
  [`i1-imagery-water.md`](phases/i1-imagery-water.md); their history stays in git and in "Phase B1" below.
- **Water probe before tuning.** Refining the detector in hard places (braided reaches, reservoirs) needs to see
  each stage on a small box in seconds, so a `flow-water probe` (I1.P) comes first. It reuses the pipeline's
  acquisition and per-look indices, so pipeline output stays byte-identical (no `FLOWWATER_VERSION` bump).
- **Tuning method: measured human-in-the-loop calibration**, not reinforcement learning. 2–3 owner cases with
  truth polygons; the probe's `--search` ranks config variants by IoU / FP / FN / missed branches; no change is
  kept that lowers IoU on another case; cases stay as regression checks.
- **Search runs in the probe, not in a model.** Codex-backed agents (pipeline-runner, data-inspector) run probes
  and return metric tables; Opus reads tables and picks the next hypothesis; the owner looks at the images.
- **Publish gate accepts a net whose main arm links the section's ends (owner, 2026-10-23).** Owner: "when the
  detected net links the section's ends along the main arm, accept it even if the IGN course leaves the water."
  `flow-net-publish` still checks wet/reservoir coverage first; if that fails, `endsLinked` (`pipeline/lib/net-gate.ts`)
  passes a net with a directed source-to-sink path within 150 m of both course ends, widest bottleneck, connector
  share <= 0.1, length >= 0.5 of the course and `insideWater` >= 0.95 (provisional; 150 m = 2 x `cover_tol_m`).
  Superseded by the 2026-10-24 entry below (the satellite image rules the flow view; no longer an exception
  tried after wet coverage). Evidence, limay-102: probe `wetCourseCoverage` 0.4369, `courseInWater` 0.5099; the IGN course runs on the cut-off
  northern arm while the net follows the main arm. The gate reads the published net only: no Python change, no
  `FLOWWATER_VERSION` bump, nets that pass today keep their bytes.
- **For the flow view the satellite image rules, not IGN (owner, 2026-10-24).** Owner: "for the flow the satellite
  image is rule, not IGN". Names, lines and sections still follow IGN; only what the particles follow is decided
  by the water seen in the imagery. Supersedes the WP-T1 "exception" wording. Owner answers: gate = "Ends linked
  first" (IGN wet coverage is reported per section, never required); a section without an accepted net = "IGN
  track, labelled" (the app says it is a stopgap: `flow.channel.singleTrack`). `flow-net-publish` now passes a net
  when `endsLinked` holds (reservoirs are crossed inlet to outlet at zero length) or when the reservoirs' `sRange`
  share of the course reaches `minReservoirCoverage` (0.9; renamed from `minWetCourseCoverage`); `coverageBy` is
  `endsLinked` | `reservoirs`. Cases limay-107, 109 and 111 registered (owner captures 2026-10-24: the IGN track
  ignores the main arm and crosses land).
  Local publish over 15 nets: 14 pass (limay-076 by `endsLinked`, path 2178 m of a 1998 m minimum; 077-083 and
  096 by reservoirs; 102, 107, 109, 110, 111 by `endsLinked`). **neuquen-139 is dropped** (owner, 2026-10-24:
  "Drop it for now"): its water ends in a reservoir (sRange 2168-3627 m) about 390 m before the 4013 m course
  end, with no channel or sink after it (reservoir coverage 0.364). It shows the IGN stopgap track until I1.7 or
  tuning gives it a net that reaches the end.
- **Whole reservoirs after tuning.** I1.7 waits for I1.T so the reservoir nets use the tuned detection.
