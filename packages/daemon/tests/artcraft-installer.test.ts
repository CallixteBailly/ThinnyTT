import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { craftApp, type CraftInstallCode, type CraftInstallProgress } from "@thinnytt/shared";
import { CraftInstallError, CraftInstaller, extractZip, type CraftFetch, type CraftInstallerOptions } from "../src/artcraft-installer";
import { craftAppsDir } from "../src/artcraft";
import { clearPublicHostCache } from "../src/public-host";

const APP = craftApp("photocraft")!;
const FOLDER = "photocraft-cli-0.24.6-macos-universal";
const ASSET = `${FOLDER}.zip`;
const API = "https://api.github.com/repos/storytold/photocraft/releases/latest";
const SUMS_ASSET_URL = "https://api.github.com/repos/storytold/photocraft/releases/assets/222";
const ARCHIVE_URL = "https://api.github.com/repos/storytold/photocraft/releases/assets/111";
const HOP = "https://release-assets.githubusercontent.com/assets/123?x=1";
const PUBLIC = [{ address: "93.184.216.34", family: 4 }];

/** A zip reduced to its central directory: what the installer reads before it extracts. */
function directoryOnlyZip(entries: Array<{ name: string; mode: number }>): Buffer {
  const directory: Buffer[] = [];
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt32LE((entry.mode << 16) >>> 0, 38);
    header.writeUInt32LE(0, 42);
    header.writeUInt16LE(name.length, 28);
    directory.push(header, name);
  }
  const body = Buffer.concat(directory);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(body.length, 12);
  eocd.writeUInt32LE(0, 16);
  return Buffer.concat([body, eocd]);
}

/** A whole zip, as a real one stands: local headers, data, directory, end. */
async function realZip(entries: Array<{ name: string; data: Uint8Array; mode: number; deflate?: boolean }>): Promise<Buffer> {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const raw = Buffer.from(entry.data);
    let method = 0;
    let data = raw;
    if (entry.deflate) {
      method = 8;
      const deflated = new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate-raw"));
      data = Buffer.from(await new Response(deflated).arrayBuffer());
    }
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE((entry.mode << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    parts.push(local, name, data);
    directory.push(central, name);
    offset += 30 + name.length + data.length;
  }
  const body = Buffer.concat(directory);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(body.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, body, eocd]);
}

const NORMAL_ENTRIES = [
  { name: `${FOLDER}/photocraft-cli`, mode: 0o100755 },
  { name: `${FOLDER}/LICENSE-APACHE`, mode: 0o100644 },
];

type Asset = { name: string; digest?: string | null };

