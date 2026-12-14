import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ComputerUseService } from "../src/computer-use";
import { vaultOrigin, ThinnyDatabase } from "../src/db";
import { MemorySecretStore, type SecretStore } from "../src/secrets";
import {
  VAULT_FILL_DELAY_MAX_MS,
  VaultService,
  decodeVaultSecret,
  encodeVaultSecret,
  isVaultEntryId,
  isValidVaultSecret,
  vaultOriginMatches,
} from "../src/vault";

// Invented values, written in two parts so that they read as none: they open nothing.
const SECRET = ["hunter2-", "not-a-real-password"].join("");const OTHER = ["correct-", "horse-battery-staple"].join("");
const NO_ID = "00000000-0000-4000-8000-000000000000";

/** Stands in for Computer Use: writes down what it was asked to type, and whether it was told to stay silent. */
function typist(answer: { ok: boolean; error?: string } = { ok: true }) {
  const typed: Array<{ text: string; silent: boolean | undefined; label: string | undefined }> = [];
  const service = {
    executeAction: async (request: { action: string; text?: string; label?: string }, meta?: { silent?: boolean }) => {
      typed.push({ text: request.text ?? "", silent: meta?.silent, label: request.label });
      return { ...answer, action: request.action };
    },
  } as unknown as ComputerUseService;
  return { typed, service };
}

/** One memory store per entry, as the Keychain keeps one item per entry. */
function stores() {
  const map = new Map<string, MemorySecretStore>();
  const open = (entryId: string): SecretStore => {
    let store = map.get(entryId);
    if (!store) {
      store = new MemorySecretStore();
      map.set(entryId, store);
    }
    return store;
  };
  return { map, open };
}

/** A Keychain that is locked: nothing can be read, nothing can be written. */
const locked = (): SecretStore => ({
  get: async () => null,
  set: async () => {
    throw new Error("locked");
  },
  delete: async () => undefined,
  saved: async () => false,
});

const body = (value: Record<string, unknown>) => async () => value;
const wait = async () => new Promise((resolve) => setTimeout(resolve, 0));

describe("what the vault keeps of a secret", () => {
  test("accepts one line of 2 to 500 characters, without a control character or a space at an end", () => {
    expect(isValidVaultSecret("ab")).toBe(true);
    expect(isValidVaultSecret("1234")).toBe(true);
    expect(isValidVaultSecret("p@ss w0rd !'é")).toBe(true);
    expect(isValidVaultSecret("a")).toBe(false);
    expect(isValidVaultSecret(" abc")).toBe(false);
    expect(isValidVaultSecret("abc ")).toBe(false);
    expect(isValidVaultSecret("ab\ncd")).toBe(false);
    expect(isValidVaultSecret("ab\u0000cd")).toBe(false);
    expect(isValidVaultSecret("x".repeat(501))).toBe(false);
  });

  test("travels to the Keychain as one printable line, and comes back whole", () => {
    const stored = encodeVaultSecret(SECRET);
    expect(stored.startsWith("hex:")).toBe(true);
    expect(/^[\x21-\x7e]+$/.test(stored)).toBe(true);
    expect(stored).not.toContain(SECRET);
    expect(decodeVaultSecret(stored)).toBe(SECRET);
    expect(decodeVaultSecret("plain")).toBeNull();
    expect(decodeVaultSecret("hex:zz")).toBeNull();
    expect(decodeVaultSecret("hex:abc")).toBeNull();
  });

  test("keeps of a site only its origin, and fills a page of that origin only", () => {
    expect(vaultOrigin("https://Account.Example.com/login?next=1")).toBe("https://account.example.com");
    expect(vaultOrigin("http://intranet.local:8080/")).toBe("http://intranet.local:8080");
    expect(vaultOrigin("ftp://example.com")).toBe("");
    expect(vaultOrigin("https://user:pass@example.com")).toBe("");
    expect(vaultOrigin("example.com")).toBe("");
    expect(vaultOrigin("")).toBe("");
    expect(vaultOriginMatches("https://example.com", "https://example.com")).toBe(true);
    expect(vaultOriginMatches("https://example.com", "https://www.example.com")).toBe(false);
    expect(vaultOriginMatches("https://example.com", "http://example.com")).toBe(false);
    expect(vaultOriginMatches("https://example.com:8443", "https://example.com")).toBe(false);
    expect(vaultOriginMatches("", "https://example.com")).toBe(false);
  });

  test("knows an entry by the shape of its id", () => {
    expect(isVaultEntryId("0e1b2c3d-4f50-4a6b-8c7d-9e0f1a2b3c4d")).toBe(true);
    expect(isVaultEntryId("not-an-id; rm -rf /")).toBe(false);
    expect(isVaultEntryId("")).toBe(false);
  });
});

