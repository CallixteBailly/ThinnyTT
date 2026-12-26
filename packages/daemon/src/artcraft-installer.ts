/**
 * The installer of a helper of ArtCraft, on a click of the owner alone: the latest release of
 * an app is read on GitHub, its archive for macOS is streamed into a temporary folder, its
 * SHA-256 is checked against the checksums the release publishes, its entries are read before
 * anything is extracted, and the folder of the helper is moved into place beside the others.
 *
 * Every request is https, on four hosts of GitHub alone, its name resolved and refused when it
 * lands on a private, loopback or reserved address; each hop of a redirect goes through the
 * same checks before it is asked. An address is built from the catalog and from an integer of
 * the answer (the number of an asset), never from a word of it. Without a checksum published,
 * nothing is installed. The archive is extracted here, entry by entry, without a process and
 * without a shell, and nothing of it is ever run by the installer: the handshake of the
 * service, right after, says whether the helper starts.
 */
import { createHash } from "node:crypto";
import {
  chmodSync,
  closeSync,
  fstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { type CraftApp, type CraftInstallCode, type CraftInstallProgress } from "@thinnytt/shared";
import { craftAppsDir, craftInstallRoot } from "./artcraft";
import { assertPublicHostName, lookupHost, type HostLookup } from "./public-host";

/** The largest archive accepted: the helpers go from 10 MB to 177 MB today. */
export const CRAFT_ARCHIVE_MAX_BYTES = 512 * 1024 * 1024;
/** The longest install: a start that stalls never holds the daemon. */
export const CRAFT_INSTALL_MAX_MS = 10 * 60_000;
/** The hosts a request of the installer may reach, and no other. */
export const CRAFT_INSTALL_HOSTS: readonly string[] = [
  "api.github.com",
  "github.com",
  "release-assets.githubusercontent.com",
  "objects.githubusercontent.com",
];

const HOPS_MAX = 6;
const METADATA_TIMEOUT_MS = 60_000;
const METADATA_MAX_CHARS = 4 * 1024 * 1024;
const DIRECTORY_MAX_BYTES = 32 * 1024 * 1024;
const ENTRIES_MAX = 20_000;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const API_HEADERS = {
  Accept: "application/vnd.github+json",
  "User-Agent": "thinnytt",
  "X-GitHub-Api-Version": "2022-11-28",
};
/** The headers of a download: the API hands an asset over, or says where it stands. */
const ASSET_HEADERS = { ...API_HEADERS, Accept: "application/octet-stream" };
/** A tag of release: `0.24.6`, `v0.24.6`, `0.24.6-rc.1`. Anything else is refused. */
const TAG_SHAPE = /^v?\d+\.\d+\.\d+(?:[-.][0-9A-Za-z.]+)?$/;
/** A line of SHA256SUMS.txt: the sum, spaces, the name of the asset. */
const SUM_LINE = /^([0-9A-Za-z]+)\s+\*?(.+?)\s*$/;
const SHA_SHAPE = /^[0-9a-f]{64}$/;
const ID_SHAPE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SUMS_ASSET = "SHA256SUMS.txt";
const FILE_TYPE_MASK = 0o170000;
const SYMLINK_TYPE = 0o120000;
const LOCAL_HEADER_SIGNATURE = 0x04034b50;
const CENTRAL_HEADER_SIGNATURE = 0x02014b50;
const END_SIGNATURE = 0x06054b50;
const ZIP64_MARKER = 0xffffffff;
const CHUNK_BYTES = 256 * 1024;
const OUTPUT_TOTAL_MAX_BYTES = 4 * 1024 * 1024 * 1024;

type Phase = Extract<CraftInstallProgress, { received: number }>["phase"];

/** How the installer asks the network: an address already validated, and nothing else. */
export type CraftFetch = (input: string, init?: RequestInit) => Promise<Response>;

export class CraftInstallError extends Error {
  constructor(
    readonly code: CraftInstallCode,
    message: string,
  ) {
    super(message);
    this.name = "CraftInstallError";
  }
}

export interface CraftInstallerOptions {
  home: string;
  platform?: string;
  fetch?: CraftFetch;
  dnsLookup?: HostLookup;
  /** Extracts a zip into a folder: `extractZip`, or a fake in a test. */
  extract?: (zip: string, dir: string) => Promise<void>;
  now?: () => number;
  /** The cap of the archive in bytes: the constant, lower in a test. */
  maxBytes?: number;
}

/** One entry of the central directory of a zip. */
export interface ZipEntry {
  name: string;
  mode: number;
  /** 0 for a stored entry, 8 for one deflated. */
  method: number;
  flags: number;
  compressedSize: number;
  size: number;
  /** Where its local header stands in the archive. */
  offset: number;
}

interface Release {
  tag: string;
  version: string;
  /** The name of the archive, as each release publishes it. */
  name: string;
  /** The number GitHub gives to the archive and to the checksums: what enters an address. */
  archiveId: number;
  sumsId: number | null;
  /** The SHA-256 the API gives for the archive, or null when it gives none. */
  digest: string | null;
}

function badHost(message: string): CraftInstallError {
  return new CraftInstallError("bad_host", message);
}

function badArchive(message: string): CraftInstallError {
  return new CraftInstallError("bad_archive", message);
}

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * An address the installer may ask: https, no identifier, the port 443 alone, a host of GitHub
 * among four, a path without `..`. Each hop of a redirect passes here before it is asked.
 */
export function releaseUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw badHost("The address of the release is not an address.");
  }
  if (parsed.protocol !== "https:") throw badHost("A release of ArtCraft is reached over https alone.");
  if (parsed.username || parsed.password) throw badHost("An address of a release holds no identifier.");
  if (parsed.port && parsed.port !== "443") throw badHost("A release of ArtCraft is reached on the port 443 alone.");
  if (!CRAFT_INSTALL_HOSTS.includes(parsed.hostname.toLowerCase())) {
    throw badHost(`Refused: "${parsed.hostname}" is not a host of GitHub.`);
  }
  if (/(?:\.\.|%2e|\\)/i.test(parsed.pathname)) throw badHost("Invalid path of release.");
  return parsed;
}

