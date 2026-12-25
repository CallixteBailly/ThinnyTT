/**
 * The bench of the voice (D6): it builds the daemon in memory (a temporary database, a stand-in
 * helper, a stub model that answers after 1200 ms) and sends thirty requests by scenario over
 * the real routes and socket. It prints two tables, each with the p50, the p95 and n by scenario:
 * what the daemon alone does from the transcript ready, then what the owner feels from the end
 * of his last spoken word. The raw summaries go to --out <file> as JSON lines.
 *
 * Usage, from the root of the repository:
 *   bun scripts/bench-voice.ts [--endpoint-ms 1200] [--stt-ms 0] [--no-live] [--out <file>]
 *
 * --endpoint-ms models the silence the shell waits for after the last word (1200 ms with the
 * round, 1800 ms before it). --stt-ms models the transcript of Apple on the device (0 ms: the
 * transcript is ready at once). --no-live sends no partial: the figures of a tree without the
 * live shortcut, and the script tolerates a daemon that ignores voice.partial (it then reports
 * no live action for scroll_live).
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentAdapter, AgentAvailability, AgentType, StartTurnOptions, TurnHandle, TurnResult } from "../packages/daemon/src/adapters/types";
import { ComputerUseService } from "../packages/daemon/src/computer-use";
import { ThinnyDatabase } from "../packages/daemon/src/db";
import { AssistantSupervisor } from "../packages/daemon/src/assistant";
import { ThinnyOrchestrator } from "../packages/daemon/src/orchestrator";
import { createDaemonServer, type DaemonServerHandle } from "../packages/daemon/src/server";
import { TtsEngine } from "../packages/daemon/src/tts";
import { TtsVoiceStore } from "../packages/daemon/src/tts-voices";

/** The stub model answers every turn after this long. */
const MODEL_DELAY_MS = 1200;
/** The stand-in helper answers every Computer Use command after this long. */
const HELPER_DELAY_MS = 5;
/** How long the owner still voices after the word of a live shortcut, so the action passes
 * before the end of his speech (the grace is 600 ms for "descends"). */
const TRAILING_SPEECH_MS = 900;
const REQUESTS_PER_SCENARIO = 30;

function flag(name: string): string | null {
  const index = process.argv.indexOf(name);
  if (index < 0 || index + 1 >= process.argv.length) return null;
  return process.argv[index + 1] ?? null;
}

function numberFlag(name: string, fallback: number): number {
  const raw = Number.parseInt(flag(name) ?? "", 10);
  return Number.isFinite(raw) && raw >= 0 ? raw : fallback;
}

const endpointMs = numberFlag("--endpoint-ms", 1200);
const sttMs = numberFlag("--stt-ms", 0);
const noLive = process.argv.includes("--no-live");
const outPath = flag("--out");
/** Thirty by scenario for the real figures; a smaller --requests only warms the bench up. */
const requestsPerScenario = Math.max(1, numberFlag("--requests", REQUESTS_PER_SCENARIO));

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

/** The lane of the supervisor, faked: one JSON reply after MODEL_DELAY_MS (as assistant.test.ts does). */
class StubModelAdapter implements AgentAdapter {
  public readonly agentType: AgentType = "claude";
  public calls = 0;

  public async detect(): Promise<AgentAvailability> {
    return {
      agentType: this.agentType,
      installed: true,
      binaryPath: "/stub/bin/claude",
      acpAvailable: false,
      version: "0.0.0-stub",
    };
  }

  public async discoverSessions() {
    return [];
  }

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    this.calls += 1;
    return {
      handle: { cancel: async () => undefined },
      resultPromise: (async () => {
        await sleep(MODEL_DELAY_MS);
        const text = JSON.stringify({ reply: "Bien.", tool: null, args: {} });
        opts.callbacks.onDelta?.(text);
        return {
          ok: true,
          nativeSessionId: opts.nativeSessionId ?? `stub-native-${this.calls}`,
          outputText: text,
          summary: text,
        };
      })(),
    };
  }
}

