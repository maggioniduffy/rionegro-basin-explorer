export type Point = [number, number];

export interface TrackPart {
  pieceId: string;
  partIndex: number;
  coords: Point[];
  xy: Point[];
}

export interface ChainPart {
  part: TrackPart;
  reversed: boolean;
}

export function endpoints(line: Point[]): [Point, Point] {
  return [line[0]!, line.at(-1)!];
}

/** Chain exact shared vertices. Branches and gaps remain separate runs. */
export function chainTrackParts(parts: TrackPart[]): ChainPart[][] {
  const atEndpoint = new Map<string, number[]>();
  for (const [index, part] of parts.entries()) {
    for (const [end, point] of endpoints(part.coords).entries()) {
      const key = point.join(",");
      const slot = index * 2 + end;
      const group = atEndpoint.get(key);
      if (group) group.push(slot);
      else atEndpoint.set(key, [slot]);
    }
  }

  const adjoining = new Map<number, number>();
  for (const group of atEndpoint.values()) {
    if (group.length !== 2) continue;
    const [a, b] = group as [number, number];
    if (Math.floor(a / 2) === Math.floor(b / 2)) continue;
    adjoining.set(a, b);
    adjoining.set(b, a);
  }

  const visited = new Set<number>();
  const chains: ChainPart[][] = [];
  for (const start of parts.keys()) {
    for (const end of [0, 1]) {
      let slot: number | undefined = start * 2 + end;
      if (visited.has(start) || adjoining.has(slot)) continue;
      const chain: ChainPart[] = [];
      while (slot !== undefined) {
        const index = Math.floor(slot / 2);
        if (visited.has(index)) break;
        visited.add(index);
        chain.push({ part: parts[index]!, reversed: slot % 2 === 1 });
        slot = adjoining.get(slot ^ 1);
      }
      chains.push(chain);
    }
  }
  // A closed chain has no unique pair of ends. Orient its parts individually.
  for (const [i, part] of parts.entries()) {
    if (!visited.has(i)) chains.push([{ part, reversed: false }]);
  }
  return chains;
}

const distance = ([ax, ay]: Point, [bx, by]: Point) =>
  Math.hypot(bx - ax, by - ay);

function segmentProjection(p: Point, a: Point, b: Point) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = Math.hypot(dx, dy);
  const t = length
    ? Math.max(
        0,
        Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length ** 2),
      )
    : 0;
  return {
    along: t * length,
    length,
    distance: distance(p, [a[0] + t * dx, a[1] + t * dy]),
  };
}

/** Project a point to the nearest segment of a metric polyline. */
export function locatePoint(point: Point, line: Point[]) {
  let length = 0;
  let along = 0;
  let nearest = Infinity;
  for (let i = 1; i < line.length; i++) {
    const segment = segmentProjection(point, line[i - 1]!, line[i]!);
    if (segment.distance < nearest) {
      nearest = segment.distance;
      along = length + segment.along;
    }
    length += segment.length;
  }
  return { along, length, distance: nearest };
}

/** Douglas–Peucker in metres, returning indices into the original lon/lat line. */
export function simplifiedIndices(line: Point[], tolerance: number) {
  const last = line.length - 1;
  const keep = new Set([0, last]);
  const ranges: [number, number][] = [[0, last]];
  while (ranges.length) {
    const [start, end] = ranges.pop()!;
    let furthest = tolerance;
    let split = start;
    for (let i = start + 1; i < end; i++) {
      const { distance } = segmentProjection(
        line[i]!,
        line[start]!,
        line[end]!,
      );
      if (distance > furthest) {
        furthest = distance;
        split = i;
      }
    }
    if (split > start) {
      keep.add(split);
      ranges.push([start, split], [split, end]);
    }
  }
  return [...keep].sort((a, b) => a - b);
}
