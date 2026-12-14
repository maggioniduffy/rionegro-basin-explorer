import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { contentVersion, localVersions } from "@/lib/content-hash";

const dirs: string[] = [];
afterEach(async () =>
  Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  ),
);

describe("contentVersion", () => {
  it("matches a manifest-style hash independent of directory order", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "basin-content-"));
    dirs.push(dir);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "z.pmtiles"), "z");
    await writeFile(path.join(dir, "a.pmtiles"), "a");
    await writeFile(path.join(dir, "ignored.txt"), "ignored");
    expect(contentVersion(dir, ".pmtiles")).toBe("992b65c0b38f");
  });

  it("omits a region with only a staged version and hashes only direct files", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "basin-content-"));
    dirs.push(root);
    const region = path.join(root, "tiles", "nqn");
    const staged = path.join(region, "123456789abc");
    await mkdir(staged, { recursive: true });
    await writeFile(path.join(staged, "a.pmtiles"), "staged");
    expect(localVersions("tiles", root)).toEqual({});
    await writeFile(path.join(region, "a.pmtiles"), "local");
    expect(localVersions("tiles", root)).toEqual({
      nqn: contentVersion(region, ".pmtiles"),
    });
    await writeFile(path.join(staged, "a.pmtiles"), "different staged bytes");
    expect(localVersions("tiles", root).nqn).toBe(
      contentVersion(region, ".pmtiles"),
    );
  });
});
