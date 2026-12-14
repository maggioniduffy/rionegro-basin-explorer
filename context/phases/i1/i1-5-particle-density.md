<!-- Phase file. Index: [i1-imagery-water.md](../i1-imagery-water.md) · Plan: [PLAN.md](../../PLAN.md) -->

# I1.5 — Particle density control

- [ ] **I1.5 Particle density control** (independent, can go any time). Add a control in the flow bar
      (`components/flow/FlowControls.tsx`) to raise the particle count, e.g. 1× / 2× / 4× of `FLOW_PARTICLES` (3000
      per section today). It goes in the store with the playback speed, optionally as a URL param like `fs`, with
      labels in EN and ES. Resizing must reallocate the `ParticleState` buffers in `lib/flow/particles.ts` without
      restarting the section. Measure fps at 4× on a mid laptop before choosing the top option, and drop it if it goes
      below ~50 fps. With reduced motion, keep the default.

  **Done in code (2026-12-14).** 1× / 2× / 4× control below the playback row, `flowDensity` in the store, `fd` in the
  URL; resizing keeps the live particles in track and network mode. CPU per frame (simulation plus vertex building,
  Node 24 on a Ryzen 5 4600H, no GPU): track 1.2 / 2.5 / 5.0 ms, network 0.5 / 1.1 / 2.2 ms.

  **Owner check (open).** In flow mode at 4×, in a river section and in a lake: at least ~50 fps, else drop 4×. Also
  look at the extra row on a phone, in EN and ES.

**Owner check (2026-12-14):** "4x it's ok too". 4× stays.
