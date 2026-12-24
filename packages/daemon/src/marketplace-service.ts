import { hasAuthoredSkillMarker } from "./skill-writer";
import { cpSync, existsSync, lstatSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmdirSync, rmSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import type { InstalledExtension, MarketplaceInstallInput, MarketplaceItemInput } from "@thinnytt/shared";
import { runClaudePluginCommands } from "./claude-plugins";
import { maskSecrets } from "./harness-inventory";
import type { MarketplaceDatabase } from "./marketplace-db";
import {
  downloadSkill, downloadUnder, ensureDirectory, ensureStoreMarker, headCommitOf, isSkillLinkTool, linkSkillTo,
  marketplaceTmpDir, ownerRepoOf, pluginsStoreDir, readMarketplaceManifest, skillsFolderOf, skillsShSearch, skillsStoreDir,
  storePathUnder, storeSkillName, unlinkSkillFrom, writeStoreFolder, type FetchImpl, type MarketplaceDownload,
} from "./marketplace";
import { scanMarketplaceFiles } from "./marketplace-scan";
import type { ExtraSkillSource } from "./skill-base";

export class MarketplaceError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

function trimRoot(download: MarketplaceDownload) {
  return download.files.map(({ path, bytes }) => ({
    path: download.root ? path.slice(download.root.length + 1) : path, bytes,
  }));
}

function removeEmptyParents(path: string, root: string): void {
  for (let folder = dirname(path); folder !== root; folder = dirname(folder)) {
    try {
      rmdirSync(folder);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") return;
    }
  }
}

function existingDirectory(path: string): boolean {
  try {
    return lstatSync(path).isDirectory() && realpathSync(path) === path;
  } catch {
    return false;
  }
}

function removeOwnedFiles(root: string, files: readonly string[]): void {
  if (!existingDirectory(root)) return;
  for (const file of files) {
    const path = storePathUnder(root, file);
    if (!path || !existingDirectory(dirname(path))) continue;
    try {
      if (lstatSync(path).isFile()) unlinkSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    removeEmptyParents(path, root);
  }
}

export class MarketplaceService {
  constructor(
    readonly db: MarketplaceDatabase,
    private readonly getHome: () => string | null,
    private readonly refreshSkills: () => void,
    private readonly fetchImpl: FetchImpl = (url, init) => fetch(url, init),
  ) {}

  private home(): string {
    const home = this.getHome();
    if (!home) throw new MarketplaceError("Marketplace requires a home directory");
    return realpathSync(home);
  }

  clearTemporaryReads(): void {
    try {
      const path = marketplaceTmpDir(this.home());
      if (existingDirectory(path)) rmSync(path, { recursive: true, force: true });
    } catch {
      // A missing or unreadable home has no usable inspection cache.
    }
  }

  search(query: string) {
    return skillsShSearch(query, this.fetchImpl);
  }

  async add(source: string) {
    source = source.trim();
    const repo = ownerRepoOf(source);
    if (repo) source = `${repo.owner}/${repo.repo}`;
    const known = () => this.db.listMarketplaces().find((record) => record.source === source);
    const existing = known();
    if (existing) return existing;
    const { manifest, ...info } = await readMarketplaceManifest(source, this.fetchImpl);
    const held = known() ?? this.db.findMarketplaceByName(info.name);
    if (held && held.source !== source) throw new MarketplaceError("A marketplace with that name already exists");
    return held ?? this.db.writeMarketplace({ ...info, source, manifestJson: JSON.stringify(manifest) });
  }

  async refresh(id: string) {
    const current = this.db.getMarketplace(id);
    if (!current) throw new MarketplaceError("Unknown marketplace", 404);
    const { manifest, ...info } = await readMarketplaceManifest(current.source, this.fetchImpl);
    if (!this.db.getMarketplace(id)) throw new MarketplaceError("Unknown marketplace", 404);
    if (info.name !== current.name) throw new MarketplaceError("Marketplace name changed");
    return this.db.writeMarketplace({ ...info, source: current.source, manifestJson: JSON.stringify(manifest) }, id);
  }

  plugins(id: string) {
    const plugins = this.db.marketplacePlugins(id);
    if (!plugins) throw new MarketplaceError("Unknown marketplace", 404);
    return plugins;
  }

  private async download(input: MarketplaceItemInput, update = false) {
    if (storeSkillName(input.name) !== input.name) throw new MarketplaceError("Invalid extension name");
    if (input.kind === "skill") {
      return await downloadSkill(input.source, input.name, input.pathInRepo, input.commit, this.fetchImpl);
    }
    const market = this.db.findMarketplaceByName(input.marketplace || input.source);
    if (!market) throw new MarketplaceError("Marketplace removed, add it again to continue");
    const plugin = this.plugins(market.id).find((candidate) => candidate.name === input.name);
    const source = plugin?.source;
    if (!source || source.kind === "url") throw new MarketplaceError("Unsupported plugin download source");
    const repo = source.kind === "path" ? market.source : source.repo;
    if (!ownerRepoOf(repo)) throw new MarketplaceError("A relative plugin source requires a GitHub marketplace");
    const root = source.kind === "github" ? "" : source.kind === "path" ? source.path : source.directory;
    if (input.pathInRepo !== undefined && input.pathInRepo !== root) throw new MarketplaceError("Plugin folder changed, read it again");
    const catalogCommit = source.kind === "path" ? market.commit : "";
    if (!update && catalogCommit && input.commit && catalogCommit !== input.commit) {
      throw new MarketplaceError("Marketplace commit changed, read the plugin again");
    }
    const commit = input.commit || catalogCommit || await headCommitOf(repo, this.fetchImpl);
    return await downloadUnder(repo, commit, root, this.fetchImpl);
  }

  async read(input: MarketplaceItemInput) {
    const download = await this.download(input);
    const files = trimRoot(download);
    const main = input.kind === "skill" ? files.find(({ path }) => path === "SKILL.md")
      : files.find(({ path }) => path === ".claude-plugin/plugin.json" || path === "plugin.json");
    const root = marketplaceTmpDir(this.home());
    ensureDirectory(root);
    const scratch = mkdtempSync(join(root, "read-"));
    try {
      if (!writeStoreFolder(join(scratch, "files"), files)) throw new MarketplaceError("Invalid marketplace file paths");
      const content = main ? new TextDecoder().decode(main.bytes) : input.description ?? "";
      return {
        item: { path: main?.path ?? "plugin.json", content: maskSecrets(content) },
        files: files.map(({ path, bytes }) => ({ path, bytes: bytes.length })),
        scan: scanMarketplaceFiles(files),
        draft: { ...input, pathInRepo: download.root, commit: download.commit },
        origin: download.source,
      };
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }

  private targetFor(item: Pick<InstalledExtension, "kind" | "name" | "marketplace">): string {
    if (storeSkillName(item.name) !== item.name) throw new MarketplaceError("Invalid extension name");
    const home = this.home();
    if (item.kind === "skill") return join(skillsStoreDir(home), item.name);
    if (!item.marketplace || storeSkillName(item.marketplace) !== item.marketplace) throw new MarketplaceError("Invalid marketplace name");
    return join(pluginsStoreDir(home), item.marketplace, item.name);
  }

  async install(input: MarketplaceInstallInput): Promise<InstalledExtension> {
    const marketplace = input.kind === "plugin" ? this.db.findMarketplaceByName(input.marketplace || input.source)?.name ?? "" : "";
    const target = this.targetFor({ ...input, marketplace });
    const reading = await this.download(input);
    const files = trimRoot(reading);
    const home = this.home();
    const written = writeStoreFolder(target, files);
    if (!written) throw new MarketplaceError("Already present or invalid marketplace file paths");
    const linked: string[] = [];
    let item: InstalledExtension;
    try {
      if (input.kind === "skill") {
        ensureStoreMarker(skillsStoreDir(home));
        for (const tool of [...new Set(input.targets ?? [])].sort().filter(isSkillLinkTool)) {
          const outcome = linkSkillTo(join(skillsFolderOf(tool, home), input.name), target);
          if (outcome === "linked") linked.push(tool);
        }
      }
      item = this.db.writeInstalledExtension({
        kind: input.kind, name: input.name, marketplace, source: marketplace || input.source,
        pathInRepo: reading.root, commit: reading.commit, installedPath: target, targets: linked, files: written,
      });
    } catch (error) {
      for (const tool of linked.filter(isSkillLinkTool)) unlinkSkillFrom(join(skillsFolderOf(tool, home), input.name), target);
      rmSync(target, { recursive: true, force: true });
      throw error;
    }
    this.refreshSkills();
    return item;
  }

  private installed(id: string): InstalledExtension {
    const item = this.db.getInstalledExtension(id);
    if (!item || item.removedAt) throw new MarketplaceError("Unknown installed extension", 404);
    if (this.targetFor(item) !== item.installedPath) throw new MarketplaceError("Invalid installed extension path");
    return item;
  }

  async update(id: string): Promise<InstalledExtension> {
    const item = this.installed(id);
    if (item.kind === "plugin") {
      const market = this.db.findMarketplaceByName(item.marketplace);
      if (!market) throw new MarketplaceError("Marketplace removed, add it again to update");
      await this.refresh(market.id);
    }
    const download = await this.download({
      kind: item.kind, source: item.source, marketplace: item.marketplace, name: item.name,
      pathInRepo: item.kind === "skill" ? item.pathInRepo : undefined,
    }, true);
    const current = this.installed(id);
    if (current.commit !== item.commit) throw new MarketplaceError("The installed extension changed, try again");
    const path = item.installedPath;
    if (!existingDirectory(path)) throw new MarketplaceError("Installed extension folder is unavailable");
    const stage = mkdtempSync(join(dirname(path), ".update-"));
    const replacement = join(stage, "replacement");
    const previous = join(stage, "previous");
    let cleanup = true;
    try {
      cpSync(path, replacement, { recursive: true, verbatimSymlinks: true });
      removeOwnedFiles(replacement, current.files);
      const files = trimRoot(download);
      const payload = join(stage, "payload");
      const written = writeStoreFolder(payload, files);
      if (!written) throw new MarketplaceError("Invalid marketplace files");
      for (const file of written) {
        const destination = join(replacement, file);
        ensureDirectory(dirname(destination));
        cpSync(join(payload, file), destination, { force: false, errorOnExist: true });
      }
      renameSync(path, previous);
      cleanup = false;
      let swapped = false;
      try {
        renameSync(replacement, path);
        swapped = true;
        this.db.patchInstalledExtension(id, { files: written, commit: download.commit, pathInRepo: download.root });
        cleanup = true;
      } catch (error) {
        if (swapped) renameSync(path, replacement);
        renameSync(previous, path);
        cleanup = true;
        throw error;
      }
    } finally {
      if (cleanup) rmSync(stage, { recursive: true, force: true });
    }
    this.refreshSkills();
    return this.installed(id);
  }

  remove(id: string): InstalledExtension {
    const item = this.installed(id);
    for (const tool of item.kind === "skill" ? item.targets.filter(isSkillLinkTool) : []) {
      unlinkSkillFrom(join(skillsFolderOf(tool, this.home()), item.name), item.installedPath);
    }
    removeOwnedFiles(item.installedPath, item.files);
    if (existingDirectory(item.installedPath)) {
      try {
        rmdirSync(item.installedPath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOTEMPTY") throw error;
      }
    }
    const removed = this.db.patchInstalledExtension(id, { removedAt: new Date().toISOString() })!;
    this.refreshSkills();
    return removed;
  }

  setPluginInSessions(id: string, on: boolean): InstalledExtension {
    const item = this.installed(id);
    if (item.kind !== "plugin") throw new MarketplaceError("Only plugins can load in Claude Code sessions");
    return this.db.patchInstalledExtension(id, { targets: on ? ["claude"] : [] })!;
  }

  async addToClaudeCode(id: string, binary: string) {
    const item = this.installed(id);
    const market = this.db.findMarketplaceByName(item.marketplace);
    if (item.kind !== "plugin" || !market) throw new MarketplaceError("An installed plugin and its marketplace are required");
    const result = await runClaudePluginCommands(binary, market.source, `${item.name}@${market.name}`);
    if (!result.ok) throw new MarketplaceError(result.error);
    return item;
  }

  pluginDirs(): string[] {
    return this.db.listInstalledExtensions("plugin").filter((item) => item.targets.includes("claude"))
      .filter((item) => this.isStoreDirectory(item)).map((item) => item.installedPath);
  }

  private isStoreDirectory(item: InstalledExtension): boolean {
    try {
      return this.targetFor(item) === item.installedPath && existingDirectory(item.installedPath);
    } catch {
      return false;
    }
  }

  extraSources(): ExtraSkillSource[] {
    const sources: ExtraSkillSource[] = [];
    const home = this.getHome();
    if (home && existsSync(home)) {
      const dir = skillsStoreDir(realpathSync(home));
      if (existingDirectory(dir) && existsSync(join(dir, "SOURCE.json"))) {
        const active = new Set(this.db.listInstalledExtensions("skill").filter((item) => this.isStoreDirectory(item))
          .map(({ name }) => name.toLowerCase()));
        const removed = new Set(this.db.removedSkillNames().map((name) => name.toLowerCase()));
        const folders = readdirSync(dir, { withFileTypes: true })
          .filter((entry) => entry.isDirectory() && (
            !removed.has(entry.name.toLowerCase()) ||
            active.has(entry.name.toLowerCase()) ||
            hasAuthoredSkillMarker(join(dir, entry.name, "SKILL.md"))
          ))
          .map((entry) => entry.name);
        if (folders.length) sources.push({ dir, id: "user", name: "Installed skills", folders });
      }
    }
    for (const item of this.db.listInstalledExtensions("plugin").filter((plugin) => this.isStoreDirectory(plugin))) {
      const dir = join(item.installedPath, "skills");
      if (existingDirectory(dir)) sources.push({ dir, id: `plugin:${item.marketplace}/${item.name}`, name: item.name });
    }
    return sources;
  }
}
