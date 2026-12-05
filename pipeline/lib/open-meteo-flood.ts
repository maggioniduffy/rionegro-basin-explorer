import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const FLOOD_API = "https://flood-api.open-meteo.com/v1/flood";
const FETCH_TIMEOUT_MS = 60_000;
const RATE_LIMIT_WAIT_S = 65;
const RATE_LIMIT_RETRIES = 3;

export interface FloodResponse {
  latitude: number;
  longitude: number;
  daily: { time: string[]; river_discharge: (number | null)[] };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Fetch or reuse a daily discharge response for a gauge and date window. */
export async function fetchDailyDischarge(
  g: { id: string; cell: { lat: number; lon: number } },
  { from, to }: { from: string; to: string },
  cache: string,
  rateLimitRetries = RATE_LIMIT_RETRIES,
): Promise<{
  body: FloodResponse;
  cached: boolean;
}> {
  if (existsSync(cache))
    return {
      body: JSON.parse(await readFile(cache, "utf8")) as FloodResponse,
      cached: true,
    };
  const url =
    `${FLOOD_API}?latitude=${g.cell.lat}&longitude=${g.cell.lon}&daily=river_discharge` +
    `&start_date=${from}&end_date=${to}`;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    const text = await res.text();
    let json: { error?: boolean; reason?: string } | null = null;
    try {
      json = JSON.parse(text) as { error?: boolean; reason?: string };
    } catch {
      /* non-JSON body: handled below */
    }
    const limited =
      res.status === 429 ||
      (json?.error === true && /minutely/i.test(json.reason ?? ""));
    if (limited) {
      if (attempt >= rateLimitRetries)
        throw new Error(
          `Open-Meteo rate limit for ${g.id} after ${rateLimitRetries} retries: ${json?.reason ?? res.status}`,
        );
      console.log(
        `${g.id}: rate limited, waiting ${RATE_LIMIT_WAIT_S} s (retry ${attempt + 1}/${rateLimitRetries})`,
      );
      await sleep(RATE_LIMIT_WAIT_S * 1000);
      continue;
    }
    if (!res.ok || json === null || json.error === true)
      throw new Error(
        `Open-Meteo Flood API failed for ${g.id}: HTTP ${res.status} ${json?.reason ?? text.slice(0, 200)}`,
      );
    const daily = (json as unknown as Partial<FloodResponse>).daily;
    if (
      !Array.isArray(daily?.time) ||
      !Array.isArray(daily.river_discharge) ||
      daily.time.length === 0 ||
      daily.time.length !== daily.river_discharge.length
    )
      throw new Error(
        `Open-Meteo Flood API returned no usable daily.time / daily.river_discharge for ${g.id}`,
      );
    await mkdir(dirname(cache), { recursive: true });
    await writeFile(cache, text);
    return { body: json as unknown as FloodResponse, cached: false };
  }
}
