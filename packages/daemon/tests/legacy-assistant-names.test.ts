import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { DEFAULT_ASSISTANT_NAME } from "@thinnytt/shared";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ThinnyDatabase } from "../src/db";
import { LEGACY_KEYCHAIN_SERVICE } from "../src/legacy-assistant-names";
import { KEYCHAIN_SERVICE, KeychainSecretStore, type CommandRunner } from "../src/secrets";

// The old names are written here on purpose: this is the one test that proves they are still read.

let folder: string | null = null;
let db: ThinnyDatabase | null = null;

afterEach(() => {
  db?.close();
  db = null;
  if (folder) rmSync(folder, { recursive: true, force: true });
  folder = null;
});

/** A base as a build written before the assistant lost its old name leaves it. */
function legacyBase(settings: Record<string, unknown>): string {
  folder = mkdtempSync(join(tmpdir(), "thinny-legacy-"));
  const path = join(folder, "thinnytt.sqlite");
  const raw = new Database(path, { create: true });
  raw.exec(`
    CREATE TABLE jarvis_messages (
      id TEXT PRIMARY KEY,
      role TEXT NOT NULL,
      source TEXT NOT NULL,
      language TEXT NOT NULL,
      text TEXT NOT NULL,
      speech_text TEXT,
      actions_json TEXT NOT NULL DEFAULT '[]',
      mission_id TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX idx_jarvis_messages_created ON jarvis_messages (created_at ASC);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
  `);
  const insert = raw.prepare(
    "INSERT INTO jarvis_messages (id, role, source, language, text, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  );
  insert.run("m-1", "user", "text", "fr", "Lance l'export.", "2026-12-20T10:00:00.000Z");
  insert.run("m-2", "jarvis", "text", "fr", "C'est lance.", "2026-12-20T10:00:05.000Z");
  insert.run("m-3", "user", "voice", "fr", "Ou en est-on ?", "2026-12-20T10:05:00.000Z");
  insert.run("m-4", "jarvis", "voice", "fr", "Deux sessions tournent.", "2026-12-20T10:05:03.000Z");
  raw.prepare("INSERT INTO settings (key, value_json) VALUES ('thinny_settings', ?)").run(JSON.stringify(settings));
  raw.close();
  return path;
}

function namesInBase(path: string, type: "table" | "index"): string[] {
  const raw = new Database(path, { readonly: true });
  try {
    return raw
      .query<{ name: string }, [string]>("SELECT name FROM sqlite_master WHERE type = ? ORDER BY name")
      .all(type)
      .map((row) => row.name);
  } finally {
    raw.close();
  }
}

function storedSettings(path: string): Record<string, unknown> {
  const raw = new Database(path, { readonly: true });
  try {
    const row = raw.query<{ value_json: string }, []>("SELECT value_json FROM settings WHERE key = 'thinny_settings'").get();
    return JSON.parse(row?.value_json ?? "{}") as Record<string, unknown>;
  } finally {
    raw.close();
  }
}

const OLD_SETTINGS = {
  language: "fr",
  jarvisProvider: "openai-compatible",
  jarvisModel: "glm-5.4",
  jarvisBaseUrl: "https://example.invalid/v1",
  jarvisAutonomousEnabled: false,
  jarvisMaxRetries: 5,
  assistantName: "Jarvis",
};

describe("a base written before the assistant lost its old name", () => {
  test("gives its table and its replies their names of today", () => {
    const path = legacyBase(OLD_SETTINGS);
    db = new ThinnyDatabase(path);
    expect(db.listAssistantMessages().map((message) => [message.id, message.role])).toEqual([
      ["m-1", "user"],
      ["m-2", "assistant"],
      ["m-3", "user"],
      ["m-4", "assistant"],
    ]);
    expect(namesInBase(path, "table")).toContain("assistant_messages");
    expect(namesInBase(path, "table")).not.toContain("jarvis_messages");
    expect(namesInBase(path, "index")).toContain("idx_assistant_messages_created");
    expect(namesInBase(path, "index")).not.toContain("idx_jarvis_messages_created");
  });

  test("gives its settings their keys of today, and the old default name its new value", () => {
    const path = legacyBase(OLD_SETTINGS);
    db = new ThinnyDatabase(path);
    const settings = db.getSettings();
    expect(settings.language).toBe("fr");
    expect(settings.assistantProvider).toBe("openai-compatible");
    expect(settings.assistantModel).toBe("glm-5.4");
    expect(settings.assistantBaseUrl).toBe("https://example.invalid/v1");
    expect(settings.assistantAutonomousEnabled).toBe(false);
    expect(settings.assistantMaxRetries).toBe(5);
    expect(settings.assistantName).toBe(DEFAULT_ASSISTANT_NAME);
    // The next save leaves the old keys out for good.
    db.updateSettings({});
    const stored = storedSettings(path);
    expect(Object.keys(stored).filter((key) => key.toLowerCase().includes("jarvis"))).toEqual([]);
    expect(stored.assistantModel).toBe("glm-5.4");
    expect(stored.assistantName).toBe(DEFAULT_ASSISTANT_NAME);
  });

  test("keeps a name its owner chose, and a key of today when both are there", () => {
    db = new ThinnyDatabase(legacyBase({ assistantName: "Alfred", jarvisModel: "old-model", assistantModel: "new-model" }));
    const settings = db.getSettings();
    expect(settings.assistantName).toBe("Alfred");
    expect(settings.assistantModel).toBe("new-model");
  });

  test("opens the same base again without doing anything twice", () => {
    const path = legacyBase(OLD_SETTINGS);
    db = new ThinnyDatabase(path);
    db.close();
    db = new ThinnyDatabase(path);
    expect(db.listAssistantMessages()).toHaveLength(4);
    expect(db.getSettings().assistantModel).toBe("glm-5.4");
    expect(namesInBase(path, "index").filter((name) => name === "idx_assistant_messages_created")).toHaveLength(1);
  });

  test("opens a base of today as before", () => {
    db = new ThinnyDatabase(":memory:");
    expect(db.listAssistantMessages()).toEqual([]);
    expect(db.getSettings().assistantName).toBe(DEFAULT_ASSISTANT_NAME);
    expect(db.getSettings().assistantProvider).toBe("auto");
  });
});

/** A Keychain kept in memory: the tool of the system is answered by hand, nothing reaches the login Keychain. */
class FakeKeychain {
  public readonly items = new Map<string, string>();
  public readonly deleted: string[] = [];

  public readonly run: CommandRunner = async (args, stdin) => {
    const valueOf = (flag: string): string => args[args.indexOf(flag) + 1] ?? "";
    const entry = (service: string, account: string): string => service + "/" + account;
    if (args[0] === "find-generic-password") {
      const found = this.items.get(entry(valueOf("-s"), valueOf("-a")));
      if (found === undefined) return { exitCode: 44, stdout: "" };
      return { exitCode: 0, stdout: args.includes("-w") ? found + "\n" : "" };
    }
    if (args[0] === "-i") {
      // The interactive line: add-generic-password -U -s "<service>" -a "<account>" -w "<value>"
      const written = stdin?.match(/-s "([^"]+)" -a "([^"]+)" -w "([^"]+)"/);
      if (!written) return { exitCode: 1, stdout: "" };
      this.items.set(entry(written[1], written[2]), written[3]);
      return { exitCode: 0, stdout: "" };
    }
    if (args[0] === "delete-generic-password") {
      this.deleted.push(entry(valueOf("-s"), valueOf("-a")));
      this.items.delete(entry(valueOf("-s"), valueOf("-a")));
      return { exitCode: 0, stdout: "" };
    }
    return { exitCode: 1, stdout: "" };
  };
}