/**
 * Sends a request to an address of the release and follows its hops: each address is
 * validated, its host resolved and refused unless it is public, and the request is made
 * right after, so the answer of the name server is trusted for that time only.
 */
async function fetchRelease(
  rawUrl: string,
  fetchImpl: CraftFetch,
  dnsLookup: HostLookup,
  now: () => number,
  timeoutMs: number,
  headers: Record<string, string>,
): Promise<Response> {
  let url = releaseUrl(rawUrl).toString();
  for (let hops = 0; ; hops += 1) {
    if (hops > HOPS_MAX) throw badHost("GitHub sent more redirects than ThinnyTT follows.");
    try {
      await assertPublicHostName(new URL(url).hostname, "the release of ArtCraft", dnsLookup, now);
    } catch (err) {
      throw badHost(reason(err));
    }
    const answer = await fetchImpl(url, { headers, redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
    if (!REDIRECTS.has(answer.status)) return answer;
    const location = answer.headers.get("location");
    await answer.body?.cancel();
    if (!location) throw new CraftInstallError("download_failed", "GitHub sent a redirect without an address.");
    url = releaseUrl(new URL(location, url).toString()).toString();
  }
}

/** Reads a part of an open file into a fresh buffer. */
function readPart(fd: number, offset: number, length: number): Buffer {
  const buffer = Buffer.alloc(length);
  const read = readSync(fd, buffer, 0, length, offset);
  if (read !== length) throw badArchive("The archive ended before its directory.");
  return buffer;
}

/** The entries of a zip, read from its central directory alone, before anything is extracted. */
export function readZipEntries(file: string): ZipEntry[] {
  const fd = openSync(file, "r");
  try {
    const size = fstatSync(fd).size;
    const tailLength = Math.min(size, 22 + 65_535);
    if (tailLength < 22) throw badArchive("The archive is not a zip: it is too short.");
    const tail = readPart(fd, size - tailLength, tailLength);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i -= 1) {
      if (tail.readUInt32LE(i) === END_SIGNATURE) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw badArchive("The archive is not a zip: it has no directory.");
    const count = tail.readUInt16LE(eocd + 10);
    const directoryOffset = tail.readUInt32LE(eocd + 16);
    if (count === 0 || count > ENTRIES_MAX || directoryOffset >= size) throw badArchive("The archive has no directory where it says.");
    const length = Math.min(size - directoryOffset, DIRECTORY_MAX_BYTES);
    const body = readPart(fd, directoryOffset, length);
    const entries: ZipEntry[] = [];
    let position = 0;
    for (let index = 0; index < count; index += 1) {
      if (position + 46 > length || body.readUInt32LE(position) !== CENTRAL_HEADER_SIGNATURE) throw badArchive("The directory of the archive is broken.");
      const nameLength = body.readUInt16LE(position + 28);
      const extraLength = body.readUInt16LE(position + 30);
      const commentLength = body.readUInt16LE(position + 32);
      if (position + 46 + nameLength > length) throw badArchive("The directory of the archive is broken.");
      entries.push({
        name: body.subarray(position + 46, position + 46 + nameLength).toString("utf8"),
        mode: (body.readUInt32LE(position + 38) >>> 16) & 0xffff,
        method: body.readUInt16LE(position + 10),
        flags: body.readUInt16LE(position + 8),
        compressedSize: body.readUInt32LE(position + 20),
        size: body.readUInt32LE(position + 24),
        offset: body.readUInt32LE(position + 42),
      });
      position += 46 + nameLength + extraLength + commentLength;
    }
    return entries;
  } finally {
    closeSync(fd);
  }
}

/** Refuses an entry that would land outside the folder of extraction, a link, an encrypted or an oversized entry. */
function checkEntries(entries: readonly ZipEntry[]): void {
  for (const entry of entries) {
    const name = entry.name.replace(/\/$/, "");
    if (entry.name.startsWith("/") || entry.name.includes("\\") || entry.name.includes("\0") || name.split("/").some((part) => part === "..")) {
      throw badArchive(`The archive holds an entry outside its folder: "${entry.name.slice(0, 120)}". Nothing is extracted.`);
    }
    if ((entry.mode & FILE_TYPE_MASK) === SYMLINK_TYPE) {
      throw badArchive(`The archive holds a link ("${entry.name.slice(0, 120)}"): the helpers publish none, so nothing is extracted.`);
    }
    if ((entry.flags & 0x1) !== 0 || (entry.method !== 0 && entry.method !== 8)) {
      throw badArchive(`The archive holds an entry ThinnyTT cannot read ("${entry.name.slice(0, 120)}"): nothing is extracted.`);
    }
    if (entry.compressedSize === ZIP64_MARKER || entry.size === ZIP64_MARKER || entry.offset === ZIP64_MARKER) {
      throw badArchive("The archive holds an entry too large for ThinnyTT to read: nothing is extracted.");
    }
  }
}

/** The bytes of one entry as the inflater gives them: stored ones as they are, deflated ones inflated. */
async function* entryBytes(fd: number, entry: ZipEntry): AsyncGenerator<Uint8Array> {
  let position = entry.offset;
  let remaining = entry.compressedSize;
  if (entry.method === 0) {
    while (remaining > 0) {
      const buffer = new Uint8Array(Math.min(CHUNK_BYTES, remaining));
      const read = readSync(fd, buffer, 0, buffer.length, position);
      if (read <= 0) throw badArchive("The archive ended before the end of an entry.");
      position += read;
      remaining -= read;
      yield read === buffer.length ? buffer : buffer.subarray(0, read);
    }
    return;
  }
  const source = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (remaining <= 0) {
        controller.close();
        return;
      }
      const buffer = new Uint8Array(Math.min(CHUNK_BYTES, remaining));
      const read = readSync(fd, buffer, 0, buffer.length, position);
      if (read <= 0) {
        controller.error(badArchive("The archive ended before the end of an entry."));
        return;
      }
      position += read;
      remaining -= read;
      controller.enqueue(read === buffer.length ? buffer : buffer.slice(0, read));
    },
  });
  // The inflater takes bytes and gives bytes: the types of the platform declare it wider.
  const inflater = new DecompressionStream("deflate-raw") as unknown as ReadableWritablePair<Uint8Array, Uint8Array>;
  for await (const chunk of source.pipeThrough(inflater)) {
    yield chunk;
  }
}

