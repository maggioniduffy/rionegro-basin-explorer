import { z } from "zod";

const fraction = z.number().min(0).max(1);

export const effluentTrackRunSchema = z
  .object({
    coords: z
      .array(
        z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]),
      )
      .min(2),
    startFrac: fraction,
    endFrac: fraction,
  })
  .refine(
    ({ startFrac, endFrac }) => startFrac < endFrac,
    "Track fractions must increase",
  );

export const effluentTracksSchema = z.object({
  version: z.literal("effluent-tracks/1"),
  region: z.string().min(1),
  tolerance_m: z.literal(5),
  generatedFrom: z
    .array(z.object({ file: z.string().min(1), mtime: z.iso.datetime() }))
    .min(1),
  reaches: z.record(
    z.string().regex(/^\d+$/),
    z.object({
      runs: z.array(effluentTrackRunSchema).min(1),
      successor: z.number().int().positive().nullable(),
      gapAfter: z.boolean(),
    }),
  ),
});

export type EffluentTrackRun = z.infer<typeof effluentTrackRunSchema>;
export type EffluentTracks = z.infer<typeof effluentTracksSchema>;