const homes: string[] = [];
const dirs: string[] = [];
afterAll(() => {
  for (const dir of [...homes, ...dirs]) rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => clearPublicHostCache());

interface Rig {
  installer: CraftInstaller;
  home: string;
  urls: string[];
  phases: string[];
  extracted: string[];
  clock: { now: number };
}

interface RigOptions {
  platform?: string;
  tag?: string;
  /** The assets of the release, given the sum of the archive. */
  assets?: (sha: string) => Asset[];
  /** The text of SHA256SUMS.txt; null when the release publishes none. */
  sums?: string | null;
  archive?: Buffer;
  redirect?: string | null;
  maxBytes?: number;
  lookup?: { address: string; family: number }[];
  /** The extraction: a fake, or null for the real one. */
  extract?: ((zip: string, dir: string) => Promise<void>) | null;
  /** Runs each time the fake fetch answers. */
  onFetch?: (rig: Rig) => void;
}

async function fakeExtract(zip: string, dir: string): Promise<void> {
  expect(existsSync(zip)).toBe(true);
  mkdirSync(join(dir, FOLDER), { recursive: true });
  writeFileSync(join(dir, FOLDER, "photocraft-cli"), "#!/bin/sh\n", { mode: 0o755 });
  writeFileSync(join(dir, FOLDER, "LICENSE-APACHE"), "Apache License\n");
}

function makeRig(options: RigOptions = {}): Rig {
  const home = mkdtempSync(join(tmpdir(), "thinnytt-craft-install-"));
  homes.push(home);
  const archive = options.archive ?? directoryOnlyZip(NORMAL_ENTRIES);
  const sha = createHash("sha256").update(archive).digest("hex");
  const tag = options.tag ?? "v0.24.6";
  const chosen = (options.assets ?? ((sum: string) => [{ name: ASSET, digest: `sha256:${sum}` }, { name: "SHA256SUMS.txt", digest: null }]))(sha);
  const assets = chosen.map((asset) => ({ ...asset, id: asset.name === "SHA256SUMS.txt" ? 222 : 111 }));
  const sums = options.sums === undefined ? `${sha}  ${ASSET}\n` : options.sums;
  const redirect = options.redirect === undefined ? HOP : options.redirect;
  const urls: string[] = [];
  const phases: string[] = [];
  const extracted: string[] = [];
  const rig: Rig = { installer: null as unknown as CraftInstaller, home, urls, phases, extracted, clock: { now: 1_000_000 } };
  const fetchImpl: CraftFetch = async (url) => {
    urls.push(url);
    options.onFetch?.(rig);
    if (url === API) return new Response(JSON.stringify({ tag_name: tag, assets }), { status: 200, headers: { "content-type": "application/json" } });
    if (url === SUMS_ASSET_URL) return new Response(sums ?? "", { status: 200 });
    if (url === ARCHIVE_URL) {
      if (redirect) return new Response(null, { status: 302, headers: { location: redirect } });
      return new Response(new Uint8Array(archive), { status: 200, headers: { "content-length": String(archive.length) } });
    }
    if (url === HOP) return new Response(new Uint8Array(archive), { status: 200, headers: { "content-length": String(archive.length) } });
    return new Response("not found", { status: 404 });
  };
  const installerOptions: CraftInstallerOptions = {
    home,
    platform: options.platform ?? "darwin",
    maxBytes: options.maxBytes,
    now: () => rig.clock.now,
    dnsLookup: async () => options.lookup ?? PUBLIC,
    fetch: fetchImpl,
  };
  if (options.extract !== null) {
    installerOptions.extract = async (zip, dir) => {
      extracted.push(dir);
      await (options.extract ?? fakeExtract)(zip, dir);
    };
  }
  rig.installer = new CraftInstaller(installerOptions);
  return rig;
}

function progressTo(phases: string[]): (progress: CraftInstallProgress) => void {
  return (progress) => {
    if (phases[phases.length - 1] !== progress.phase) phases.push(progress.phase);
  };
}

async function failure(promise: Promise<unknown>): Promise<CraftInstallError> {
  try {
    await promise;
  } catch (err) {
    return err as CraftInstallError;
  }
  throw new Error("The install should have failed.");
}

function tmpEntries(home: string): string[] {
  const dir = join(home, ".thinnytt", "artcraft", "tmp");
  return existsSync(dir) ? readdirSync(dir) : [];
}

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "thinnytt-craft-zip-"));
  dirs.push(dir);
  return dir;
}

describe("the extraction of an archive, in TypeScript and without a process", () => {
  test("writes each entry where it names, with its mode, stored or deflated", async () => {
    const dir = tempDir();
    const file = join(dir, "helper.zip");
    const out = join(dir, "out");
    const binary = new Uint8Array(300_000).map((_, index) => (index * 7 + 3) % 251);
    const archive = await realZip([
      { name: `${FOLDER}/`, data: new Uint8Array(), mode: 0o40755 },
      { name: `${FOLDER}/photocraft-cli`, data: binary, mode: 0o100755, deflate: true },
      { name: `${FOLDER}/LICENSE-APACHE`, data: new TextEncoder().encode("Apache License\n"), mode: 0o100644 },
      { name: `${FOLDER}/fonts/nested.txt`, data: new TextEncoder().encode("nested\n"), mode: 0o100644, deflate: true },
    ]);
    writeFileSync(file, archive);
    await extractZip(file, out);
    const helper = join(out, FOLDER, "photocraft-cli");
    expect(new Uint8Array(readFileSync(helper))).toEqual(binary);
    expect(statSync(helper).mode & 0o777).toBe(0o755);
    expect(readFileSync(join(out, FOLDER, "LICENSE-APACHE"), "utf8")).toBe("Apache License\n");
    expect(readFileSync(join(out, FOLDER, "fonts", "nested.txt"), "utf8")).toBe("nested\n");
  });

  test("refuses an entry that escapes, a link, and an encrypted entry, before writing anything", async () => {
    const dir = tempDir();
    const out = join(dir, "out");
    const cases = [
      [{ name: "../escape", mode: 0o100644 }],
      [{ name: "/etc/passwd", mode: 0o100644 }],
      [{ name: "link", mode: 0o120777 }],
    ];
    for (const entries of cases) {
      const file = join(dir, `bad-${entries[0]!.name.replace(/\W/g, "_")}.zip`);
      writeFileSync(file, directoryOnlyZip(entries));
      expect((await failure(extractZip(file, out))).code).toBe("bad_archive");
    }
    expect(existsSync(out)).toBe(false);
  });
});