/**
 * Extracts a zip into a folder, entry by entry, in TypeScript and without a process: the
 * directory is read first, every entry is checked, then each one is written where it names,
 * with the mode it carries. An entry that inflates past the size it declares stops all.
 */
export async function extractZip(file: string, dir: string): Promise<void> {
  const entries = readZipEntries(file);
  checkEntries(entries);
  mkdirSync(dir, { recursive: true });
  const fd = openSync(file, "r");
  try {
    let total = 0;
    for (const entry of entries) {
      const target = join(dir, ...entry.name.replace(/\/$/, "").split("/").filter((part) => part.length > 0));
      if (entry.name.endsWith("/")) {
        mkdirSync(target, { recursive: true });
        continue;
      }
      mkdirSync(dirname(target), { recursive: true });
      // The local header is skipped: its name and its extra field are read where they stand.
      const header = readPart(fd, entry.offset, 30);
      if (header.readUInt32LE(0) !== LOCAL_HEADER_SIGNATURE) throw badArchive(`The entry "${entry.name.slice(0, 120)}" has no header where it says.`);
      const dataOffset = entry.offset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
      const out = openSync(target, "w");
      let written = 0;
      try {
        for await (const chunk of entryBytes(fd, { ...entry, offset: dataOffset })) {
          written += chunk.byteLength;
          total += chunk.byteLength;
          if (written > entry.size || total > OUTPUT_TOTAL_MAX_BYTES) {
            throw badArchive(`The entry "${entry.name.slice(0, 120)}" is larger than it says: nothing is kept.`);
          }
          writeSync(out, chunk);
        }
      } finally {
        closeSync(out);
      }
      if (written !== entry.size) throw badArchive(`The entry "${entry.name.slice(0, 120)}" is shorter than it says: nothing is kept.`);
      const mode = entry.mode & 0o777;
      if (mode !== 0) chmodSync(target, mode);
    }
  } finally {
    closeSync(fd);
  }
}

