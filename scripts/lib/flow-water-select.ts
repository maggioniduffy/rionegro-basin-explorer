/** Selection/chunking logic of flow-water, mirroring its Python CLI. */

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";

export type Entry = { id: string; river: string; index: number };
const RANGE = /^(.+)\.\.(.+)$/;

function rangeEntries(
  entries: Entry[],
  byId: Map<string, Entry>,
  item: string,
) {
  const range = item.match(RANGE);
  if (!range)
    throw new Error(`expected an inclusive section range, got ${item}`);
  const a = byId.get(range[1]!);
  const b = byId.get(range[2]!);
  if (!a || !b) throw new Error(`unknown section ids in range ${item}`);
  if (a.river !== b.river) throw new Error(`range ${item} mixes rivers`);
  if (a.index > b.index) throw new Error(`range ${item} is reversed`);
  return entries.filter(
    (entry) =>
      entry.river === a.river &&
      entry.index >= a.index &&
      entry.index <= b.index,
  );
}

export async function readLakeGroups(file: string, entries: Entry[]) {
  const groups = new Map<string, string[]>();
  if (!existsSync(file)) return groups;
  const config = JSON.parse(await readFile(file, "utf8")) as {
    lakes?: { id: string; hylakId: number; sections: string }[];
  };
  if (config.lakes !== undefined && !Array.isArray(config.lakes))
    throw new Error(`${file}: lakes must be a list`);
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const grouped = new Set<string>();
  for (const { id, hylakId, sections } of config.lakes ?? []) {
    if (
      !Number.isSafeInteger(hylakId) ||
      hylakId <= 0 ||
      id !== `lake-${hylakId}`
    )
      throw new Error(
        `invalid lake id ${id}: expected lake-<positive hylakId>`,
      );
    if (groups.has(id) || byId.has(id))
      throw new Error(`duplicate lake id ${id}`);
    const members = rangeEntries(entries, byId, sections)
      .sort((a, b) => a.index - b.index)
      .map((entry) => entry.id);
    for (const member of members) {
      if (grouped.has(member))
        throw new Error(`section ${member} in multiple lake groups`);
      grouped.add(member);
    }
    groups.set(id, members);
  }
  return groups;
}

export function selectIds(
  entries: Entry[],
  only?: string,
  rivers?: string,
  groups = new Map<string, string[]>(),
) {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const byMember = new Map(
    [...groups].flatMap(([id, members]) =>
      members.map((member) => [member, id] as const),
    ),
  );
  const selected = new Set<string>();
  const unknown: string[] = [];
  for (const item of (only ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)) {
    if (!RANGE.test(item)) {
      if (byId.has(item) || groups.has(item)) selected.add(item);
      else unknown.push(item);
      continue;
    }
    for (const entry of rangeEntries(entries, byId, item))
      selected.add(entry.id);
  }
  if (unknown.length)
    throw new Error(`unknown section ids: ${unknown.join(", ")}`);
  if (!only && !rivers) {
    for (const { id } of entries) selected.add(byMember.get(id) ?? id);
  } else if (rivers) {
    const wanted = rivers
      .split(",")
      .map((river) => river.trim())
      .filter(Boolean);
    const known = new Set(entries.map((entry) => entry.river));
    const bad = wanted.filter((river) => !known.has(river));
    if (bad.length) throw new Error(`unknown river slugs: ${bad.join(", ")}`);
    for (const entry of entries)
      if (wanted.includes(entry.river))
        selected.add(byMember.get(entry.id) ?? entry.id);
  }
  const ordered = new Set<string>();
  for (const { id } of entries) {
    const lake = byMember.get(id);
    if (lake && selected.has(lake)) ordered.add(lake);
    if (selected.has(id)) ordered.add(id);
  }
  return [...ordered];
}

export function chunkIds(ids: string[], chunk: number) {
  return {
    include: Array.from({ length: Math.ceil(ids.length / chunk) }, (_, i) => ({
      only: ids.slice(i * chunk, (i + 1) * chunk).join(","),
    })),
  };
}