describe("the vault of the daemon", () => {
  let dir = "";
  let db: ThinnyDatabase;
  let keeper: ReturnType<typeof stores>;
  let typer: ReturnType<typeof typist>;

  const service = (options: { computerUse?: ComputerUseService | null; open?: (id: string) => SecretStore; sleep?: (ms: number) => Promise<void> } = {}) =>
    new VaultService(db, {
      computerUse: options.computerUse === undefined ? typer.service : options.computerUse,
      openStore: options.open ?? keeper.open,
      now: () => new Date("2026-12-14T10:00:00.000Z"),
      sleep: options.sleep ?? (async () => undefined),
    });

  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = "";
  });

  const setup = () => {
    dir = mkdtempSync(join(tmpdir(), "thinny-vault-"));
    db = new ThinnyDatabase(join(dir, "daemon.sqlite"));
    keeper = stores();
    typer = typist();
    return service();
  };

  test("an entry keeps its title, its site and its username in the database, and its secret nowhere in it", async () => {
    const vault = setup();
    const entry = await vault.create({ title: "  Intranet  ", url: "https://intranet.example/login", username: "alice", secret: SECRET });
    expect(entry.title).toBe("Intranet");
    expect(entry.url).toBe("https://intranet.example");
    expect(entry.username).toBe("alice");
    const stored = await keeper.map.get(entry.id)!.get();
    expect(decodeVaultSecret(stored!)).toBe(SECRET);
    // Nothing the database or the state shows holds the secret.
    const shown = JSON.stringify(vault.state());
    expect(shown).toContain("Intranet");
    expect(shown).not.toContain(SECRET);
  });

  test("refuses a secret it cannot type, and a title that says nothing", async () => {
    const vault = setup();
    await expect(vault.create({ title: "A", secret: "abc\ndef" })).rejects.toThrow("Secret refused");
    await expect(vault.create({ title: "   ", secret: SECRET })).rejects.toThrow("Title required");
    expect(vault.state().entries).toEqual([]);
  });

  test("leaves nothing behind when the Keychain cannot take the secret", async () => {
    setup();
    const vault = service({ open: locked });
    await expect(vault.create({ title: "A", secret: SECRET })).rejects.toThrow("Keychain unavailable");
    expect(vault.state().entries).toEqual([]);
  });

  test("changes what an entry says, replaces its secret when one is given, and forgets it whole", async () => {
    const vault = setup();
    const entry = await vault.create({ title: "A", url: "https://a.example", username: "alice", secret: SECRET });
    const changed = await vault.update(entry.id, { title: "B", username: "bob" });
    expect(changed.title).toBe("B");
    expect(changed.username).toBe("bob");
    expect(changed.url).toBe("https://a.example");
    expect(decodeVaultSecret((await keeper.map.get(entry.id)!.get())!)).toBe(SECRET);
    await vault.update(entry.id, { secret: OTHER });
    expect(decodeVaultSecret((await keeper.map.get(entry.id)!.get())!)).toBe(OTHER);
    await expect(vault.update(entry.id, { title: "" })).rejects.toThrow("Title required");
    await expect(vault.update(NO_ID, { title: "x" })).rejects.toThrow("Unknown entry");
    expect(await vault.delete(entry.id)).toBe(true);
    expect(await keeper.map.get(entry.id)!.saved()).toBe(false);
    expect(vault.state().entries).toEqual([]);
  });

  test("a fill on the desktop types the secret silently, once the delay has passed, and says how it went without it", async () => {
    const vault = setup();
    const entry = await vault.create({ title: "A", url: "https://a.example", username: "alice", secret: SECRET });
    const filling = await vault.fillOnDesktop(entry.id, "secret");
    expect(filling).toEqual({ entryId: entry.id, field: "secret", until: "2026-12-14T10:00:05.000Z" });
    expect(vault.state().filling).not.toBeNull();
    await wait();
    await wait();
    expect(typer.typed).toEqual([{ text: SECRET, silent: true, label: "Saisie du coffre-fort" }]);
    const state = vault.state();
    expect(state.filling).toBeNull();
    expect(state.lastFill?.ok).toBe(true);
    expect(state.entries[0]!.lastUsedAt).toBe("2026-12-14T10:00:00.000Z");
    expect(JSON.stringify(state)).not.toContain(SECRET);
    // The username goes the same way, without reading the Keychain.
    await vault.fillOnDesktop(entry.id, "username");
    await wait();
    await wait();
    expect(typer.typed.at(-1)).toEqual({ text: "alice", silent: true, label: "Saisie du coffre-fort" });
  });

  test("a fill that Computer Use refuses is reported, and never with the value", async () => {
    setup();
    const failing = typist({ ok: false, error: `Cannot type ${SECRET} here` });
    const vault = service({ computerUse: failing.service });
    const entry = await vault.create({ title: "A", secret: SECRET });
    await vault.fillOnDesktop(entry.id, "secret");
    await wait();
    await wait();
    const report = vault.state().lastFill!;
    expect(report.ok).toBe(false);
    expect(report.error).toBe("Cannot type [hidden] here");
  });

  test("one fill waits at a time, a fill can be cancelled, and a fill needs Computer Use", async () => {
    const vault = setup();
    const entry = await vault.create({ title: "A", secret: SECRET });
    // A sleep that ends when the test says so.
    let release: () => void = () => undefined;
    const slow = service({
      sleep: () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    });
    await slow.fillOnDesktop(entry.id, "secret");
    await expect(slow.fillOnDesktop(entry.id, "secret")).rejects.toThrow("A fill is already waiting");
    expect(slow.cancelFill()).toBe(true);
    release();
    await wait();
    await wait();
    expect(slow.state().lastFill?.error).toBe("Cancelled");
    expect(typer.typed).toEqual([]);
    expect(slow.cancelFill()).toBe(false);
    const bare = service({ computerUse: null });
    await expect(bare.fillOnDesktop(entry.id, "secret")).rejects.toThrow("Computer Use is not available");
    await expect(vault.fillOnDesktop(NO_ID, "secret")).rejects.toThrow("Unknown entry");
  });

  test("the delay stays between one second and fifteen", async () => {
    const vault = setup();
    const entry = await vault.create({ title: "A", secret: SECRET });
    const filling = await vault.fillOnDesktop(entry.id, "secret", { delayMs: 3_600_000 });
    expect(filling.until).toBe(new Date(Date.parse("2026-12-14T10:00:00.000Z") + VAULT_FILL_DELAY_MAX_MS).toISOString());
    await wait();
    await wait();
  });

  test("the isolated browser gets a secret only for the site the entry was registered for", async () => {
    const vault = setup();
    const entry = await vault.create({ title: "A", url: "https://a.example", secret: SECRET });
    await expect(vault.secretFor(entry.id, "https://evil.example")).rejects.toThrow("not registered for this site");
    await expect(vault.secretFor(entry.id, "https://a.example")).resolves.toBe(SECRET);
    const siteless = await vault.create({ title: "B", secret: OTHER });
    await expect(vault.secretFor(siteless.id, "https://a.example")).rejects.toThrow("not registered for this site");
  });

  test("answers its routes, and none of them ever shows a secret", async () => {
    const vault = setup();
    const created = await vault.handleApi("POST", "/api/connectors/vault", body({ title: "A", url: "a.example", username: "alice", secret: SECRET }));
    expect(created!.status).toBe(200);
    const entry = (created!.body as { entry: { id: string; url: string } }).entry;
    expect(entry.url).toBe("");
    const listed = await vault.handleApi("GET", "/api/connectors/vault", body({}));
    expect((listed!.body as { entries: unknown[] }).entries).toHaveLength(1);
    expect(JSON.stringify(listed!.body)).not.toContain(SECRET);
    expect((await vault.handleApi("POST", "/api/connectors/vault", body({ title: "", secret: "ab" })))!.status).toBe(400);
    const lockedReply = await service({ open: locked }).handleApi("POST", "/api/connectors/vault", body({ title: "C", secret: SECRET }));
    expect(lockedReply).toEqual({ status: 500, body: { error: "Keychain unavailable" } });
    // A failed creation leaves no line behind.
    expect(vault.state().entries).toHaveLength(1);
    const patched = await vault.handleApi("PATCH", `/api/connectors/vault/${entry.id}`, body({ title: "A2", secret: OTHER }));
    expect((patched!.body as { entry: { title: string } }).entry.title).toBe("A2");
    expect(decodeVaultSecret((await keeper.map.get(entry.id)!.get())!)).toBe(OTHER);
    expect((await vault.handleApi("PATCH", `/api/connectors/vault/${NO_ID}`, body({ title: "x" })))!.status).toBe(400);
    const fill = await vault.handleApi("POST", `/api/connectors/vault/${entry.id}/fill`, body({ field: "secret" }));
    expect(fill!.status).toBe(200);
    expect(JSON.stringify(fill!.body)).not.toContain(OTHER);
    await wait();
    await wait();
    expect(typer.typed.at(-1)?.text).toBe(OTHER);
    expect(await vault.handleApi("GET", "/api/connectors/other", body({}))).toBeNull();
    expect(await vault.handleApi("PUT", "/api/connectors/vault", body({}))).toBeNull();
    expect(await vault.handleApi("DELETE", `/api/connectors/vault/${entry.id}`, body({}))).toEqual({ status: 200, body: { deleted: true } });
    expect(vault.state().entries).toEqual([]);
  });
});