/** The helper inside what was extracted: the binary of the app in one folder, at the first level. */
function helperIn(app: CraftApp, extracted: string): string | null {
  let entries: string[];
  try {
    entries = readdirSync(extracted).sort();
  } catch {
    return null;
  }
  for (const entry of entries) {
    const candidate = join(extracted, entry, `${app.id}-cli`);
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // Not this one.
    }
  }
  return null;
}

/** The number GitHub gives an asset, when it is a whole positive number. */
function assetIdOf(asset: Record<string, unknown>): number | null {
  const id = asset.id;
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? id : null;
}

export class CraftInstaller {
  private readonly home: string;
  private readonly platform: string;
  private readonly fetchImpl: CraftFetch;
  private readonly dnsLookup: HostLookup;
  private readonly extract: (zip: string, dir: string) => Promise<void>;
  private readonly now: () => number;
  private readonly maxBytes: number;

  constructor(options: CraftInstallerOptions) {
    this.home = options.home;
    this.platform = options.platform ?? process.platform;
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.dnsLookup = options.dnsLookup ?? lookupHost;
    this.extract = options.extract ?? extractZip;
    this.now = options.now ?? Date.now;
    this.maxBytes = options.maxBytes ?? CRAFT_ARCHIVE_MAX_BYTES;
  }

  /** The name of the archive of a helper, as each release publishes it. */
  static assetName(id: string, version: string): string {
    return `${id}-cli-${version}-macos-universal.zip`;
  }

  /** The folder ThinnyTT installed for an app, when it stands. */
  installedDir(id: string): string | null {
    if (!ID_SHAPE.test(id)) return null;
    const dir = join(craftAppsDir(this.home), id);
    try {
      return statSync(dir).isDirectory() ? dir : null;
    } catch {
      return null;
    }
  }

  /** Removes the folder ThinnyTT installed for an app, and that one. False when nothing stood. */
  async remove(id: string): Promise<boolean> {
    const dir = this.installedDir(id);
    if (!dir) return false;
    rmSync(dir, { recursive: true, force: true });
    return true;
  }

