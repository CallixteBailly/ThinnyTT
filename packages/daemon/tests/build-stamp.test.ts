import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readBuildStamp } from "../src/build-stamp";

describe("the stamp of a build", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });
  const stamp = (content: string): string => {
    const dir = mkdtempSync(join(tmpdir(), "thinny-stamp-"));
    dirs.push(dir);
    const file = join(dir, "build.json");
    writeFileSync(file, content);
    return file;
  };

  test("reads the commit, the dates, the folder and the state of the tree", () => {
    const file = stamp(JSON.stringify({ commit: "dbaefa0", commitAt: "2026-12-16T15:11:01+01:00", builtAt: "2026-12-16T14:28:35.467Z", sourcePath: "/Users/me/Projects/ThinnyTT", dirty: true, version: "0.1.0" }));
    expect(readBuildStamp({ THINNY_BUILD_STAMP: file }, "/nowhere/bin")).toEqual({
      commit: "dbaefa0",
      commitAt: "2026-12-16T15:11:01+01:00",
      builtAt: "2026-12-16T14:28:35.467Z",
      sourcePath: "/Users/me/Projects/ThinnyTT",
      dirty: true,
      version: "0.1.0",
    });
  });

  test("answers null for a file that is not there, and for one that is not JSON", () => {
    expect(readBuildStamp({ THINNY_BUILD_STAMP: "/nowhere/build.json" }, "/nowhere/bin")).toBeNull();
    expect(readBuildStamp({ THINNY_BUILD_STAMP: stamp("not json") }, "/nowhere/bin")).toBeNull();
    expect(readBuildStamp({}, "/nowhere/bin")).toBeNull();
  });
});
