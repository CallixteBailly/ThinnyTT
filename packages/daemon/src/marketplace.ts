import { lstatSync, mkdirSync, mkdtempSync, readlinkSync, realpathSync, renameSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { MarketplacePlugin, MarketplacePluginSource, MarketplaceSkillResult } from "@thinnytt/shared";
import { isCredentialName, readFrontMatter } from "./harness-inventory";
import { MARKETPLACE_SCRIPT_SUFFIXES } from "./marketplace-scan";

export const MARKETPLACE_TIMEOUT_MS = 15_000;
export const MARKETPLACE_REDIRECTS_MAX = 2;
export const MARKETPLACE_JSON_MAX = 2 * 1024 * 1024;
export const MARKETPLACE_FILE_MAX = 2 * 1024 * 1024;
export const MARKETPLACE_TOTAL_MAX = 10 * 1024 * 1024;
export const MARKETPLACE_RESULTS_MAX = 20;
export type FetchImpl = (input: string, init?: RequestInit) => Promise<Response>;

export const MARKETPLACE_HOSTS: ReadonlySet<string> = new Set([
  "skills.sh",
  "api.github.com",
  "raw.githubusercontent.com",
]);

/** True for a host that is an address literal or a name of the machine: never a marketplace host. */
function isLocalHost(host: string): boolean {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true;
  const name = host.replace(/\.$/, "");
  return name.includes(":") || !name.includes(".") || /\.(?:localhost|local|internal|home|lan)$/.test(name);
}

/** A URL asked by the marketplace: https, a host of the list, no identifier, no port, no `..`. */
export function validateMarketplaceUrl(rawUrl: string, allowed: ReadonlySet<string> = MARKETPLACE_HOSTS): URL {
  if (/(?:\.\.|%2e|\\)/i.test(rawUrl.split(/[?#]/, 1)[0] ?? "")) throw new Error("Invalid marketplace path");
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid marketplace address");
  }
  if (parsed.protocol !== "https:") throw new Error("Only https is allowed on the marketplace");
  if (parsed.username || parsed.password) throw new Error("A marketplace address holds no identifier");
  const host = parsed.hostname.toLowerCase();
  if (!allowed.has(host) || isLocalHost(host)) throw new Error(`The host "${host}" is not allowed on the marketplace`);
  if (parsed.port && parsed.port !== "443") throw new Error("Only the port 443 is allowed on the marketplace");
  if (parsed.pathname.includes("..")) throw new Error("Invalid marketplace path");
  return parsed;
}

/** The bytes of one call: the redirects followed inside the host alone, at most two. */
async function fetchMarketplaceBytes(
  rawUrl: string,
  fetchImpl: FetchImpl,
  allowed: ReadonlySet<string>,
  maxBytes: number,
): Promise<Uint8Array> {
  let url = validateMarketplaceUrl(rawUrl, allowed).toString();
  for (let hops = 0; ; hops++) {
    if (hops > MARKETPLACE_REDIRECTS_MAX) throw new Error("Too many redirects on the marketplace");
    const answer = await fetchImpl(url, { redirect: "manual", signal: AbortSignal.timeout(MARKETPLACE_TIMEOUT_MS) });
    if (answer.status >= 300 && answer.status < 400) {
      const location = answer.headers.get("location");
      if (!location) throw new Error("A redirect of the marketplace names no place");
      if (/(?:\.\.|%2e|\\)/i.test(location.split(/[?#]/, 1)[0] ?? "")) throw new Error("Invalid marketplace path");
      await answer.body?.cancel();
      const resolved = new URL(location, url);
      if (resolved.origin !== new URL(url).origin) throw new Error("A redirect left the host of the marketplace");
      url = validateMarketplaceUrl(resolved.toString(), allowed).toString();
      continue;
    }
    if (!answer.ok) {
      await answer.body?.cancel();
      throw new Error(`The marketplace answered ${answer.status}`);
    }
    const declared = Number(answer.headers.get("content-length") ?? "0");
    if (Number.isFinite(declared) && declared > maxBytes) {
      await answer.body?.cancel();
      throw new Error("The answer is beyond the size allowed");
    }
    const reader = answer.body?.getReader();
    if (!reader) return new Uint8Array();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > maxBytes) throw new Error("The answer is beyond the size allowed");
        chunks.push(value);
      }
    } finally {
      await reader.cancel();
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return bytes;
  }
}
const REPO_SHAPE = /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function ownerRepoOf(source: string): { owner: string; repo: string } | null {
  if (!REPO_SHAPE.test(source) || source.includes("..") || source.length > 200) return null;
  const [owner, repo] = source.split("/");
  return { owner: owner!, repo: repo!.replace(/\.git$/, "") };
}

/** A name of skill that can name a folder and a link: not empty, no separator, not a dot of path. */
export function storeSkillName(name: string): string | null {
  const held = name.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(held)) return null;
  return held;
}

/** The path of a file of the store, from a relative path read on the network: null when it leaves the folder. */
export function storePathUnder(root: string, relative: string): string | null {
  const clean = relative;
  if (/[\\:\x00-\x1f]/.test(clean)) return null;
  if (clean === "" || clean.startsWith("/") || clean.includes("\0")) return null;
  const parts = clean.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return null;
  return join(root, ...parts);
}

/** Writes the files of a download into a folder of a store that does not exist yet; null when the
 * folder is held already (déjà présent) or one name cannot name a file. Every name is checked
 * before the first byte is written, so a refusal leaves no half folder behind. */
export function writeStoreFolder(
  target: string,
  files: ReadonlyArray<{ path: string; bytes: Uint8Array }>,
): string[] | null {
  const paths = new Set(files.map((file) => file.path.toLowerCase()));
  if (paths.size !== files.length || files.some((file) => !storePathUnder(target, file.path) ||
    file.path.split("/").slice(1).some((_, index) =>
      paths.has(file.path.split("/").slice(0, index + 1).join("/").toLowerCase())))) return null;
  const parent = dirname(target);
  ensureDirectory(parent);
  const stage = mkdtempSync(join(parent, ".marketplace-"));
  try {
    for (const file of files) {
      const destination = join(stage, file.path);
      mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
      writeFileSync(destination, file.bytes, { flag: "wx", mode: 0o600 });
    }
    try {
      // Reserve the name without replacing an existing entry, then publish the complete folder.
      mkdirSync(target, { mode: 0o700 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") return null;
      throw error;
    }
    try {
      renameSync(stage, target);
    } catch (error) {
      rmdirSync(target);
      throw error;
    }
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
  return files.map((file) => file.path).sort();
}

/** The link of a skill of the store in the folder skills of a tool; a name held that does not
 * point at the store is never replaced. */
export function linkSkillTo(linkPath: string, storePath: string): "linked" | "held" | "already" {
  try {
    ensureDirectory(dirname(linkPath));
    symlinkSync(storePath, linkPath);
    return "linked";
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      try {
        return readlinkSync(linkPath) === storePath ? "already" : "held";
      } catch {
        return "held";
      }
    }
    if (error instanceof Error && error.message === "Marketplace directory is not a real directory") return "held";
    throw error;
  }
}

/** Remove only an owned link in its original tool directory. */
export function unlinkSkillFrom(linkPath: string, storePath: string): "removed" | "kept" | "absent" {
  try {
    const parent = dirname(linkPath);
    if (realpathSync(parent) !== parent || readlinkSync(linkPath) !== storePath) return "kept";
    rmSync(linkPath, { force: true });
    return "removed";
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return "absent";
    if (code === "EINVAL") return "kept";
    throw error;
  }
}

export function ensureDirectory(path: string): void {
  const full = resolve(path);
  try {
    const stat = lstatSync(full);
    if (!stat.isDirectory() || realpathSync(full) !== full) throw new Error("Marketplace directory is not a real directory");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    ensureDirectory(dirname(full));
    mkdirSync(full, { mode: 0o700 });
  }
}

export const SKILL_LINK_TOOLS = ["claude", "zcode", "hermes"] as const;
export type SkillLinkTool = (typeof SKILL_LINK_TOOLS)[number];
export const isSkillLinkTool = (value: string): value is SkillLinkTool => SKILL_LINK_TOOLS.some((tool) => tool === value);
export const skillsFolderOf = (tool: SkillLinkTool, home: string) => join(home, `.${tool}`, "skills");
export const skillsStoreDir = (home: string) => join(home, ".thinnytt", "skills");
export const pluginsStoreDir = (home: string) => join(home, ".thinnytt", "plugins");
export const marketplaceTmpDir = (home: string) => join(home, ".thinnytt", "tmp", "marketplace");

export function ensureStoreMarker(storeDir: string): void {
  ensureDirectory(storeDir);
  try {
    writeFileSync(join(storeDir, "SOURCE.json"), JSON.stringify({
      id: "user", name: "Installées", repository: "https://skills.sh", license: "unknown",
    }), { flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export const stringValue = (value: unknown) => typeof value === "string" ? value : "";

export async function fetchMarketplaceJson(rawUrl: string, fetchImpl: FetchImpl, allowed = MARKETPLACE_HOSTS): Promise<unknown> {
  const bytes = await fetchMarketplaceBytes(rawUrl, fetchImpl, allowed, MARKETPLACE_JSON_MAX);
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error("Invalid marketplace JSON");
  }
}

function repoPath(source: string): string {
  const repo = ownerRepoOf(source);
  if (!repo) throw new Error("Expected a GitHub owner/repo");
  return `${repo.owner}/${repo.repo}`;
}

function checkedCommit(commit: string): string {
  if (!/^[0-9a-f]{6,40}$/.test(commit)) throw new Error("Invalid marketplace commit");
  return commit;
}

export async function headCommitOf(source: string, fetchImpl: FetchImpl): Promise<string> {
  const repo = repoPath(source);
  const base = `https://api.github.com/repos/${repo}`;
  const meta = asRecord(await fetchMarketplaceJson(base, fetchImpl));
  const branch = encodeURIComponent(stringValue(meta.default_branch) || "main");
  return checkedCommit(stringValue(asRecord(await fetchMarketplaceJson(`${base}/commits/${branch}`, fetchImpl)).sha));
}

export async function treeOf(source: string, commit: string, fetchImpl: FetchImpl) {
  const repo = repoPath(source);
  const body = asRecord(await fetchMarketplaceJson(
    `https://api.github.com/repos/${repo}/git/trees/${checkedCommit(commit)}?recursive=1`, fetchImpl,
  ));
  if (body.truncated || !Array.isArray(body.tree)) throw new Error("The marketplace tree is incomplete");
  return body.tree.map(asRecord).filter((entry) => entry.type === "blob" && entry.mode !== "120000").map((entry) => {
    const path = stringValue(entry.path);
    if (!storePathUnder("/", path) || !Number.isSafeInteger(entry.size) || Number(entry.size) < 0) {
      throw new Error("Invalid marketplace tree entry");
    }
    return { path, size: Number(entry.size) };
  });
}

async function rawFile(source: string, commit: string, path: string, fetchImpl: FetchImpl): Promise<Uint8Array> {
  if (!storePathUnder("/", path)) throw new Error("Invalid marketplace file path");
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  return await fetchMarketplaceBytes(
    `https://raw.githubusercontent.com/${repoPath(source)}/${checkedCommit(commit)}/${encoded}`,
    fetchImpl, MARKETPLACE_HOSTS, MARKETPLACE_FILE_MAX,
  );
}

export interface MarketplaceDownload {
  source: string;
  commit: string;
  root: string;
  files: Array<{ path: string; bytes: Uint8Array }>;
}

export async function downloadUnder(
  source: string, commit: string, root: string, fetchImpl: FetchImpl,
  tree?: Awaited<ReturnType<typeof treeOf>>,
): Promise<MarketplaceDownload> {
  const entries = (tree ?? await treeOf(source, commit, fetchImpl)).filter(({ path }) =>
    (!root || path.startsWith(`${root}/`)) && !path.split("/").some(isCredentialName));
  if (!entries.length) throw new Error("No marketplace files found");
  if (entries.length > 2000 || entries.some(({ size }) => size > MARKETPLACE_FILE_MAX) ||
    entries.reduce((sum, { size }) => sum + size, 0) > MARKETPLACE_TOTAL_MAX) throw new Error("Marketplace download exceeds its limits");
  const files: MarketplaceDownload["files"] = [];
  let size = 0;
  for (const { path } of entries) {
    const bytes = await rawFile(source, commit, path, fetchImpl);
    size += bytes.length;
    if (size > MARKETPLACE_TOTAL_MAX) throw new Error("Marketplace download exceeds its limits");
    if (MARKETPLACE_SCRIPT_SUFFIXES.some((suffix) => path.toLowerCase().endsWith(suffix)) && bytes.includes(0)) {
      throw new Error("Marketplace scripts must be text");
    }
    files.push({ path, bytes });
  }
  return { source, commit, root, files };
}

export async function downloadSkill(source: string, name: string, path: string | undefined, pin: string | undefined, fetchImpl: FetchImpl) {
  const commit = pin ?? await headCommitOf(source, fetchImpl);
  const tree = await treeOf(source, commit, fetchImpl);
  if (path === undefined) {
    const candidates = tree.filter((entry) => basename(entry.path) === "SKILL.md").map(({ path }) => path).sort();
    const matches = (value: string) => value.toLowerCase() === name.toLowerCase();
    let match = candidates.find((candidate) => matches(basename(dirname(candidate))));
    if (!match) {
      for (const candidate of candidates.slice(0, 5)) {
        const bytes = await rawFile(source, commit, candidate, fetchImpl);
        const { fields } = readFrontMatter(new TextDecoder().decode(bytes));
        if (typeof fields.name === "string" && matches(fields.name)) {
          match = candidate;
          break;
        }
      }
    }
    if (!match) throw new Error("No skill with that name in the repository");
    path = match === "SKILL.md" ? "" : dirname(match);
  }
  if (path && !storePathUnder("/", path)) throw new Error("Invalid marketplace skill folder");
  const result = await downloadUnder(source, commit, path, fetchImpl, tree);
  if (!result.files.some((file) => file.path === (path ? `${path}/SKILL.md` : "SKILL.md"))) {
    throw new Error("The selected skill has no SKILL.md");
  }
  return result;
}

export async function skillsShSearch(query: string, fetchImpl: FetchImpl): Promise<MarketplaceSkillResult[]> {
  const q = query.trim().slice(0, 240);
  if (!q) return [];
  const body = asRecord(await fetchMarketplaceJson(
    `https://skills.sh/api/search?q=${encodeURIComponent(q)}&limit=${MARKETPLACE_RESULTS_MAX}`, fetchImpl,
  ));
  return (Array.isArray(body.skills) ? body.skills : []).map(asRecord).filter((skill) =>
    ownerRepoOf(stringValue(skill.source)) && storeSkillName(stringValue(skill.skillId))).slice(0, MARKETPLACE_RESULTS_MAX)
    .map((skill) => {
      const installs = Number(skill.installs);
      return {
        id: stringValue(skill.id), source: stringValue(skill.source), skillId: stringValue(skill.skillId),
        name: stringValue(skill.name) || stringValue(skill.skillId),
        installs: Number.isSafeInteger(installs) && installs > 0 ? installs : 0,
      };
    });
}

export function readPluginSource(value: unknown): MarketplacePluginSource | null {
  const pathSource = (raw: string): MarketplacePluginSource | null => {
    const path = raw === "." ? "" : raw.replace(/^\.\//, "").replace(/\/$/, "");
    return path === "" || storePathUnder("/", path) ? { kind: "path", path } : null;
  };
  if (typeof value === "string") {
    if (value.startsWith("https://")) return { kind: "url", url: value };
    return value ? pathSource(value) : null;
  }
  const item = asRecord(value);
  const repo = stringValue(item.repo);
  if (item.source === "path" && typeof item.path === "string") return pathSource(item.path);
  if (item.source === "github" && ownerRepoOf(repo)) return { kind: "github", repo };
  if (item.source === "git-subdir" && ownerRepoOf(repo)) {
    const parsed = pathSource(stringValue(item.directory ?? item.path));
    if (parsed?.kind === "path" && parsed.path) return { kind: "git-subdir", repo, directory: parsed.path };
  }
  if (item.source === "url" && typeof item.url === "string" && item.url.startsWith("https://")) return { kind: "url", url: item.url };
  return null;
}

export function manifestPlugins(manifest: unknown): MarketplacePlugin[] {
  const plugins = asRecord(manifest).plugins;
  return (Array.isArray(plugins) ? plugins : []).slice(0, 200).map(asRecord)
    .filter((plugin) => storeSkillName(stringValue(plugin.name)) === plugin.name)
    .map((plugin) => {
      const source = readPluginSource(plugin.source);
      return {
        name: stringValue(plugin.name), description: stringValue(plugin.description),
        category: stringValue(plugin.category), homepage: stringValue(plugin.homepage), source, unsupported: !source,
      };
    });
}

export async function readMarketplaceManifest(source: string, fetchImpl: FetchImpl) {
  const repo = ownerRepoOf(source);
  const commit = repo ? await headCommitOf(source, fetchImpl) : "";
  let body: unknown;
  if (repo) {
    body = JSON.parse(new TextDecoder().decode(await rawFile(source, commit, ".claude-plugin/marketplace.json", fetchImpl)));
  } else {
    let host: string;
    try {
      host = new URL(source).hostname;
    } catch {
      throw new Error("Expected a GitHub owner/repo or HTTPS marketplace URL");
    }
    body = await fetchMarketplaceJson(source, fetchImpl, new Set([...MARKETPLACE_HOSTS, host]));
  }
  const manifest = asRecord(body);
  const name = storeSkillName(stringValue(manifest.name));
  if (!name || !Array.isArray(manifest.plugins)) throw new Error("Invalid marketplace manifest");
  return {
    name, description: stringValue(manifest.description) || stringValue(asRecord(manifest.metadata).description),
    owner: stringValue(asRecord(manifest.owner).name) || stringValue(manifest.owner) || repo?.owner || "",
    commit, manifest: { plugins: manifestPlugins(manifest).map((plugin) => ({
      ...plugin, source: plugin.source && { ...plugin.source, source: plugin.source.kind },
    })) },
  };
}