  /**
   * Installs the helper of an app: reads its latest release, checks its archive, extracts it
   * and moves it into place. The progress is told as it goes. On any failure nothing is left
   * behind, and nothing is replaced. The version is the one of the release.
   */
  async install(
    app: CraftApp,
    onProgress: (progress: CraftInstallProgress) => void = () => undefined,
  ): Promise<{ path: string; version: string | null }> {
    if (this.platform !== "darwin") {
      throw new CraftInstallError(
        "not_macos",
        `The helper of ${app.name} is installed here on macOS alone: on another system, install it by hand and give its path.`,
      );
    }
    const startedAt = this.now();
    const report = (phase: Phase, received: number, total: number | null): void => onProgress({ phase, received, total });
    report("resolve", 0, null);
    const tmpRoot = join(craftInstallRoot(this.home), "tmp");
    try {
      mkdirSync(tmpRoot, { recursive: true });
      const work = mkdtempSync(join(tmpRoot, `${app.id}-`));
      try {
        const release = await this.releaseOf(app);
        const expected = await this.checksumsOf(app, release);
        const zip = join(work, release.name);
        report("download", 0, null);
        const { digest, total } = await this.download(app, release, zip, startedAt, report);
        const bytes = total ?? 0;
        report("verify", bytes, total);
        // Every checksum the release publishes must name the archive as it came.
        if (!expected.every((checksum) => checksum === digest)) {
          throw new CraftInstallError(
            "checksum_mismatch",
            `The archive of ${app.name} ${release.tag} does not match the checksum its release publishes: nothing is installed.`,
          );
        }
        report("extract", bytes, total);
        // The directory is read before anything is extracted, whatever extracts.
        checkEntries(readZipEntries(zip));
        const extracted = join(work, "extracted");
        await this.extract(zip, extracted);
        const helper = helperIn(app, extracted);
        if (!helper) {
          throw new CraftInstallError("helper_missing", `The archive of ${app.name} ${release.tag} holds no ${app.id}-cli: nothing is installed.`);
        }
        report("check", bytes, total);
        // The new folder stands in staging before the old one goes: the helper keeps its own
        // folder, the one the release names, inside the folder of the app.
        const folder = basename(dirname(helper));
        const staged = join(work, "staged");
        mkdirSync(staged);
        renameSync(dirname(helper), join(staged, folder));
        const appDir = join(craftAppsDir(this.home), app.id);
        mkdirSync(dirname(appDir), { recursive: true });
        rmSync(appDir, { recursive: true, force: true });
        renameSync(staged, appDir);
        return { path: join(appDir, folder, `${app.id}-cli`), version: release.version };
      } finally {
        rmSync(work, { recursive: true, force: true });
      }
    } catch (err) {
      if (err instanceof CraftInstallError) throw err;
      if (err instanceof Error && /abort|timed? ?out/i.test(err.message)) {
        throw new CraftInstallError(
          "too_long",
          `The install of ${app.name} lasted more than ${Math.round(CRAFT_INSTALL_MAX_MS / 60_000)} minutes: nothing is installed.`,
        );
      }
      throw new CraftInstallError("download_failed", `The release of ${app.name} could not be read or fetched: ${reason(err).slice(0, 300)}`);
    }
  }

  /** The address of an asset of the app on the API: the repository of the catalog and a number, and nothing else. */
  private assetAddress(app: CraftApp, assetId: number): string {
    return `https://api.github.com/repos/storytold/${app.repo}/releases/assets/${assetId}`;
  }

