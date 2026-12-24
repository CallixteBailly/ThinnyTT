import type { Database } from "bun:sqlite";
import type { CommandRecord, HookEventName, HookFireOutcome, HookFireRecord, HookRecord } from "@thinnytt/shared";

type Row = { data: string };
const decode = <T>(row: Row | null): T | null => row ? JSON.parse(row.data) : null;

/** Keep authoring data separate from the event ledger. Reserve a fire before starting any I/O. */
export class AutomationDatabase {
  constructor(private readonly db: Database) {
    if (!db.query<{ name: string }, []>("PRAGMA table_info(sessions)").all().some(row => row.name === "hook_depth")) {
      db.exec("ALTER TABLE sessions ADD COLUMN hook_depth INTEGER NOT NULL DEFAULT 0");
    }
    db.exec(`
      CREATE TABLE IF NOT EXISTS hooks (
        id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE, event TEXT NOT NULL, data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS hooks_event ON hooks(event);
      CREATE TABLE IF NOT EXISTS hook_fires (
        id TEXT PRIMARY KEY, hook_id TEXT NOT NULL, occurrence TEXT NOT NULL, event TEXT NOT NULL,
        session_id TEXT, outcome TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(hook_id, occurrence)
      );
      CREATE INDEX IF NOT EXISTS hook_window ON hook_fires(hook_id, created_at);
      CREATE TABLE IF NOT EXISTS hook_occurrences (
        hook_id TEXT NOT NULL, occurrence TEXT NOT NULL, created_at TEXT NOT NULL,
        PRIMARY KEY (hook_id, occurrence)
      ) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS hook_occurrence_window ON hook_occurrences(hook_id, created_at);
      INSERT OR IGNORE INTO hook_occurrences (hook_id, occurrence, created_at)
        SELECT hook_id, occurrence, created_at FROM hook_fires;
      CREATE TABLE IF NOT EXISTS commands (
        id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, data TEXT NOT NULL
      );
    `);
  }

  setDepth(id: string, depth: number) {
    this.db.run("UPDATE sessions SET hook_depth = ? WHERE id = ?", [depth, id]);
  }

  hooks(event?: HookEventName): HookRecord[] {
    const rows = event
      ? this.db.query<Row, [string]>("SELECT data FROM hooks WHERE event = ? ORDER BY name").all(event)
      : this.db.query<Row, []>("SELECT data FROM hooks ORDER BY name").all();
    return rows.map(row => JSON.parse(row.data));
  }

  hook(id: string) {
    return decode<HookRecord>(this.db.query<Row, [string]>("SELECT data FROM hooks WHERE id = ?").get(id));
  }

  onHooksChanged?: (hookId: string) => void;

  private notifyHookChanged(hookId: string): void {
    try {
      this.onHooksChanged?.(hookId);
    } catch {
      // A listener failure does not change a committed hook write.
    }
  }

  private writeHook(hook: HookRecord): void {
    this.db.run(`INSERT INTO hooks (id, name, event, data) VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, event = excluded.event, data = excluded.data`,
    [hook.id, hook.name, hook.event, JSON.stringify(hook)]);
  }

  saveHook(hook: HookRecord) {
    this.writeHook(hook);
    this.notifyHookChanged(hook.id);
    return hook;
  }

  deleteHook(id: string) {
    const deleted = this.db.transaction(() => {
      const row = this.hook(id);
      this.db.run("DELETE FROM hook_fires WHERE hook_id = ?", [id]);
      this.db.run("DELETE FROM hook_occurrences WHERE hook_id = ?", [id]);
      this.db.run("DELETE FROM hooks WHERE id = ?", [id]);
      return row;
    })();
    if (deleted) this.notifyHookChanged(id);
    return deleted;
  }

  fires(hookId: string): HookFireRecord[] {
    return this.db.query<Omit<HookFireRecord, "outcome"> & { outcome: string }, [string]>(`
      SELECT id, hook_id AS hookId, event, session_id AS sessionId, outcome, created_at AS createdAt
      FROM hook_fires WHERE hook_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 50`
    ).all(hookId).map(row => ({ ...row, outcome: JSON.parse(row.outcome) }));
  }

  reserve(hook: HookRecord, key: string, sessionId: string | null, now: number): string | null {
    const reserved = this.db.transaction(() => {
      const current = this.hook(hook.id);
      if (!current?.enabled || current.updatedAt !== hook.updatedAt) return null;
      const count = (hours: number) => this.db.query<{ n: number }, [string, string]>(
        "SELECT COUNT(*) AS n FROM hook_occurrences WHERE hook_id = ? AND created_at > ?"
      ).get(hook.id, new Date(now - 3_600_000 * hours).toISOString())!.n;
      if (count(1) >= 6 || count(24) >= 20) return null;
      const at = new Date(now).toISOString();
      const reservation = this.db.run(`INSERT INTO hook_occurrences (hook_id, occurrence, created_at)
        VALUES (?, ?, ?) ON CONFLICT(hook_id, occurrence) DO NOTHING`, [hook.id, key, at]);
      if (!reservation.changes) return null;
      const id = crypto.randomUUID();
      const pending: HookFireOutcome = { kind: hook.action.kind, ok: false, detail: "No result yet" };
      this.db.run(`INSERT INTO hook_fires (id, hook_id, occurrence, event, session_id, outcome, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`, [id, hook.id, key, hook.event, sessionId, JSON.stringify(pending), at]);
      this.writeHook({ ...current, firedCount: current.firedCount + 1, lastFiredAt: at });
      this.db.run(`DELETE FROM hook_fires WHERE hook_id = ? AND id NOT IN (
        SELECT id FROM hook_fires WHERE hook_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 50)`, [hook.id, hook.id]);
      return id;
    }).immediate();
    if (reserved) this.notifyHookChanged(hook.id);
    return reserved;
  }

  finish(id: string, outcome: HookFireOutcome) {
    const finished = this.db.query<{ hookId: string }, [string, string]>(
      "UPDATE hook_fires SET outcome = ? WHERE id = ? RETURNING hook_id AS hookId"
    ).get(JSON.stringify(outcome), id);
    if (finished) this.notifyHookChanged(finished.hookId);
  }

  onCommandsChanged?: () => void;

  commands(): CommandRecord[] {
    return this.db.query<Row, []>("SELECT data FROM commands ORDER BY name").all().map(row => JSON.parse(row.data));
  }

  command(id: string) {
    return decode<CommandRecord>(this.db.query<Row, [string]>("SELECT data FROM commands WHERE id = ?").get(id));
  }

  namedCommand(name: string) {
    return decode<CommandRecord>(this.db.query<Row, [string]>("SELECT data FROM commands WHERE name = ?").get(name));
  }

  saveCommand(command: CommandRecord) {
    this.db.run(`INSERT INTO commands (id, name, data) VALUES (?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET data = excluded.data`, [command.id, command.name, JSON.stringify(command)]);
    this.onCommandsChanged?.();
    return command;
  }

  deleteCommand(id: string) {
    const row = this.command(id);
    this.db.run("DELETE FROM commands WHERE id = ?", [id]);
    if (row) this.onCommandsChanged?.();
    return row;
  }
}
