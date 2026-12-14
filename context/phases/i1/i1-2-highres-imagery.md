<!-- Phase file. Index: [i1-imagery-water.md](../i1-imagery-water.md) · Plan: [PLAN.md](../../PLAN.md) -->

# I1.2 + I1.4, I1.3 — High-res source, more zoom, alignment check

- [x] **I1.2 + I1.4 High-res source and more zoom** _(builder; reviewer: license, cost)_.
  - Río Negro uses IGN `mosaicos_vuelos` above EOX, blending from map z13 to z14.
    Empty or slow tiles leave EOX visible. The regional URL and credit are in
    `regions/nqn/imagery.config.json`; `NEXT_PUBLIC_IGN_IMAGERY_TILE_URL` optionally overrides the URL.
    The map attribution, attributions page and snapshot stamp credit the photos.
  - The main map caps at z15 in Río Negro and z13 in Córdoba. Flow caps at z17
    on verified sections and z14.5 elsewhere. The coverage generator checks the
    alpha of every pixel along the published station course at WMTS z16 after
    selecting z10 positives and their neighbours. Its allowlist is
    `regions/nqn/imagery-coverage.json`. MapLibre overzooms the aerial source
    beyond WMTS z18.
  - Río Negro's HydroRIVERS lines fade from z14 to z16. IGN lines and water
    outlines keep their existing widths. Flow keeps width sampling from local
    channel bounds and the existing density controls.

- [ ] **I1.3 Flow close-up and mask alignment check**. The flow panel replaces the
      soft imagery note on verified sections. Owner check at z17 for channel and
      mask alignment, particle spacing and the transition across a photo edge.