  /** Reads the latest release of an app: its tag, its archive and the numbers of its assets. */
  private async releaseOf(app: CraftApp): Promise<Release> {
    const response = await fetchRelease(
      `https://api.github.com/repos/storytold/${app.repo}/releases/latest`,
      this.fetchImpl,
      this.dnsLookup,
      this.now,
      METADATA_TIMEOUT_MS,
      API_HEADERS,
    );
    if (!response.ok) {
      throw new CraftInstallError("download_failed", `GitHub answered ${response.status} for the latest release of ${app.name}.`);
    }
    const text = await this.textOf(response);
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new CraftInstallError("download_failed", `GitHub answered something else than a release for ${app.name}.`);
    }
    const record = json && typeof json === "object" && !Array.isArray(json) ? (json as Record<string, unknown>) : {};
    const tag = typeof record.tag_name === "string" ? record.tag_name : "";
    // The tag names the archive and its version: refused unless it is a version.
    if (!TAG_SHAPE.test(tag)) {
      throw new CraftInstallError("bad_shape", `The tag "${tag.slice(0, 60)}" of the latest release of ${app.name} is not a version.`);
    }
    const version = tag.replace(/^v/, "");
    const name = CraftInstaller.assetName(app.id, version);
    const assets = Array.isArray(record.assets)
      ? record.assets.filter((asset): asset is Record<string, unknown> => !!asset && typeof asset === "object" && !Array.isArray(asset))
      : [];
    const asset = assets.find((candidate) => candidate.name === name);
    const archiveId = asset ? assetIdOf(asset) : null;
    if (!asset || archiveId === null) {
      throw new CraftInstallError("no_archive", `The latest release of ${app.name} (${tag}) publishes no ${name} for macOS.`);
    }
    const sums = assets.find((candidate) => candidate.name === SUMS_ASSET);
    const digest = typeof asset.digest === "string" && asset.digest.startsWith("sha256:") ? asset.digest.slice(7).toLowerCase() : null;
    return { tag, version, name, archiveId, sumsId: sums ? assetIdOf(sums) : null, digest };
  }

  /** The checksums the release publishes for its archive: those of SHA256SUMS.txt and the digest of the API. */
  private async checksumsOf(app: CraftApp, release: Release): Promise<string[]> {
    const expected: string[] = [];
    if (release.sumsId !== null) {
      const response = await fetchRelease(
        this.assetAddress(app, release.sumsId),
        this.fetchImpl,
        this.dnsLookup,
        this.now,
        METADATA_TIMEOUT_MS,
        ASSET_HEADERS,
      );
      if (!response.ok) {
        throw new CraftInstallError("download_failed", `GitHub answered ${response.status} for the checksums of ${app.name} ${release.tag}.`);
      }
      for (const line of (await this.textOf(response)).split("\n")) {
        // One line of the file: the sum, then the name of the asset it checks.
        const match = line.trim().match(SUM_LINE);
        if (!match || match[2] !== release.name) continue;
        if (!SHA_SHAPE.test(match[1].toLowerCase())) {
          throw new CraftInstallError("no_checksum", `The checksums of ${app.name} ${release.tag} name its archive with no SHA-256: nothing is installed.`);
        }
        expected.push(match[1].toLowerCase());
      }
    }
    if (release.digest) expected.push(release.digest);
    if (expected.length === 0) {
      throw new CraftInstallError("no_checksum", `The release ${release.tag} of ${app.name} publishes no checksum for its archive: nothing is installed.`);
    }
    return [...new Set(expected)];
  }

  /** Streams the archive of a release into a file, hashes it as it comes, and refuses it above the cap or past the time. */
  private async download(
    app: CraftApp,
    release: Release,
    file: string,
    startedAt: number,
    report: (phase: Phase, received: number, total: number | null) => void,
  ): Promise<{ digest: string; total: number | null }> {
    const response = await fetchRelease(
      this.assetAddress(app, release.archiveId),
      this.fetchImpl,
      this.dnsLookup,
      this.now,
      CRAFT_INSTALL_MAX_MS,
      ASSET_HEADERS,
    );
    if (!response.ok || !response.body) {
      throw new CraftInstallError("download_failed", `GitHub answered ${response.status} for the archive.`);
    }
    const declared = Number(response.headers.get("content-length"));
    const total = Number.isFinite(declared) && declared > 0 ? declared : null;
    if (total !== null && total > this.maxBytes) {
      await response.body.cancel();
      throw new CraftInstallError("too_big", `The archive is larger than ${Math.round(this.maxBytes / (1024 * 1024))} MB: nothing is installed.`);
    }
    const hash = createHash("sha256");
    const fd = openSync(file, "w");
    let received = 0;
    try {
      const reader = response.body.getReader();
      for (;;) {
        if (this.now() - startedAt > CRAFT_INSTALL_MAX_MS) {
          await reader.cancel().catch(() => undefined);
          throw new CraftInstallError(
            "too_long",
            `The install lasted more than ${Math.round(CRAFT_INSTALL_MAX_MS / 60_000)} minutes: nothing is installed.`,
          );
        }
        const { done, value } = await reader.read();
        if (done) break;
        received += value.byteLength;
        if (received > this.maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new CraftInstallError("too_big", `The archive is larger than ${Math.round(this.maxBytes / (1024 * 1024))} MB: nothing is installed.`);
        }
        hash.update(value);
        writeSync(fd, value);
        report("download", received, total);
      }
    } finally {
      closeSync(fd);
    }
    if (total !== null && received !== total) {
      throw new CraftInstallError("download_failed", "The archive ended before its last byte: nothing is installed.");
    }
    return { digest: hash.digest("hex"), total };
  }

  /** The text of an answer, refused above a size no release of metadata reaches. */
  private async textOf(response: Response): Promise<string> {
    const text = await response.text();
    if (text.length > METADATA_MAX_CHARS) throw new CraftInstallError("download_failed", "The answer of GitHub is larger than any release of metadata.");
    return text;
  }
}
