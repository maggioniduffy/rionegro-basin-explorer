/** Stage verified published content in public/ before Next inventories static files. */
import { randomUUID } from "node:crypto";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import {
  contentVersion,
  KIND_EXT,
  type ContentKind,
} from "../lib/content-hash";
import { tilePaths } from "../lib/map/config";
import type { RegionId } from "../regions";

const KINDS = ["tiles", "flow"] as const;
const REGION = /^[a-z0-9-]+$/;
const VERSION = /^[a-f0-9]{12}$/;
const CONCURRENCY = 8;
const REQUEST_MS = 15_000;
const TOTAL_MS = 180_000;
const RETRIES = 2;
const decoder = new TextDecoder("utf-8", { fatal: true });
const magic = Buffer.from("PMTiles");
const id = z.string().regex(/^[a-z0-9-]+$/);
const ids = z.array(id);
const flowIndex = z.object({
  rivers: z.array(z.object({ sections: z.array(z.object({ id })) })),
});
const flowNets = z.object({
  ids,
  reservoirSections: ids.optional(),
  groups: z.record(id, ids).optional(),
});
const versionsSchema = z.object({
  tiles: z
    .record(z.string().regex(REGION), z.string().regex(VERSION))
    .default({}),
  flow: z
    .record(z.string().regex(REGION), z.string().regex(VERSION))
    .default({}),
});
const totals = {
  downloaded: { files: 0, bytes: 0 },
  reused: { files: 0, bytes: 0 },
  skipped: { files: 0, bytes: 0 },
};

function warn(key: string, error: unknown) {
  console.warn(
    `Published content ${key}: ${String(error)}. Using the origin rewrite.`,
  );
}

async function directories(dir: string) {
  const entries = await readdir(dir, { withFileTypes: true }).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

async function prune(base: string, versions: Record<string, string>) {
  for (const region of await directories(base)) {
    const dir = path.join(base, region);
    for (const entry of await directories(dir))
      if (VERSION.test(entry) && entry !== versions[region])
        await rm(path.join(dir, entry), { recursive: true, force: true });
  }
}

async function fetchFile(
  url: string,
  signal: AbortSignal,
): Promise<Buffer | null> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, {
      headers: { "Accept-Encoding": "identity" },
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_MS)]),
    });
    if (response.status === 200) {
      const bytes = Buffer.from(await response.arrayBuffer());
      const length = response.headers.get("content-length");
      const encoding = response.headers.get("content-encoding");
      // Fetch already decodes transfer content, so Content-Length measures the
      // bytes available here only for an identity response. Verify the set hash
      // even when the origin omits the length or sends compressed content.
      if (
        length !== null &&
        (!encoding || encoding === "identity") &&
        Number(length) !== bytes.length
      )
        throw new Error(
          `length mismatch (expected ${length}, received ${bytes.length})`,
        );
      return bytes;
    }
    await response.body?.cancel();
    if (response.status === 404) return null;
    if (
      attempt === RETRIES ||
      (response.status !== 429 && response.status < 500)
    )
      throw new Error(`HTTP ${response.status}`);
    await delay(250 * 2 ** attempt, undefined, { signal });
  }
}

async function parallelFiles(
  names: string[],
  download: (file: string) => Promise<unknown>,
) {
  const pending = names.values();
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, names.length) }, async () => {
      for (const file of pending) await download(file);
    }),
  );
}