describe("the installer of a helper", () => {
  test("builds the address from the catalog and names the archive after the app", () => {
    expect(CraftInstaller.assetName("photocraft", "0.24.6")).toBe("photocraft-cli-0.24.6-macos-universal.zip");
    expect(CraftInstaller.assetName("craft-anything", "0.7.0")).toBe("craft-anything-cli-0.7.0-macos-universal.zip");
  });

  test("reads the release, asks the sums and the archive by their number, checks, extracts and moves into place", async () => {
    const rig = makeRig();
    const result = await rig.installer.install(APP, progressTo(rig.phases));
    const helper = join(craftAppsDir(rig.home), "photocraft", FOLDER, "photocraft-cli");
    expect(result).toEqual({ path: helper, version: "0.24.6" });
    // The licences of the helper travel beside its binary.
    expect(existsSync(join(craftAppsDir(rig.home), "photocraft", FOLDER, "LICENSE-APACHE"))).toBe(true);
    expect(rig.urls).toEqual([API, SUMS_ASSET_URL, ARCHIVE_URL, HOP]);
    expect(rig.phases).toEqual(["resolve", "download", "verify", "extract", "check"]);
    expect(rig.installer.installedDir("photocraft")).toBe(join(craftAppsDir(rig.home), "photocraft"));
    expect(rig.installer.installedDir("gridcraft")).toBeNull();
    expect(tmpEntries(rig.home)).toEqual([]);
  });

  test("extracts a real archive itself when no fake is given, and keeps the mode of the helper", async () => {
    const rig = makeRig({
      extract: null,
      archive: await realZip([
        { name: `${FOLDER}/photocraft-cli`, data: new TextEncoder().encode("#!/bin/sh\nexit 0\n"), mode: 0o100755, deflate: true },
        { name: `${FOLDER}/NOTICE`, data: new TextEncoder().encode("NOTICE\n"), mode: 0o100644 },
      ]),
    });
    const result = await rig.installer.install(APP, () => undefined);
    expect(readFileSync(result.path!, "utf8")).toBe("#!/bin/sh\nexit 0\n");
    expect(statSync(result.path!).mode & 0o777).toBe(0o755);
  });

  test("removes the old folder of the app once the new one stands", async () => {
    const rig = makeRig();
    const old = join(craftAppsDir(rig.home), "photocraft", "photocraft-cli-0.1.0-macos-universal");
    mkdirSync(old, { recursive: true });
    writeFileSync(join(old, "photocraft-cli"), "old\n");
    await rig.installer.install(APP, () => undefined);
    expect(readdirSync(join(craftAppsDir(rig.home), "photocraft"))).toEqual([FOLDER]);
  });

  test("refuses a tag or an archive of another shape", async () => {
    const tag = await failure(makeRig({ tag: "nightly-2026-12-26" }).installer.install(APP, () => undefined));
    expect(tag.code).toBe("bad_shape");
    const asset = await failure(makeRig({ assets: () => [{ name: "photocraft-cli-0.24.6-macos.zip" }] }).installer.install(APP, () => undefined));
    expect(asset.code).toBe("no_archive");
  });

  test("refuses an entry of the archive that escapes its folder or is a link, before extracting", async () => {
    const escape = makeRig({ archive: directoryOnlyZip([{ name: "../escape", mode: 0o100644 }]) });
    expect((await failure(escape.installer.install(APP, () => undefined))).code).toBe("bad_archive");
    expect(escape.extracted).toEqual([]);
    expect(tmpEntries(escape.home)).toEqual([]);
    const link = makeRig({ archive: directoryOnlyZip([{ name: "link", mode: 0o120777 }]) });
    expect((await failure(link.installer.install(APP, () => undefined))).code).toBe("bad_archive");
  });

  test("installs nothing without a checksum published, and nothing when one differs", async () => {
    const none = await failure(makeRig({ assets: () => [{ name: ASSET, digest: null }], sums: null }).installer.install(APP, () => undefined));
    expect(none.code).toBe("no_checksum");
    const other = createHash("sha256").update("another archive").digest("hex");
    const rig = makeRig({ sums: `${other}  ${ASSET}\n` });
    const mismatch = await failure(rig.installer.install(APP, progressTo(rig.phases)));
    expect(mismatch.code).toBe("checksum_mismatch");
    expect(existsSync(join(craftAppsDir(rig.home), "photocraft"))).toBe(false);
    expect(rig.extracted).toEqual([]);
    expect(tmpEntries(rig.home)).toEqual([]);
    expect(rig.phases).toEqual(["resolve", "download", "verify"]);
  });

  test("checks the digest of the API beside the sums, and alone when no sums are published", async () => {
    const other = createHash("sha256").update("another archive").digest("hex");
    const disagree = makeRig({ assets: () => [{ name: ASSET, digest: `sha256:${other}` }, { name: "SHA256SUMS.txt", digest: null }] });
    expect((await failure(disagree.installer.install(APP, () => undefined))).code).toBe("checksum_mismatch");

    const alone = makeRig({ assets: (sha) => [{ name: ASSET, digest: `sha256:${sha}` }], sums: null });
    const result = await alone.installer.install(APP, () => undefined);
    expect(result.version).toBe("0.24.6");
    expect(alone.urls).not.toContain(SUMS_ASSET_URL);
  });

  test("refuses a hop to another host, to http, or to an address that is not public", async () => {
    const other = await failure(makeRig({ redirect: "https://evil.example/asset.zip" }).installer.install(APP, () => undefined));
    expect(other.code).toBe("bad_host");
    const plain = await failure(makeRig({ redirect: "http://release-assets.githubusercontent.com/asset.zip" }).installer.install(APP, () => undefined));
    expect(plain.code).toBe("bad_host");
    const privateAddress = await failure(makeRig({ lookup: [{ address: "10.0.0.5", family: 4 }] }).installer.install(APP, () => undefined));
    expect(privateAddress.code).toBe("bad_host");
    const loopback = await failure(makeRig({ lookup: [{ address: "127.0.0.1", family: 4 }] }).installer.install(APP, () => undefined));
    expect(loopback.code).toBe("bad_host");
  });

  test("refuses an archive above its cap, and an install that lasts too long", async () => {
    const big = makeRig({ maxBytes: 16 });
    const tooBig: CraftInstallCode = (await failure(big.installer.install(APP, () => undefined))).code;
    expect(tooBig).toBe("too_big");
    expect(existsSync(join(craftAppsDir(big.home), "photocraft"))).toBe(false);
    expect(tmpEntries(big.home)).toEqual([]);

    const slow = makeRig({ onFetch: (rig) => (rig.clock.now += 6 * 60_000) });
    const tooLong: CraftInstallCode = (await failure(slow.installer.install(APP, () => undefined))).code;
    expect(tooLong).toBe("too_long");
  });

  test("refuses an archive without the helper, and keeps nothing then", async () => {
    const empty = makeRig({ extract: async () => undefined });
    const missing = await failure(empty.installer.install(APP, () => undefined));
    expect(missing.code).toBe("helper_missing");
    expect(existsSync(join(craftAppsDir(empty.home), "photocraft"))).toBe(false);
    expect(tmpEntries(empty.home)).toEqual([]);
  });

  test("refuses another platform: the archive is for macOS alone", async () => {
    const linux = makeRig({ platform: "linux" });
    const refused: CraftInstallCode = (await failure(linux.installer.install(APP, () => undefined))).code;
    expect(refused).toBe("not_macos");
    expect(linux.urls).toEqual([]);
  });

  test("removes the folder it installed and it alone", async () => {
    const rig = makeRig();
    await rig.installer.install(APP, () => undefined);
    const other = join(craftAppsDir(rig.home), "gridcraft", "gridcraft-cli-0.20.0-macos-universal");
    mkdirSync(other, { recursive: true });
    const elsewhere = join(rig.home, "Applications", "PhotoCraft.app");
    mkdirSync(elsewhere, { recursive: true });
    expect(await rig.installer.remove("photocraft")).toBe(true);
    expect(existsSync(join(craftAppsDir(rig.home), "photocraft"))).toBe(false);
    expect(existsSync(other)).toBe(true);
    expect(existsSync(elsewhere)).toBe(true);
    expect(await rig.installer.remove("photocraft")).toBe(false);
    expect(await rig.installer.remove("nope")).toBe(false);
    expect(await rig.installer.remove("../../etc")).toBe(false);
  });
});
