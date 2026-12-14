<!-- Phase file. Index: [i1-imagery-water.md](../i1-imagery-water.md) · Plan: [PLAN.md](../../PLAN.md) -->

# I1.6 — Vercel CDN cache for tiles and flow

- [x] **I1.6 Vercel CDN cache for tiles and flow (was B1.5)** _(reviewer: cost)_.
      With `CONTENT_ORIGIN` set, `npm run build` stages the published versions from
      `content/versions.json` in `public/`. It reuses hash-verified sets from
      `.next/cache/published-content`, and Next serves the static files before the
      origin rewrites. An incomplete or mismatched set is left to the rewrite.
      The shared header rule keeps the browser's one-year immutable policy and
      `Vercel-CDN-Cache-Control: no-store` for rewrite responses.

  No custom domain. On a Preview, request three distinct ranges of one
  `.pmtiles` twice. Confirm the `content-range` values and bytes, and record
  whether the second pass shows `x-vercel-cache: HIT`. Check that the map and
  flow load without console errors and that a missing asset reaches the rewrite.

  **Preview gate (owner browser, 2026-12-14): passed.** On `mask.pmtiles` (cba),
  three byte ranges requested twice returned the right bytes, and the repeats were
  `x-vercel-cache: HIT`. The whole file and `limay-001.json` matched their hashes.