async function stageSet(
  origin: string,
  key: string,
  kind: ContentKind,
  region: string,
  version: string,
  dir: string,
  signal: AbortSignal,
) {
  let files = 0;
  let bytes = 0;
  let missing = 0;
  let failed = false;
  const download = async <T>(
    name: string,
    schema?: z.ZodType<T>,
  ): Promise<T | undefined> => {
    files++;
    try {
      const body = await fetchFile(`${origin}/${key}/${name}`, signal);
      if (!body) {
        missing++;
        warn(`${key}/${name}`, "HTTP 404");
        return;
      }
      bytes += body.length;
      let data: T | undefined;
      if (kind === "tiles") {
        if (!body.subarray(0, magic.length).equals(magic))
          throw new Error("invalid PMTiles magic");
      } else {
        const parsed: unknown = JSON.parse(decoder.decode(body));
        data = schema?.parse(parsed);
      }
      const dest = path.join(dir, name);
      await writeFile(`${dest}.tmp`, body);
      await rename(`${dest}.tmp`, dest);
      return data;
    } catch (error) {
      failed = true;
      warn(`${key}/${name}`, error);
    }
  };

  if (kind === "tiles") {
    const names = Object.values(tilePaths(region as RegionId, {})).map((url) =>
      path.basename(url),
    );
    await parallelFiles(names, download);
  } else {
    const [sections, networks] = await Promise.all([
      download("index.json", flowIndex),
      download("nets.json", flowNets),
    ]);
    const groups = networks?.groups ?? {};
    const sectionIds =
      sections?.rivers.flatMap((river) => river.sections.map((s) => s.id)) ??
      [];
    const names = new Set([
      ...[
        ...sectionIds,
        ...(networks?.reservoirSections ?? []),
        ...Object.values(groups).flat(),
      ].map((section) => `${section}.json`),
      ...[...(networks?.ids ?? []), ...Object.keys(groups)].map(
        (net) => `${net}.net.json`,
      ),
    ]);
    await parallelFiles([...names], download);
  }

  const hash = contentVersion(dir, KIND_EXT[kind]);
  if (failed || files === missing || hash !== version) {
    warn(
      key,
      `discarded the set (expected content hash ${version}, computed ${hash})`,
    );
    totals.skipped.files += files;
    totals.skipped.bytes += bytes;
    return false;
  }
  // A 404 can belong to a file absent when this version was published, such as
  // nets.json before nets existed. Only the matching hash proves that omission.
  totals.downloaded.files += files - missing;
  totals.downloaded.bytes += bytes;
  totals.skipped.files += missing;
  return true;
}

async function cacheSet(
  origin: string,
  kind: ContentKind,
  region: string,
  version: string,
  cache: string,
  signal: AbortSignal,
) {
  const key = `${kind}/${region}/${version}`;
  const dest = path.join(cache, key);
  if (contentVersion(dest, KIND_EXT[kind]) === version) {
    for (const name of await readdir(dest)) {
      const file = await stat(path.join(dest, name));
      if (file.isFile() && name.endsWith(KIND_EXT[kind])) {
        totals.reused.files++;
        totals.reused.bytes += file.size;
      }
    }
    return dest;
  }
  await rm(dest, { recursive: true, force: true });
  await mkdir(path.dirname(dest), { recursive: true });
  const staging = await mkdtemp(`${dest}-`);
  try {
    if (!(await stageSet(origin, key, kind, region, version, staging, signal)))
      return;
    await rename(staging, dest);
    return dest;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

async function copySet(source: string, dest: string, kind: ContentKind) {
  await mkdir(path.dirname(dest), { recursive: true });
  const staging = `${dest}-${randomUUID()}.tmp`;
  try {
    await cp(source, staging, {
      recursive: true,
      filter: (file) => file === source || file.endsWith(KIND_EXT[kind]),
    });
    await rename(staging, dest);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

async function main() {
  const origin = process.env.CONTENT_ORIGIN?.replace(/\/+$/, "");
  if (!origin) return;
  const root = process.cwd();
  const versions = versionsSchema.parse(
    JSON.parse(
      await readFile(path.join(root, "content", "versions.json"), "utf8"),
    ),
  );
  const cache = path.join(root, ".next", "cache", "published-content");
  const publicDir = path.join(root, "public");
  const signal = AbortSignal.timeout(TOTAL_MS);
  for (const kind of KINDS) {
    await prune(path.join(cache, kind), versions[kind]);
    await prune(path.join(publicDir, kind), versions[kind]);
    for (const [region, version] of Object.entries(versions[kind])) {
      const dest = path.join(publicDir, kind, region, version);
      await rm(dest, { recursive: true, force: true });
      const source = await cacheSet(
        origin,
        kind,
        region,
        version,
        cache,
        signal,
      );
      if (source) await copySet(source, dest, kind);
    }
  }
  console.log(
    "Published content: " +
      Object.entries(totals)
        .map(
          ([action, count]) =>
            `${action} ${count.files} files (${count.bytes} bytes)`,
        )
        .join(", "),
  );
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
