/**
 * The clocks of the voice (D4, D5): one JSONL file by request, the six clocks in ms since the end
 * of speech, the time of the transcript beside them, a summary at the end, and the percentiles of
 * the whole folder. The file never holds a word of the order, of a reply or of an application:
 * only counts, kinds and times. Every failure (folder missing, disk full) is kept in `lastError`
 * and never fails a request.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type {
  VoiceClockName,
  VoiceLatencyGroupName,
  VoiceLatencyGroup,
  VoiceLatencyReport,
  VoiceLatencyStat,
  VoiceStartedBy,
} from "@thinnytt/shared";

/** A requestId names a file: letters, digits and dashes alone, never a path. The socket messages
 * and the route of the assistant use the same shape, so a foreign id is dropped before any file. */
export const VOICE_REQUEST_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

export const VOICE_CLOCK_NAMES: readonly VoiceClockName[] = [
  "endpoint",
  "feedback",
  "pointer",
  "action",
  "answer",
  "done",
];

const GROUP_NAMES: readonly VoiceLatencyGroupName[] = ["shortcut_live", "shortcut", "turn"];
const DEFAULT_KEEP = 400;
const DEFAULT_PRUNE_EVERY = 50;
/** An ended request forgets its state in memory after this long: the file keeps everything. */
const STATE_TTL_MS = 5 * 60 * 1000;

/** How a request ended. Never carries a text: only counts and kinds. */
export interface VoiceRunEnd {
  speechEndedAt?: number;
  committedAt?: number;
  kind: "shortcut" | "turn";
  shortcutKind?: string;
  orderChars: number;
  model: string | null;
  ok: boolean;
  /** True when the decider dropped the order as not for him (D16). */
  ignored?: boolean;
}

export interface VoiceClockOpenMeta {
  startedAt: number;
  startedBy?: VoiceStartedBy;
  stt?: "local" | "cloud";
  wakeWord?: boolean;
}

type ClockKey = VoiceClockName | "transcript";

interface RequestState {
  requestId: string;
  startedAt: number;
  startedBy?: VoiceStartedBy;
  stt?: "local" | "cloud";
  wakeWord?: boolean;
  /** The first stamp of each clock wins. */
  clocks: Map<ClockKey, number>;
  endedAt: number | null;
}

interface SummaryLine {
  startedAt?: number;
  kind?: string;
  ignored?: boolean;
  clocks?: Record<string, unknown>;
}

/** The nearest-rank percentile of a sorted list. */
function nearestRank(sorted: number[], percentile: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.max(0, Math.ceil((percentile / 100) * sorted.length) - 1);
  return sorted[Math.min(sorted.length - 1, index)] as number;
}

export class VoiceClockRecorder {
  /** The last failure of the folder or of a write, for the doctor and the logs. */
  lastError: string | null = null;
  private readonly dir: string;
  private readonly now: () => number;
  private readonly keep: number;
  private readonly pruneEvery: number;
  private readonly states = new Map<string, RequestState>();
  /** The requests in the order they opened: the tie-break of the retention. */
  private readonly openOrder: string[] = [];
  private writes = 0;

  constructor(options: { dir: string; now?: () => number; keep?: number; pruneEvery?: number }) {
    this.dir = options.dir;
    this.now = options.now ?? Date.now;
    this.keep = options.keep ?? DEFAULT_KEEP;
    this.pruneEvery = Math.max(1, options.pruneEvery ?? DEFAULT_PRUNE_EVERY);
  }

