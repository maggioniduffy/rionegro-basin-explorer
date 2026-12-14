import { execFile } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, expect, it } from "vitest";
import { contentVersion } from "@/lib/content-hash";
import { tilePaths } from "@/lib/map/config";

const exec = promisify(execFile);
const script = path.resolve("scripts/content-build.ts");
const loader = import.meta.resolve("tsx");
let root: string;
let origin: string;
let requests: string[];
let files: Map<string, string>;
let overrides: Map<string, (response: ServerResponse) => void>;
let server: ReturnType<typeof createServer>;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "basin-content-build-"));
  requests = [];
  files = new Map();
  overrides = new Map();
  server = createServer((request, response) => {
    const url = request.url!;
    requests.push(url);
    const override = overrides.get(url);
    if (override) return override(response);
    const body = files.get(url);
    if (body === undefined) return response.writeHead(404).end();
    response.writeHead(200, { "Content-Length": Buffer.byteLength(body) });
    response.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test port");
  origin = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(root, { recursive: true, force: true });
});

const tiles = Object.fromEntries(
  Object.values(tilePaths("nqn", {})).map((url) => [
    path.basename(url),
    `PMTiles\x03${url}`,
  ]),
);
const flow = {
  "index.json": JSON.stringify({
    rivers: [{ sections: [{ id: "limay-001" }, { id: "limay-002" }] }],
  }),
  "nets.json": JSON.stringify({
    ids: ["limay-001"],
    reservoirSections: [],
    groups: { "lake-42": ["limay-002"] },
  }),
  "limay-001.json": "{}",
  "limay-002.json": "{}",
  "limay-001.net.json": "{}",
  "lake-42.net.json": "{}",
};

async function fixture(
  kind: "tiles" | "flow",
  contents: Record<string, string>,
) {
  const dir = path.join(root, "fixtures", kind);
  await mkdir(dir, { recursive: true });
  for (const [name, body] of Object.entries(contents))
    await writeFile(path.join(dir, name), body);
  const version = contentVersion(dir, kind === "tiles" ? ".pmtiles" : ".json");
  if (!version) throw new Error("Missing fixture content");
  const prefix = `${kind}/nqn/${version}`;
  for (const [name, body] of Object.entries(contents))
    files.set(`/${prefix}/${name}`, body);
  return { prefix, version };
}

async function manifest(versions: object) {
  await mkdir(path.join(root, "content"));
  await writeFile(
    path.join(root, "content", "versions.json"),
    JSON.stringify(versions),
  );
}

function run(contentOrigin: string) {
  return exec(process.execPath, ["--import", loader, script], {
    cwd: root,
    env: {
      ...process.env,
      CONTENT_ORIGIN: contentOrigin,
      TSX_TSCONFIG_PATH: path.resolve("tsconfig.json"),
    },
  });
}

it("downloads the published sets once, prunes old versions, and preserves local files", async () => {
  const tileSet = await fixture("tiles", tiles);
  const flowSet = await fixture("flow", flow);
  await manifest({
    tiles: { nqn: tileSet.version },
    flow: { nqn: flowSet.version },
  });
  const staleVersion = "000000000000";
  for (const kind of ["tiles", "flow"]) {
    const region = path.join(root, "public", kind, "nqn");
    await mkdir(path.join(region, staleVersion), { recursive: true });
    await mkdir(
      path.join(
        root,
        ".next",
        "cache",
        "published-content",
        kind,
        "nqn",
        staleVersion,
      ),
      { recursive: true },
    );
    await writeFile(path.join(region, "local.json"), "local");
  }
  expect((await run(origin)).stdout).toMatch(
    /downloaded 11 files .*reused 0 files .*skipped 0 files/,
  );
  for (const [url, body] of files)
    expect(await readFile(path.join(root, "public", url), "utf8")).toBe(body);
  expect(requests.toSorted()).toEqual([...files.keys()].toSorted());
  for (const [kind, { version }] of [
    ["tiles", tileSet],
    ["flow", flowSet],
  ] as const) {
    const region = path.join(root, "public", kind, "nqn");
    expect((await readdir(region)).sort()).toEqual(
      [version, "local.json"].sort(),
    );
    expect(await readFile(path.join(region, "local.json"), "utf8")).toBe(
      "local",
    );
    expect(
      await readdir(
        path.join(root, ".next", "cache", "published-content", kind, "nqn"),
      ),
    ).toEqual([version]);
    await rm(path.join(region, version), { recursive: true });
  }
  requests.length = 0;
  expect((await run(origin)).stdout).toMatch(
    /downloaded 0 files .*reused 11 files .*skipped 0 files/,
  );
  expect(requests).toEqual([]);
  for (const [url, body] of files)
    expect(await readFile(path.join(root, "public", url), "utf8")).toBe(body);
});

it.each(["truncated", "corrupt", "wrong hash"])(
  "skips a %s set and exits successfully",
  async (error) => {
    const { prefix, version } = await fixture("tiles", tiles);
    await manifest({ tiles: { nqn: version } });
    const url = `/${prefix}/rivers.pmtiles`;
    if (error === "truncated") {
      overrides.set(url, (response) => {
        response.writeHead(200, { "Content-Length": 200, Connection: "close" });
        response.end("PMTiles\x03short");
      });
    } else {
      files.set(
        url,
        error === "corrupt" ? "not an archive" : "PMTiles\x03wrong",
      );
    }
    const { stdout, stderr } = await run(origin);
    expect(stdout).toMatch(
      /downloaded 0 files .*reused 0 files .*skipped 5 files/,
    );
    expect(stderr).toMatch(error === "wrong hash" ? /hash/ : /rivers\.pmtiles/);
    await expect(
      readdir(path.join(root, "public", prefix)),
    ).rejects.toMatchObject({ code: "ENOENT" });
  },
);

it("does nothing without CONTENT_ORIGIN even when there is no manifest", async () => {
  const result = await run("");
  expect(result.stdout).toBe("");
  expect(result.stderr).toBe("");
  expect(requests).toEqual([]);
  expect(await readdir(root)).toEqual([]);
});
