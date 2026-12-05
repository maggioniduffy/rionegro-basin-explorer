import { describe, expect, it } from "vitest";
import type { DischargeForecast } from "@/lib/effluent/forecast";
import { getEffluentRegion } from "@/lib/effluent/registry";
import { dischargeSchedule } from "@/lib/effluent/schedule";
import { runEffluent } from "@/lib/effluent/use-run";

const { config, net } = getEffluentRegion("cba")!;
const date = "2026-12-06";

function forecast(
  median: number | null,
  dates: string[] = [date],
): DischargeForecast {
  return {
    fetchedAt: "2026-12-05T12:00:00Z",
    gauges: net.gauges.map(({ id, climatologyMeanM3s }) => ({
      id,
      climatologyMeanM3s,
      today: null,
      days: dates.map((date) => ({
        date,
        p25: climatologyMeanM3s,
        median,
        p75: climatologyMeanM3s * 2,
      })),
    })),
  };
}

function schedule(data: DischargeForecast, dates: string[] = [date]) {
  return dischargeSchedule(dates, (scenario) =>
    runEffluent(
      "cba",
      {
        reach: config.outfalls[0]!.reach,
        overrides: {
          scenario,
          doMgL: 8,
          removalPct: 100,
          coliformsPer100mL: 1000,
        },
      },
      data,
    ),
  );
}

describe("discharge schedule", () => {
  it("leaves a missing flow band null on its forecast date", () => {
    const [day] = schedule(forecast(null));
    expect(day).toMatchObject({ date, median: null });
    expect(day?.p25).not.toBeNull();
  });

  it("allows at least as much BOD₅ at the higher forecast flow", () => {
    const dates = Array.from({ length: 30 }, (_, i) =>
      new Date(Date.UTC(2026, 11, 6 + i)).toISOString().slice(0, 10),
    );
    const days = schedule(forecast(10, dates), dates);
    expect(days.map((day) => day.date)).toEqual(dates);
    for (const day of days) {
      const low = day.p25?.bod;
      const high = day.p75?.bod;
      expect(low?.admissible).toBeGreaterThan(0);
      expect(high?.admissible).toBeGreaterThanOrEqual(low!.admissible!);
      expect(low?.exceeds).toBe(false);
      expect(high?.exceeds).toBe(false);
    }
  });
});