describe("the key of the assistant in the Keychain", () => {
  test("is still found when it was saved under the old service, and the next save moves it", async () => {
    const keychain = new FakeKeychain();
    keychain.items.set(LEGACY_KEYCHAIN_SERVICE + "/assistant", "a-key-saved-long-ago");
    const store = new KeychainSecretStore(keychain.run);
    expect(await store.saved()).toBe(true);
    expect(await store.get()).toBe("a-key-saved-long-ago");
    await store.set("a-key-saved-today-1");
    expect(keychain.items.get(KEYCHAIN_SERVICE + "/assistant")).toBe("a-key-saved-today-1");
    expect(await store.get()).toBe("a-key-saved-today-1");
    await store.delete();
    expect(keychain.deleted).toEqual([
      KEYCHAIN_SERVICE + "/assistant",
      LEGACY_KEYCHAIN_SERVICE + "/assistant",
    ]);
    expect(await store.saved()).toBe(false);
    expect(await store.get()).toBeNull();
  });

  test("is found under the old service for the keys of the providers too", async () => {
    const keychain = new FakeKeychain();
    keychain.items.set(LEGACY_KEYCHAIN_SERVICE + "/mistral", "a-key-of-a-provider-1");
    const providers = new KeychainSecretStore(keychain.run, KEYCHAIN_SERVICE, "mistral");
    expect(await providers.get()).toBe("a-key-of-a-provider-1");
  });

  test("is never looked for under the old service for the other services of the app", async () => {
    const keychain = new FakeKeychain();
    keychain.items.set(LEGACY_KEYCHAIN_SERVICE + "/bot", "a-token-of-a-bot-123");
    const telegram = new KeychainSecretStore(keychain.run, "thinnytt.telegram", "bot");
    expect(await telegram.saved()).toBe(false);
    expect(await telegram.get()).toBeNull();
  });

  test("reports a failed write even when an old entry exists", async () => {
    const keychain = new FakeKeychain();
    keychain.items.set(LEGACY_KEYCHAIN_SERVICE + "/assistant", "a-key-saved-long-ago");
    // The tool says yes to the write and writes nothing.
    const store = new KeychainSecretStore(
      async (args, stdin) => (args[0] === "-i" ? { exitCode: 0, stdout: "" } : keychain.run(args, stdin)),
    );
    await expect(store.set("a-key-saved-today-2")).rejects.toThrow("keychain write failed");
  });
});