interface Sample {
  scenario: string;
  requestId: string;
  clocks: Record<string, number>;
}

function readSummary(runsDir: string, requestId: string): Record<string, number> {
  const path = join(runsDir, `voice-${requestId}.jsonl`);
  if (!existsSync(path)) return {};
  let clocks: Record<string, number> = {};
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    try {
      const parsed = JSON.parse(trimmed) as { t?: string; clocks?: Record<string, number> };
      if (parsed.t === "summary" && parsed.clocks) clocks = parsed.clocks;
    } catch {
      // A half-written line is skipped: the summary of before stands.
    }
  }
  return clocks;
}

function percentile(sorted: number[], p: number): number {
  const index = Math.max(0, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.min(sorted.length - 1, index)] as number;
}

function cell(values: number[]): string {
  if (values.length === 0) return "-";
  const sorted = [...values].sort((a, b) => a - b);
  return `${Math.round(percentile(sorted, 50))} / ${Math.round(percentile(sorted, 95))}`;
}

const SCENARIOS: ReadonlyArray<{ name: string; order: string; live: boolean }> = [
  { name: "scroll_live", order: "descends", live: true },
  { name: "scroll_end", order: "descends un peu", live: false },
  { name: "turn", order: "quel temps fait-il aujourd'hui", live: false },
];

