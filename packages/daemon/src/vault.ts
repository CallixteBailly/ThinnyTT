import type { VaultEntry } from "@thinnytt/shared";
import { vaultOrigin, type ThinnyDatabase } from "./db";
import type { ComputerUseService } from "./computer-use";
import { createSecretStore, type SecretStore } from "./secrets";

/**
 * The credential vault: what the owner keeps for the sites they use, so that a password is typed
 * where it belongs without ever being read by the assistant, shown in an event, or written in the
 * database. The database keeps the title, the site and the username of each entry; the secret
 * lives in the login Keychain of macOS, one item per entry, under a service of its own.
 *
 * Two ways to fill, neither decided by the model alone:
 * - on the owner's desktop, from the settings: the owner asks for a fill, has a few seconds to
 *   click the field, and Computer Use types the secret without a step and without a log;
 * - in the isolated browser: a tool of the assistant can put a secret into a field, but only on
 *   a page of the origin registered for the entry, so a page that imitates a site gets nothing.
 */

/** Service of the Keychain items of the vault. The account of each item is its entry. */
export const VAULT_KEYCHAIN_SERVICE = "thinnytt.vault";
/** Longest secret typed at once: what Computer Use carries in one action. */
export const VAULT_SECRET_MAX_CHARS = 500;
/** Time left to the owner to click the field before a fill on the desktop. */
export const VAULT_FILL_DELAY_MS = 5_000;
export const VAULT_FILL_DELAY_MIN_MS = 1_000;
export const VAULT_FILL_DELAY_MAX_MS = 15_000;
/** What a fill can put on the screen. */
export type VaultField = "secret" | "username";

const ENTRY_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What a route answers: a status and a body, as the connectors do. */
export interface ApiReply {
  status: number;
  body: unknown;
}

/** What became of the last fill on the desktop. Never the value that was typed. */
export interface VaultFillReport {
  ok: boolean;
  entryId: string;
  field: VaultField;
  at: string;
  error?: string;
}

export function isVaultEntryId(value: string): boolean {
  return ENTRY_ID_PATTERN.test(value);
}

/**
 * A secret the vault accepts: one line of 2 to 500 characters, without a control character and
 * without a space at either end (typing trims what it carries).
 */
export function isValidVaultSecret(secret: string): boolean {
  return (
    secret.length >= 2 &&
    secret.length <= VAULT_SECRET_MAX_CHARS &&
    secret === secret.trim() &&
    !/[\u0000-\u001f\u007f]/.test(secret)
  );
}

/**
 * What the Keychain keeps for a secret: it takes one line of printable characters without a
 * space, so the secret travels there as hexadecimal, under a `hex:` mark.
 */
export function encodeVaultSecret(secret: string): string {
  return `hex:${Buffer.from(secret, "utf8").toString("hex")}`;
}

/** The secret again, or null when the Keychain holds something else (an older form, a damaged item). */
export function decodeVaultSecret(stored: string): string | null {
  const hex = stored.startsWith("hex:") ? stored.slice(4) : "";
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-f]+$/.test(hex)) return null;
  return Buffer.from(hex, "hex").toString("utf8");
}

/** A failure of a fill as it can be shown: one line, and never the value that was being typed. */
export function redactVaultError(error: unknown, value: string | null): string {
  const text = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").trim();
  const line = text.slice(0, 200) || "The fill failed";
  return value ? line.split(value).join("[hidden]") : line;
}

/** True when a page of this origin is the one the entry was registered for. */
export function vaultOriginMatches(entryUrl: string, pageOrigin: string): boolean {
  const expected = entryUrl.trim().toLowerCase();
  const actual = pageOrigin.trim().toLowerCase();
  return expected !== "" && actual !== "" && expected === actual;
}

/** What the fill in progress says to the settings. */
export interface VaultFilling {
  entryId: string;
  field: VaultField;
  until: string;
}

export interface VaultState {
  entries: VaultEntry[];
  filling: VaultFilling | null;
  lastFill: VaultFillReport | null;
}

export class VaultService {
  private readonly computerUse: ComputerUseService | null;
  private readonly openStore: (entryId: string) => SecretStore;
  private readonly now: () => Date;
  private readonly sleep: (ms: number) => Promise<void>;
  private filling: VaultFilling | null = null;
  private cancelRequested = false;
  private lastFill: VaultFillReport | null = null;

