<!-- Phase file. Index: [i1-imagery-water.md](../i1-imagery-water.md) · Plan: [PLAN.md](../../PLAN.md) -->

# I1 — Recurring cost flags and owner checks

## Recurring cost flags

- R2: $0 at about 30 MB. The risk is more than 10M Class B reads per month while uncached (until I1.6).
- I1.6: new content versions add origin GETs and build time on a cold cache.
  Packaged static files use Vercel delivery and transfer. Missing files and older
  versions still go through the origin rewrite. No custom domain (owner, 2026-10-19).
- Actions: $0 while the repo is public. **If it goes private**: 2,000 min/month and 2-CPU runners.
- Imagery provider: must have no tier that bills with traffic (I1.0).

## Owner checks

- Camera hash (I1.P): open `/rionegro/map#14/-39.29/-65.66` → the camera lands there, not on the basin fit;
  `/rionegro/map?r=<river id>#13/-39.0/-68.0` → the river panel opens, the camera stays at the hash, and a later
  search pick fits as usual; `?flow=<section>#15/<lat>/<lon>` → flow opens at the hash; panning updates the hash and
  keeps `?r=`/`?flow=`; without a hash the initial fit is unchanged; `/cordoba/map#12/-31.4/-64.2` works too.
  **Passed (owner, 2026-10-19)** after `ef92883` (MapLibre's `map.remove()` deleted the hash on the dev remount).
  The probe ran from a pasted `--at` (fresh acquisition, 61 s). I1.2 raises the Río Negro
  map cap to z15. A verified flow section can restore a shared camera up to z17.
- Probe: open `data/work/nqn/flow-water-probe/limay-110/index.html` and check the layers read right.

- `limay-003` (covered): open flow, zoom to z17 and reload a shared camera at that zoom. Check the mask edge,
  channel spread and head and trail spacing on desktop and mobile. Switch between Satellite and Mapa, and verify
  the IGN credit in a snapshot with aerial imagery visible.
- `limay-102` (uncovered): check that flow stops at z14.5 and still explains the soft Sentinel-2 imagery.
- `limay-103` (photo edge): pan or step down from covered `limay-104` while above z14.5. The camera should ease
  to z14.5 after the pan or step and the mixed imagery should still have EOX underneath.
