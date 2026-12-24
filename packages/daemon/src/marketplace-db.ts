import type { Database } from "bun:sqlite";
import type { InstalledExtension, MarketplaceRecord } from "@thinnytt/shared";
import { manifestPlugins } from "./marketplace";

interface MarketRow extends Omit<MarketplaceRecord, "pluginCount"> {
  manifestJson: string;
}

interface ExtensionRow extends Omit<InstalledExtension, "targets" | "files"> {
  targetsJson: string;
  filesJson: string;
}

const marketColumns = `id, name, source, description, owner, commit_sha AS "commit",
  manifest_json AS manifestJson, added_at AS addedAt, updated_at AS updatedAt`;
const extensionColumns = `id, kind, name, marketplace, source, path_in_repo AS pathInRepo,
  commit_sha AS "commit", installed_path AS installedPath, targets_json AS targetsJson,
  files_json AS filesJson, installed_at AS installedAt, updated_at AS updatedAt, removed_at AS removedAt`;

function marketRecord({ manifestJson, ...row }: MarketRow): MarketplaceRecord {
  return { ...row, pluginCount: manifestPlugins(JSON.parse(manifestJson)).length };
}

function extensionRecord({ targetsJson, filesJson, ...row }: ExtensionRow): InstalledExtension {
  return { ...row, targets: JSON.parse(targetsJson), files: JSON.parse(filesJson) };
}

export class MarketplaceDatabase {
  constructor(private readonly db: Database) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS marketplaces (
        id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, source TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL, owner TEXT NOT NULL, commit_sha TEXT NOT NULL,
        manifest_json TEXT NOT NULL, added_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS installed_extensions (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, marketplace TEXT NOT NULL,
        source TEXT NOT NULL, path_in_repo TEXT NOT NULL, commit_sha TEXT NOT NULL, installed_path TEXT NOT NULL,
        targets_json TEXT NOT NULL, files_json TEXT NOT NULL, installed_at TEXT NOT NULL,
        updated_at TEXT NOT NULL, removed_at TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS marketplace_live_path
        ON installed_extensions(installed_path COLLATE NOCASE) WHERE removed_at IS NULL;
    `);
  }

  listMarketplaces(): MarketplaceRecord[] {
    return this.db.query<MarketRow, []>(`SELECT ${marketColumns} FROM marketplaces ORDER BY name COLLATE NOCASE`).all().map(marketRecord);
  }

  getMarketplace(id: string): MarketplaceRecord | null {
    const row = this.db.query<MarketRow, [string]>(`SELECT ${marketColumns} FROM marketplaces WHERE id = ?`).get(id);
    return row && marketRecord(row);
  }

  findMarketplaceByName(name: string): MarketplaceRecord | null {
    const row = this.db.query<MarketRow, [string]>(`SELECT ${marketColumns} FROM marketplaces WHERE name = ?`).get(name);
    return row && marketRecord(row);
  }

  marketplacePlugins(id: string) {
    const row = this.db.query<{ manifestJson: string }, [string]>("SELECT manifest_json AS manifestJson FROM marketplaces WHERE id = ?").get(id);
    return row && manifestPlugins(JSON.parse(row.manifestJson));
  }

  writeMarketplace(input: Omit<MarketRow, "id" | "addedAt" | "updatedAt">, id: string = crypto.randomUUID()): MarketplaceRecord {
    const now = new Date().toISOString();
    this.db.run(`INSERT INTO marketplaces (id, name, source, description, owner, commit_sha, manifest_json, added_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET description = excluded.description,
      owner = excluded.owner, commit_sha = excluded.commit_sha, manifest_json = excluded.manifest_json,
      updated_at = excluded.updated_at`,
    [id, input.name, input.source, input.description, input.owner, input.commit, input.manifestJson, now, now]);
    return this.getMarketplace(id)!;
  }

  deleteMarketplace(id: string): boolean {
    return this.db.run("DELETE FROM marketplaces WHERE id = ?", [id]).changes > 0;
  }

  listInstalledExtensions(kind?: InstalledExtension["kind"]): InstalledExtension[] {
    return this.db.query<ExtensionRow, [string | null, string | null]>(`
      SELECT ${extensionColumns} FROM installed_extensions
      WHERE removed_at IS NULL AND (? IS NULL OR kind = ?) ORDER BY name COLLATE NOCASE`,
    ).all(kind ?? null, kind ?? null).map(extensionRecord);
  }

  removedSkillNames(): string[] {
    return this.db.query<{ name: string }, []>(
      "SELECT DISTINCT name FROM installed_extensions WHERE kind = 'skill' AND removed_at IS NOT NULL",
    ).all().map(({ name }) => name);
  }

  getInstalledExtension(id: string): InstalledExtension | null {
    const row = this.db.query<ExtensionRow, [string]>(`SELECT ${extensionColumns} FROM installed_extensions WHERE id = ?`).get(id);
    return row && extensionRecord(row);
  }

  writeInstalledExtension(input: Omit<InstalledExtension, "id" | "installedAt" | "updatedAt" | "removedAt">): InstalledExtension {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db.run(`INSERT INTO installed_extensions
      (id, kind, name, marketplace, source, path_in_repo, commit_sha, installed_path, targets_json, files_json, installed_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
      id, input.kind, input.name, input.marketplace, input.source, input.pathInRepo, input.commit, input.installedPath,
      JSON.stringify(input.targets), JSON.stringify(input.files), now, now,
    ]);
    return this.getInstalledExtension(id)!;
  }

  patchInstalledExtension(id: string, patch: Partial<Pick<InstalledExtension, "commit" | "pathInRepo" | "targets" | "files" | "removedAt">>): InstalledExtension | null {
    const item = this.getInstalledExtension(id);
    if (!item || item.removedAt) return null;
    const updated = { ...item, ...patch, updatedAt: new Date().toISOString() };
    this.db.run(`UPDATE installed_extensions SET commit_sha = ?, path_in_repo = ?, targets_json = ?, files_json = ?,
      removed_at = ?, updated_at = ? WHERE id = ?`,
    [updated.commit, updated.pathInRepo, JSON.stringify(updated.targets), JSON.stringify(updated.files), updated.removedAt, updated.updatedAt, id]);
    return updated;
  }
}