  constructor(
    private readonly db: ThinnyDatabase,
    options: {
      computerUse?: ComputerUseService | null;
      openStore?: (entryId: string) => SecretStore;
      now?: () => Date;
      sleep?: (ms: number) => Promise<void>;
    } = {},
  ) {
    this.computerUse = options.computerUse ?? null;
    this.openStore = options.openStore ?? openVaultStore;
    this.now = options.now ?? (() => new Date());
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  state(): VaultState {
    return { entries: this.db.listVaultEntries(), filling: this.filling, lastFill: this.lastFill };
  }

  /** A new entry: its line in the database, then its secret in the Keychain. Nothing is left when the second fails. */
  async create(input: { title: string; url?: string; username?: string; secret: string }): Promise<VaultEntry> {
    if (!isValidVaultSecret(input.secret)) throw new Error("Secret refused");
    const entry = this.db.upsertVaultEntry({
      title: input.title,
      url: vaultOrigin(input.url ?? ""),
      username: input.username ?? "",
    });
    if (!entry) throw new Error("Title required");
    try {
      await this.openStore(entry.id).set(encodeVaultSecret(input.secret));
    } catch {
      this.db.deleteVaultEntry(entry.id);
      throw new Error("Keychain unavailable");
    }
    return entry;
  }

  /** Changes what an entry says about itself, and replaces its secret when one is given. */
  async update(
    entryId: string,
    input: { title?: string; url?: string; username?: string; secret?: string },
  ): Promise<VaultEntry> {
    const current = this.db.getVaultEntry(entryId);
    if (!current) throw new Error("Unknown entry");
    const secret = typeof input.secret === "string" ? input.secret : null;
    if (secret !== null && !isValidVaultSecret(secret)) throw new Error("Secret refused");
    const title = typeof input.title === "string" ? input.title : current.title;
    if (!title.trim()) throw new Error("Title required");
    const entry = this.db.upsertVaultEntry({
      id: entryId,
      title,
      url: typeof input.url === "string" ? input.url : current.url,
      username: typeof input.username === "string" ? input.username : current.username,
    });
    if (secret !== null) {
      try {
        await this.openStore(entryId).set(encodeVaultSecret(secret));
      } catch {
        throw new Error("Keychain unavailable");
      }
    }
    return entry ?? current;
  }

  async delete(entryId: string): Promise<boolean> {
    const removed = this.db.deleteVaultEntry(entryId);
    if (!isVaultEntryId(entryId)) return removed;
    try {
      await this.openStore(entryId).delete();
    } catch {
      // The line is gone; an item the Keychain kept without its line opens nothing.
    }
    return removed;
  }

  /**
   * Starts a fill on the desktop: after the delay, the secret (or the username) of the entry is
   * typed where the owner has put the cursor. The owner asked for it from the settings; the
   * assistant has no tool that calls this.
   */
  async fillOnDesktop(
    entryId: string,
    field: VaultField,
    options: { delayMs?: number } = {},
  ): Promise<VaultFilling> {
    const entry = this.db.getVaultEntry(entryId);
    if (!entry) throw new Error("Unknown entry");
    if (!this.computerUse) throw new Error("Computer Use is not available");
    if (this.filling) throw new Error("A fill is already waiting");
    const asked = options.delayMs ?? VAULT_FILL_DELAY_MS;
    const delayMs = Math.round(Math.min(VAULT_FILL_DELAY_MAX_MS, Math.max(VAULT_FILL_DELAY_MIN_MS, asked)));
    this.cancelRequested = false;
    this.filling = {
      entryId,
      field,
      until: new Date(this.now().getTime() + delayMs).toISOString(),
    };
    void this.runFill(entry, field, delayMs);
    return this.filling;
  }

  /** Stops the fill that waits. True when there was one. */
  cancelFill(): boolean {
    if (!this.filling) return false;
    this.cancelRequested = true;
    return true;
  }

  /**
   * The secret of an entry, for the isolated browser only, and only when the page it goes to is
   * of the origin the entry was registered for. The assistant never receives the value: the
   * browser types it and says whether it did.
   */
  async secretFor(entryId: string, pageOrigin: string): Promise<string> {
    const entry = this.db.getVaultEntry(entryId);
    if (!entry) throw new Error("Unknown vault entry");
    if (!vaultOriginMatches(entry.url, pageOrigin)) {
      throw new Error("This entry is not registered for this site");
    }
    const value = await this.readSecret(entry.id);
    if (value === null) throw new Error("The entry has no secret in the Keychain");
    return value;
  }

  async handleApi(
    method: string,
    pathname: string,
    readBody: () => Promise<Record<string, unknown>>,
  ): Promise<ApiReply | null> {
    if (pathname === "/api/connectors/vault" && method === "GET") {
      return { status: 200, body: this.state() };
    }
    if (pathname === "/api/connectors/vault" && method === "POST") {
      const body = await readBody();
      try {
        const entry = await this.create({
          title: typeof body.title === "string" ? body.title : "",
          url: typeof body.url === "string" ? body.url : "",
          username: typeof body.username === "string" ? body.username : "",
          secret: typeof body.secret === "string" ? body.secret : "",
        });
        return { status: 200, body: { entry } };
      } catch (error) {
        const reason = error instanceof Error ? error.message : "Vault unavailable";
        return { status: reason === "Keychain unavailable" ? 500 : 400, body: { error: reason } };
      }
    }
    if (pathname === "/api/connectors/vault/fill/cancel" && method === "POST") {
      return { status: 200, body: { cancelled: this.cancelFill() } };
    }
    const match = pathname.match(/^\/api\/connectors\/vault\/([0-9a-f-]{36})(\/fill)?$/);
    if (!match) return null;
    const entryId = match[1]!;
    if (!isVaultEntryId(entryId)) return { status: 400, body: { error: "Unknown entry" } };
    if (!match[2]) {
      if (method === "DELETE") {
        return { status: 200, body: { deleted: await this.delete(entryId) } };
      }
      if (method === "PATCH") {
        const body = await readBody();
        try {
          const entry = await this.update(entryId, {
            title: typeof body.title === "string" ? body.title : undefined,
            url: typeof body.url === "string" ? body.url : undefined,
            username: typeof body.username === "string" ? body.username : undefined,
            secret: typeof body.secret === "string" ? body.secret : undefined,
          });
          return { status: 200, body: { entry } };
        } catch (error) {
          const reason = error instanceof Error ? error.message : "Vault unavailable";
          return { status: reason === "Keychain unavailable" ? 500 : 400, body: { error: reason } };
        }
      }
      return { status: 405, body: { error: "Method not allowed" } };
    }
    if (method === "POST") {
      const body = await readBody();
      const field: VaultField = body.field === "username" ? "username" : "secret";
      const delayMs = typeof body.delayMs === "number" && Number.isFinite(body.delayMs) ? body.delayMs : undefined;
      try {
        const filling = await this.fillOnDesktop(entryId, field, { delayMs });
        return { status: 200, body: { filling } };
      } catch (error) {
        return { status: 409, body: { error: error instanceof Error ? error.message : "Fill refused" } };
      }
    }
    return { status: 405, body: { error: "Method not allowed" } };
  }

  private async runFill(entry: VaultEntry, field: VaultField, delayMs: number): Promise<void> {
    let value: string | null = null;
    try {
      await this.sleep(delayMs);
      if (this.cancelRequested) {
        this.lastFill = { ok: false, entryId: entry.id, field, at: this.now().toISOString(), error: "Cancelled" };
        return;
      }
      value = field === "username" ? entry.username || null : await this.readSecret(entry.id);
      if (value === null) throw new Error(field === "username" ? "The entry has no username" : "The entry has no secret in the Keychain");
      const result = await this.computerUse!.executeAction(
        { action: "type", text: value, label: "Saisie du coffre-fort" },
        { silent: true },
      );
      if (!result.ok) throw new Error(result.error ?? "Typing failed");
      this.db.touchVaultEntry(entry.id, this.now());
      this.lastFill = { ok: true, entryId: entry.id, field, at: this.now().toISOString() };
    } catch (error) {
      this.lastFill = {
        ok: false,
        entryId: entry.id,
        field,
        at: this.now().toISOString(),
        error: redactVaultError(error, value),
      };
    } finally {
      this.filling = null;
      this.cancelRequested = false;
    }
  }

  private async readSecret(entryId: string): Promise<string | null> {
    if (!isVaultEntryId(entryId)) return null;
    try {
      const stored = await this.openStore(entryId).get();
      return stored ? decodeVaultSecret(stored) : null;
    } catch {
      return null;
    }
  }
}

/** The Keychain item of an entry: on macOS the login Keychain, in memory for an isolated daemon. */
export function openVaultStore(entryId: string): SecretStore {
  if (!isVaultEntryId(entryId)) throw new Error("invalid vault entry");
  return createSecretStore(process.env, VAULT_KEYCHAIN_SERVICE, `entry.${entryId}`);
}
