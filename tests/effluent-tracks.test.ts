import { describe, expect, it } from "vitest";
import {
  chainTrackParts,
  type TrackPart,
} from "../pipeline/lib/effluent-tracks";

const part = (id: string, start: number, end: number): TrackPart => ({
  pieceId: id,
  partIndex: 0,
  coords: [
    [start, 0],
    [end, 0],
  ],
  xy: [
    [start, 0],
    [end, 0],
  ],
});

describe("chainTrackParts", () => {
  it("reverses touching parts as needed and leaves gaps between chains", () => {
    const chains = chainTrackParts([
      part("a", 0, 1),
      part("b", 2, 1),
      part("c", 3, 4),
    ]);
    expect(
      chains.map((chain) =>
        chain.map(({ part, reversed }) => [part.pieceId, reversed]),
      ),
    ).toEqual([
      [
        ["a", false],
        ["b", true],
      ],
      [["c", false]],
    ]);
  });

  it("does not join three branches meeting at the same endpoint", () => {
    const chains = chainTrackParts([
      part("a", 0, 1),
      part("b", 1, 2),
      part("c", 1, 3),
    ]);
    expect(chains.map((chain) => chain.length)).toEqual([1, 1, 1]);
  });
});
