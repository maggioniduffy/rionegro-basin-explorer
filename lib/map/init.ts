import { addProtocol } from "maplibre-gl";
import { Protocol } from "pmtiles";
import { AERIAL_IMAGERY_ID } from "./config";
import { setupMaplibreWorker } from "./worker";

let initialized = false;

/** Worker URL and the pmtiles:// protocol, once per page; shared by every map. */
export function initMaplibre() {
  if (initialized) return;
  setupMaplibreWorker();
  addProtocol("pmtiles", new Protocol().tile);
  addProtocol(AERIAL_IMAGERY_ID, async ({ url }, controller) => {
    // A slow optional raster must release its request slot so the base and vectors can load.
    const request = new AbortController();
    const cancel = () => request.abort();
    if (controller.signal.aborted) cancel();
    else controller.signal.addEventListener("abort", cancel, { once: true });
    const timeout = setTimeout(cancel, 8000);
    try {
      const response = await fetch(url.slice(AERIAL_IMAGERY_ID.length + 3), {
        signal: request.signal,
      });
      if (!response.ok) throw new Error(`IGN tile: HTTP ${response.status}`);
      return { data: await response.arrayBuffer() };
    } finally {
      clearTimeout(timeout);
      controller.signal.removeEventListener("abort", cancel);
    }
  });
  initialized = true;
}