  /** Runs a file operation: a failure is kept, never thrown. */
  private safe<T>(fn: () => T): T | undefined {
    try {
      return fn();
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error);
      return undefined;
    }
  }

  private filePath(requestId: string): string | null {
    if (!VOICE_REQUEST_ID_PATTERN.test(requestId)) return null;
    return join(this.dir, `voice-${requestId}.jsonl`);
  }

  /** Appends one JSON line; the folder is created on the first write, never before. */
  private append(requestId: string, line: Record<string, unknown>): void {
    const path = this.filePath(requestId);
    if (!path) return;
    const written = this.safe(() => {
      mkdirSync(this.dir, { recursive: true });
      appendFileSync(path, `${JSON.stringify(line)}\n`, "utf8");
      return true;
    });
    if (written !== true) return;
    this.writes += 1;
    if (this.writes % this.pruneEvery === 0) this.prune();
  }

  /** Forgets the states of the requests that ended long ago; the files keep everything. */
  private sweepStates(): void {
    const now = this.now();
    for (const [id, state] of this.states) {
      if (state.endedAt !== null && now - state.endedAt > STATE_TTL_MS) {
        this.states.delete(id);
        const idx = this.openOrder.indexOf(id);
        if (idx >= 0) this.openOrder.splice(idx, 1);
      }
    }
  }

  /** Opens the file of a request and writes its first line. No-op when already open: the meta
   * the commit brings fills what the live run did not know, and nothing more is written. */
  open(requestId: string, meta: VoiceClockOpenMeta): void {
    if (!VOICE_REQUEST_ID_PATTERN.test(requestId)) return;
    this.sweepStates();
    let state = this.states.get(requestId);
    if (!state) {
      state = {
        requestId,
        startedAt: meta.startedAt,
        startedBy: meta.startedBy,
        stt: meta.stt,
        wakeWord: meta.wakeWord,
        clocks: new Map(),
        endedAt: null,
      };
      this.states.set(requestId, state);
      this.openOrder.push(requestId);
      this.append(requestId, {
        t: "start",
        requestId,
        at: meta.startedAt,
        startedBy: meta.startedBy,
        stt: meta.stt,
        wakeWord: meta.wakeWord,
      });
      return;
    }
    if (state.startedBy === undefined && meta.startedBy !== undefined) state.startedBy = meta.startedBy;
    if (state.stt === undefined && meta.stt !== undefined) state.stt = meta.stt;
    if (state.wakeWord === undefined && meta.wakeWord !== undefined) state.wakeWord = meta.wakeWord;
  }

  /** Stamps a clock. The first stamp of a clock wins; a stamp on an unknown request is ignored. */
  stamp(requestId: string, clock: ClockKey, at?: number): void {
    if (!VOICE_REQUEST_ID_PATTERN.test(requestId)) return;
    const state = this.states.get(requestId);
    if (!state) return;
    const atMs = at ?? this.now();
    if (!state.clocks.has(clock)) state.clocks.set(clock, atMs);
    this.append(requestId, { t: "clock", requestId, clock, at: atMs });
  }

  /** Writes the summary: the clocks count from the end of speech when it is known, never zero
   * for a clock that does not apply, `endpoint` at the commit when both times are known. */
  end(requestId: string, end: VoiceRunEnd): void {
    if (!VOICE_REQUEST_ID_PATTERN.test(requestId)) return;
    const state = this.states.get(requestId);
    const clocks: Partial<Record<ClockKey, number>> = {};
    if (end.speechEndedAt !== undefined) {
      for (const [name, at] of state?.clocks ?? []) {
        clocks[name] = Math.round(at - end.speechEndedAt);
      }
      if (end.committedAt !== undefined && !state?.clocks.has("endpoint")) {
        clocks.endpoint = Math.round(end.committedAt - end.speechEndedAt);
      }
    }
    this.append(requestId, {
      t: "summary",
      requestId,
      startedAt: state?.startedAt ?? this.now(),
      startedBy: state?.startedBy,
      stt: state?.stt,
      wakeWord: state?.wakeWord,
      kind: end.kind,
      shortcutKind: end.shortcutKind,
      orderChars: end.orderChars,
      model: end.model,
      ok: end.ok,
      ignored: end.ignored,
      clocks,
    });
    if (state) state.endedAt = this.now();
  }

  /** The summaries of the folder, one by file: the last line of kind summary wins. */
  private readSummaries(): SummaryLine[] {
    if (!existsSync(this.dir)) return [];
    const names = this.safe(() => readdirSync(this.dir)) ?? [];
    const summaries: SummaryLine[] = [];
    for (const name of names) {
      if (!/^voice-[A-Za-z0-9-]{1,64}\.jsonl$/.test(name)) continue;
      const raw = this.safe(() => readFileSync(join(this.dir, name), "utf8"));
      if (raw === undefined) continue;
      let summary: SummaryLine | null = null;
      for (const line of raw.split("\n")) {
        const trimmed = line.trim();
        if (trimmed === "") continue;
        const parsed = this.safe(() => JSON.parse(trimmed) as Record<string, unknown>);
        if (parsed && parsed.t === "summary") summary = parsed as SummaryLine;
      }
      if (summary) summaries.push(summary);
    }
    return summaries;
  }

  /** The report of the last `days` days: three groups, the percentiles of each clock, and the
   * orders dropped as not for him counted apart. Works on an empty folder. */
  latency(days: number): VoiceLatencyReport {
    const nowMs = this.now();
    const cutoff = nowMs - days * 24 * 60 * 60 * 1000;
    const buckets = new Map<VoiceLatencyGroupName, { count: number; values: Map<ClockKey, number[]> }>();
    for (const name of GROUP_NAMES) buckets.set(name, { count: 0, values: new Map() });
    let ignored = 0;
    let oldest: number | null = null;
    for (const summary of this.readSummaries()) {
      const startedAt = summary.startedAt;
      if (typeof startedAt !== "number" || startedAt < cutoff) continue;
      if (oldest === null || startedAt < oldest) oldest = startedAt;
      if (summary.ignored === true) {
        ignored += 1;
        continue;
      }
      const actionValue = summary.clocks?.action;
      const group: VoiceLatencyGroupName =
        summary.kind === "turn"
          ? "turn"
          : typeof actionValue === "number" && actionValue < 0
            ? "shortcut_live"
            : "shortcut";
      const bucket = buckets.get(group);
      if (!bucket) continue;
      bucket.count += 1;
      for (const [name, value] of Object.entries(summary.clocks ?? {})) {
        if (typeof value !== "number" || !Number.isFinite(value)) continue;
        const list = bucket.values.get(name as ClockKey) ?? [];
        list.push(value);
        bucket.values.set(name as ClockKey, list);
      }
    }
    const groups: VoiceLatencyGroup[] = GROUP_NAMES.map((name) => {
      const bucket = buckets.get(name)!;
      const clocks: Partial<Record<ClockKey, VoiceLatencyStat>> = {};
      for (const [clock, values] of bucket.values) {
        const sorted = [...values].sort((a, b) => a - b);
        clocks[clock] = { p50: nearestRank(sorted, 50), p95: nearestRank(sorted, 95), n: sorted.length };
      }
      return { group: name, count: bucket.count, clocks };
    });
    return {
      groups,
      generatedAt: new Date(nowMs).toISOString(),
      ignored,
      since: oldest === null ? null : new Date(oldest).toISOString(),
    };
  }

  /** Keeps the newest `keep` files. Called after every `pruneEvery` write (D4). */
  private prune(): void {
    this.safe(() => {
      if (!existsSync(this.dir)) return;
      const names = readdirSync(this.dir).filter((name) => /^voice-[A-Za-z0-9-]{1,64}\.jsonl$/.test(name));
      if (names.length <= this.keep) return;
      const recency = new Map(this.openOrder.map((id, index) => [id, index]));
      const scored = names.map((name) => {
        let mtime = 0;
        try {
          mtime = statSync(join(this.dir, name)).mtimeMs;
        } catch {
          mtime = 0;
        }
        const id = name.slice("voice-".length, -".jsonl".length);
        return { name, mtime, order: recency.get(id) ?? -1 };
      });
      scored.sort((a, b) => b.mtime - a.mtime || b.order - a.order);
      for (const item of scored.slice(this.keep)) {
        this.safe(() => rmSync(join(this.dir, item.name), { force: true }));
      }
    });
  }
}