async function main(): Promise<void> {
  const tmpDir = mkdtempSync(join(tmpdir(), "thinnytt-bench-voice-"));
  const runsDir = join(tmpDir, "runs");
  let handle: DaemonServerHandle | null = null;
  let orchestrator: ThinnyOrchestrator | null = null;
  const samples: Sample[] = [];
  try {
    const db = new ThinnyDatabase(join(tmpDir, "bench.sqlite"));
    db.updateSettings({
      computerUseEnabled: true,
      assistantProvider: "local-cli",
      assistantModel: "claude",
      defaultAgent: "claude",
    });
    const stubModel = new StubModelAdapter();
    const service = new ComputerUseService({
      getConfig: () => ({ enabled: true, requireApproval: false }),
      runner: async () => {
        await sleep(HELPER_DELAY_MS);
        return { exitCode: 0, stdout: JSON.stringify({ ok: true }), stderr: "" };
      },
    });
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      computerUse: service,
      adapters: { claude: stubModel },
      voiceRunsDir: runsDir,
    });
    const assistant = new AssistantSupervisor(orchestrator);
    const tts = new TtsEngine({
      homeDir: tmpDir,
      voices: new TtsVoiceStore(orchestrator.db, join(tmpDir, "tts")),
      settings: () => orchestrator.db.getSettings(),
    });
    handle = await createDaemonServer({ port: 0, writeDaemonJson: false, orchestrator, assistant, tts });
    const headers = { Authorization: `Bearer ${handle.token}`, "Content-Type": "application/json" };

    // The socket, for the partials: never opened in --no-live, so a daemon without the live
    // shortcut (or a message it ignores) costs nothing.
    let ws: WebSocket | null = null;
    if (!noLive) {
      ws = new WebSocket(handle.wsUrl);
      await new Promise<void>((resolveReady, rejectReady) => {
        const timer = setTimeout(() => rejectReady(new Error("WS connect timeout")), 5000);
        ws!.onmessage = (ev) => {
          const parsed = JSON.parse(String(ev.data)) as { type?: string };
          if (parsed.type === "snapshot") {
            clearTimeout(timer);
            resolveReady();
          }
        };
        ws!.onerror = () => {
          clearTimeout(timer);
          rejectReady(new Error("WS error"));
        };
      });
    }

    console.log(
      `simulator: stub model (${MODEL_DELAY_MS} ms), stand-in helper, endpoint ${endpointMs} ms` +
        (sttMs > 0 ? `, stt ${sttMs} ms` : "") +
        (noLive ? ", no live shortcut" : ""),
    );

    for (const scenario of SCENARIOS) {
      for (let index = 0; index < requestsPerScenario; index += 1) {
        // The shell the bench models: the word ends, the owner keeps voicing a moment (for the
        // live scenario), the shell waits for its silence, then the transcript is committed.
        const start = Date.now();
        const requestId = `bench-${scenario.name.replaceAll("_", "")}-${String(index).padStart(2, "0")}-${start}`;
        const speechEndedAt = start + (scenario.live ? TRAILING_SPEECH_MS : 0);
        const commitAt = speechEndedAt + endpointMs + sttMs;
        if (ws && scenario.live) {
          ws.send(JSON.stringify({ type: "voice.partial", requestId, text: scenario.order, seq: 1, at: start }));
        }
        await sleep(commitAt - Date.now());
        const res = await fetch(`${handle.baseUrl}/api/assistant/message`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            text: scenario.order,
            source: "voice",
            requestId,
            startedBy: "hotkey_tap",
            speechEndedAt,
            committedAt: Date.now(),
          }),
        });
        if (res.status !== 200) {
          throw new Error(`the order of ${scenario.name} failed: HTTP ${res.status}`);
        }
        await res.json();
        const clocks = readSummary(runsDir, requestId);
        samples.push({ scenario: scenario.name, requestId, clocks });
      }
    }
    if (ws) ws.close();
  } finally {
    if (handle) await handle.stop();
    if (orchestrator) await orchestrator.shutdown();
    rmSync(tmpDir, { recursive: true, force: true });
  }

  if (outPath) {
    writeFileSync(outPath, samples.map((sample) => JSON.stringify(sample)).join("\n") + "\n", "utf8");
    console.log(`resumes bruts ecrits dans ${outPath}`);
  }

  // The two tables. Daemon alone: from the transcript ready. Owner: from the end of his speech,
  // which is what the clocks of D4 already count.
  const byScenario = new Map<string, Sample[]>();
  for (const sample of samples) {
    const list = byScenario.get(sample.scenario) ?? [];
    list.push(sample);
    byScenario.set(sample.scenario, list);
  }
  const measure = (list: Sample[], clock: string, fromTranscript: boolean): number[] =>
    list
      .map((sample) => {
        const value = sample.clocks[clock];
        if (typeof value !== "number") return Number.NaN;
        return fromTranscript && typeof sample.clocks.transcript === "number" ? value - sample.clocks.transcript : value;
      })
      .filter((value) => Number.isFinite(value));

  // The note travels on the scroll_live lines only when the live shortcut ran: without it the
  // action happens at the commit, as it did before the round.
  const noteLive = noLive ? "" : "  (l'action passe pendant la parole: grace de 600 ms)";

  console.log("");
  console.log("Le demon seul, de la transcription prete a:");
  console.log("scenario        n   action (p50 / p95)     reponse (p50 / p95)");
  for (const [name, list] of byScenario) {
    const action = cell(measure(list, "action", true));
    const answer = cell(measure(list, "answer", true));
    console.log(
      name.padEnd(15) + String(list.length).padStart(3) + "   " +
        action.padEnd(22) + answer.padEnd(22) + (name === "scroll_live" ? noteLive : ""),
    );
  }

  console.log("");
  console.log("Comme le proprietaire la vit, depuis la fin de son dernier mot:");
  console.log("scenario        n   action (p50 / p95)     reponse (p50 / p95)");
  for (const [name, list] of byScenario) {
    const action = cell(measure(list, "action", false));
    const answer = cell(measure(list, "answer", false));
    console.log(
      name.padEnd(15) + String(list.length).padStart(3) + "   " +
        action.padEnd(22) + answer.padEnd(22) + (name === "scroll_live" ? noteLive : ""),
    );
  }
}

await main();
