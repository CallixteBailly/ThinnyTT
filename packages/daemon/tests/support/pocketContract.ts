import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_CAPABILITIES,
  type AgentAvailability,
  type AgentCapabilities,
  type AgentType,
  type ServerEvent,
} from "@thinnytt/shared";
import type { AgentAdapter, DiscoveredSession, StartTurnOptions, TurnCallbacks, TurnHandle, TurnResult } from "../../src/adapters/types";
import { startQuietServer, type QuietServer } from "./quietServer";

/** The folder of the specimens: the Kotlin tests of the core read it. */
export const FIXTURES_DIR = join(import.meta.dir, "..", "..", "..", "..", "android", "core", "src", "test", "resources", "daemon");

export const FIXTURE_FILES = [
  "glance.json",
  "sessions.json",
  "session-detail.json",
  "schedules.json",
  "schedule-runs.json",
  "projects.json",
  "snapshot.json",
  "ws-events.json",
  "assistant-reply.json",
  "assistant-message.json",
] as const;

/**
 * An agent that follows the scenario of the contract: a line of answer, a reasoning, a tool call
 * and its result, a result without its call (such rows are read in the transcripts the daemon
 * imports), then an approval it waits for, and a last line once it is decided.
 */
export class ScenarioAdapter implements AgentAdapter {
  public readonly agentType: AgentType = "claude";
  /** The task runs it without its owner, and the scenario needs the approval and the reasoning. */
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES, unattended: true, approvals: true, thinking: true };

  public async detect(): Promise<AgentAvailability> {
    return { agentType: "claude", installed: true, binaryPath: "/mock/claude", acpAvailable: false, version: "1.0.0" };
  }

  public async discoverSessions(): Promise<DiscoveredSession[]> {
    return [];
  }

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    const callbacks: TurnCallbacks | undefined = opts.callbacks;
    callbacks?.onMessage?.({ role: "assistant", content: "Je releve les niveaux du jardin.", kind: "text" });
    callbacks?.onThinkingDelta?.("Le capteur repond par le fichier du matin.");
    callbacks?.onMessage?.({ role: "assistant", content: "", kind: "tool_call", toolName: "search", toolInput: "{\"pattern\":\"niveau\"}", toolStatus: "running", toolCallId: "call-1" });
    callbacks?.onMessage?.({ role: "tool", content: "niveau.txt: 12 cm", kind: "tool_result", toolName: "search", toolStatus: "success", toolCallId: "call-1", toolOutput: "niveau.txt: 12 cm" });
    callbacks?.onMessage?.({ role: "tool", content: "recherche terminee", kind: "tool_result", toolName: "search", toolStatus: "success", toolCallId: "call-2", toolOutput: "rien d'autre a lire" });
    return {
      handle: { cancel: async () => undefined },
      resultPromise: (async () => {
        const decision = await callbacks?.onApprovalRequest?.({
          toolName: "Bash",
          description: "Lire le capteur du jardin",
          payload: { command: "cat niveau.txt" },
        });
        callbacks?.onMessage?.({ role: "assistant", content: decision === "allow" ? "Releve fait : 12 cm." : "Releve refuse.", kind: "text" });
        return { ok: true, nativeSessionId: "native-scenario", outputText: "Releve fait : 12 cm.", summary: "Releve fait : 12 cm." };
      })(),
    };
  }
}

/** A paired phone on the second ear of a daemon of test, after the scenario ran. */
export interface PocketRig {
  server: QuietServer;
  port: number;
  sessionId: string;
  scheduleId: string;
  /** The token of the paired phone, to open another socket as the first. */
  deviceToken: string;
  /** The answer of the order to the assistant the scenario made, route shape with its `message`. */
  assistantReply: Record<string, unknown>;
  frames: ServerEvent[];
  socket: WebSocket;
  call(method: string, path: string, body?: unknown): Promise<Response>;
  answer(method: string, path: string, body?: unknown): Promise<unknown>;
  close(): Promise<void>;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Every wait of the scenario shares one limit: a process that carries the whole suite runs far
 * slower than a lone file, and a phase that misses its beat must still be given its chance.
 */
const SCENARIO_WAIT_LIMIT_MS = 20_000;

/** Waits for a condition, 20 ms at a time; throws when it never comes. */
async function until(condition: () => boolean, what: string, limitMs = SCENARIO_WAIT_LIMIT_MS): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > limitMs) throw new Error(`the scenario did not reach: ${what}`);
    await wait(20);
  }
}

/** Waits until the link stays quiet: no new frame for `quietMs`, at most `limitMs`. */
async function untilQuiet(frames: ServerEvent[], quietMs: number, limitMs = SCENARIO_WAIT_LIMIT_MS): Promise<void> {
  let seen = frames.length;
  let quietSince = Date.now();
  const start = quietSince;
  while (Date.now() - start < limitMs) {
    await wait(20);
    if (frames.length !== seen) {
      seen = frames.length;
      quietSince = Date.now();
    } else if (Date.now() - quietSince >= quietMs) {
      return;
    }
  }
  throw new Error("the link of the scenario never stayed quiet");
}

/**
 * The scenario: one project, one session that runs, waits for an approval and is allowed, one task
 * run once by hand (its run asks an approval too, allowed the same way), a message the Mac sends to
 * the phone alone, and one order to the assistant answered by the deterministic command `/status`
 * (the quiet agents launch no model, and this order is served without one).
 */
export async function pocketScenario(): Promise<PocketRig> {
  const server = await startQuietServer({ adapters: { claude: new ScenarioAdapter() }, remoteHostname: "127.0.0.1" });
  // The scenario lives under the mode "ask": an approval of a turn waits for a decision, as the
  // contract reads it. The default of the daemon answers by itself and waits for no one.
  server.db.saveSettingsPatch({ agentApprovals: "ask" });
  const garden = server.project("Jardin");
  const port = await server.ear.start(0);
  const asked = (await (await server.call("POST", "/api/remote")).json()) as { remote: { pairing: { code: string } } };
  const paired = await fetch(`http://127.0.0.1:${port}/pair`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: asked.remote.pairing.code, name: "Telephone de test" }),
  });
  if (paired.status !== 200) throw new Error(`the daemon refused POST /pair: ${paired.status}`);
  const linked = (await paired.json()) as { deviceToken: string; device: { id: string } };
  const token = linked.deviceToken;
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const call = (method: string, path: string, body?: unknown): Promise<Response> =>
    fetch(`http://127.0.0.1:${port}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  // A refusal captured as a body would fail later as a confusing diff of shapes: say it at once.
  const answer = async (method: string, path: string, body?: unknown): Promise<unknown> => {
    const response = await call(method, path, body);
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`the daemon refused ${method} ${path}: ${response.status}`);
    }
    return response.json();
  };
  const frames: ServerEvent[] = [];
  // Bun reads the headers of the options; the DOM type of the lib knows the array of protocols alone.
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Authorization: `Bearer ${token}` } } as never);
  socket.addEventListener("message", (event) => {
    frames.push(JSON.parse(typeof event.data === "string" ? event.data : String(event.data)) as ServerEvent);
  });
  await until(() => frames.some((frame) => frame.type === "snapshot"), "the first snapshot of the link");
  const created = (await answer("POST", "/api/sessions", { projectId: garden.record.id, agentType: "claude", title: "Veille du jardin", prompt: "Releve les niveaux du jardin" })) as { session: { id: string } };
  const sessionId = created.session.id;
  const allowPending = async (): Promise<void> => {
    await until(() => server.db.listApprovals("pending").length > 0, "an approval that waits");
    for (const approval of server.db.listApprovals("pending")) {
      await call("POST", `/api/approvals/${approval.id}/resolve`, { decision: "allow" });
    }
  };
  await allowPending();
  // The frames of a turn all leave in the same breath as the change of its status: once the
  // session is no longer running, the link holds everything the turn said.
  await until(() => server.db.getSession(sessionId)?.status !== "running", "the end of the turn of the session");
  const scheduled = (await answer(
    "POST",
    "/api/schedules",
    { title: "Veille du matin", prompt: "Releve les nouveautes du projet", agentType: "claude", projectId: garden.record.id, timing: { kind: "daily", time: "08:00" } },
  )) as { schedule: { id: string } };
  const scheduleId = scheduled.schedule.id;
  const ran = (await answer("POST", `/api/schedules/${scheduleId}/run`)) as { run: { sessionId: string | null } };
  const runSessionId = ran.run.sessionId;
  await allowPending();
  if (runSessionId) {
    await until(() => server.db.getSession(runSessionId)?.status !== "running", "the end of the turn of the task");
  }
  // A message the Mac sends to this phone alone, from the side of the owner.
  await server.call("POST", `/api/remote/devices/${linked.device.id}/notify`, { title: "ThinnyTT", body: "Message d'essai" });
  // One order to the assistant, through the ear: the quiet agents launch no model, so the
  // deterministic command `/status` answers, and the route builds its real shape without one.
  const orderFrames = frames.length;
  const assistantReply = (await answer("POST", "/api/assistant/message", { text: "/status", language: "fr" })) as Record<string, unknown>;
  // The frames of the order and of its answer leave around the HTTP reply: wait for both, then
  // for a quiet period, so the tail of the scenario is in before the capture, slow machine or not.
  await until(
    () => frames.slice(orderFrames).filter((frame) => frame.type === "assistant.message").length >= 2,
    "the message of the order and the answer of the assistant",
  );
  await untilQuiet(frames, 200);
  return {
    server,
    port,
    sessionId,
    scheduleId,
    deviceToken: token,
    assistantReply,
    frames,
    socket,
    call,
    answer,
    close: async () => {
      socket.close();
      await server.stop();
    },
  };
}

/**
 * The snapshot a second socket reads once the scenario is over: the state as it stayed, where
 * the first socket saw an empty world, its snapshot having come on open.
 */
export async function endSnapshot(rig: PocketRig): Promise<ServerEvent | undefined> {
  // Bun reads the headers of the options; the DOM type of the lib knows the array of protocols alone.
  const socket = new WebSocket(`ws://127.0.0.1:${rig.port}/ws`, { headers: { Authorization: `Bearer ${rig.deviceToken}` } } as never);
  const frames: ServerEvent[] = [];
  socket.addEventListener("message", (event) => {
    frames.push(JSON.parse(typeof event.data === "string" ? event.data : String(event.data)) as ServerEvent);
  });
  try {
    await until(() => frames.some((frame) => frame.type === "snapshot"), "the snapshot of the end of the scenario");
    return frames.find((frame) => frame.type === "snapshot");
  } finally {
    socket.close();
  }
}

const ID_KEYS = /^(id|.*Id|.*Hash)$/;
/** The exact keys whose value is an instant: read as one fixed instant, the same from run to run. */
const TIME_KEYS = new Set([
  "at",
  "createdAt",
  "updatedAt",
  "lastActivityAt",
  "statusSince",
  "scheduledFor",
  "lastRunAt",
  "nextRunAt",
  "endedAt",
  "launchedAt",
  "resolvedAt",
  "generatedAt",
  "closedAt",
  "archivedAt",
  "recapAt",
]);
const PATH_KEYS = /^(cwd|path|worktreePath)$/;
const NUMBER_KEYS = /^(lastTurnMs|durationMs)$/;

/**
 * The same answer from one run to the next: ids, times, paths and durations read as fixed
 * values. One call of the top level is one document: within it, every distinct value read
 * under a key that matches ID_KEYS takes its own placeholder, in order of first appearance
 * ("<id>", then "<id-2>", "<id-3>", and so on), and a value met again keeps its placeholder,
 * so a session and the sessionId of its messages read the same. The registry lives for the
 * traversal alone, and the private recursion below carries it.
 */
export function normalized(value: unknown, key = ""): unknown {
  return normalize(value, key, new Map<string, string>());
}

/** The recursion of [normalized]: the same rules, over one shared registry of ids. */
function normalize(value: unknown, key: string, ids: Map<string, string>): unknown {
  if (Array.isArray(value)) return value.map((entry) => normalize(entry, "", ids));
  if (value === null || typeof value !== "object") {
    if (typeof value === "string") {
      if (ID_KEYS.test(key)) {
        const known = ids.get(value);
        if (known !== undefined) return known;
        const given = ids.size === 0 ? "<id>" : `<id-${ids.size + 1}>`;
        ids.set(value, given);
        return given;
      }
      if (TIME_KEYS.has(key)) return "2026-01-01T00:00:00.000Z";
      if (PATH_KEYS.test(key)) return "<path>";
    }
    if (typeof value === "number" && NUMBER_KEYS.test(key)) return 0;
    return value;
  }
  const out: Record<string, unknown> = {};
  for (const [name, entry] of Object.entries(value as Record<string, unknown>)) {
    out[name] = normalize(entry, name, ids);
  }
  return out;
}

/** The type of a value in the words of JSON: an array is not an object, null holds alone. */
function jsonType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

/** The type with its article, as the reason of a gap names it ("a string", "null"). */
function namedType(value: unknown): string {
  const kind = jsonType(value);
  if (kind === "null" || kind === "undefined") return kind;
  return kind === "array" || kind === "object" ? `an ${kind}` : `a ${kind}`;
}

/** True for a frame of the link: an object that carries the string `type` of its event. */
function isFrame(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" && value !== null && !Array.isArray(value) && typeof (value as Record<string, unknown>).type === "string"
  );
}

/**
 * The frames of the link leave in no order: every frame of the specimen must find in the answer a
 * frame of the same `type` that no frame of the specimen took yet, and the answer may hold more
 * frames, even of a type the specimen does not know.
 */
function uncoveredFrames(specimen: unknown[], answer: unknown[], path: string): string | null {
  const taken = new Set<number>();
  for (let index = 0; index < specimen.length; index += 1) {
    const want = specimen[index];
    // The caller checked that every element of the specimen is a frame.
    if (!isFrame(want)) continue;
    const kind = want.type as string;
    let gap: string | null = null;
    let covered = false;
    for (let seat = 0; seat < answer.length; seat += 1) {
      if (taken.has(seat)) continue;
      const got = answer[seat];
      if (!isFrame(got) || (got.type as string) !== kind) continue;
      const miss = uncovered(want, got, `${path}[${index}]`);
      if (miss === null) {
        taken.add(seat);
        covered = true;
        break;
      }
      if (gap === null) gap = miss;
    }
    if (!covered) return gap ?? `${path}[${index}] has no frame of the type ${kind} in the answer`;
  }
  return null;
}

/**
 * Null when the answer covers the specimen; else the path of the first key missing or retyped,
 * with the reason. The shape alone binds: a key of the specimen must exist in the answer with the
 * same JSON type, while a key the answer adds and a value that changes are free. An array whose
 * elements are frames (objects that carry a string `type`, the frames of ws-events.json) compares
 * without its order.
 */
export function uncovered(specimen: unknown, answer: unknown, path = "$"): string | null {
  if (jsonType(specimen) !== jsonType(answer)) {
    return `${path} is ${namedType(answer)}, the specimen holds ${namedType(specimen)}`;
  }
  if (Array.isArray(specimen)) {
    // The types already agreed: the answer is an array like the specimen.
    const given = answer as unknown[];
    if (specimen.length > 0 && given.length === 0) return `${path} has no element`;
    if (specimen.every(isFrame)) return uncoveredFrames(specimen, given, path);
    const shared = Math.min(specimen.length, given.length);
    for (let index = 0; index < shared; index += 1) {
      const gap = uncovered(specimen[index], given[index], `${path}[${index}]`);
      if (gap) return gap;
    }
    return null;
  }
  if (typeof specimen === "object" && specimen !== null) {
    const source = specimen as Record<string, unknown>;
    const reply = answer as Record<string, unknown>;
    for (const member of Object.keys(source)) {
      if (reply[member] === undefined) return `${path}.${member} is missing`;
      const gap = uncovered(source[member], reply[member], `${path}.${member}`);
      if (gap) return gap;
    }
  }
  return null;
}

/**
 * The frames the scenario cannot produce, typed by the daemon itself. The text of the scenario
 * travels as whole messages (the quiet agent never streams an answer), so the pieces of an answer
 * in the text channel are told here; a piece of a spoken reply is told too, for it leaves the
 * model of the assistant alone, which the daemon of a test has not. The thinking deltas, the
 * assistant messages, the speech of a reply and the message to the phone are live frames of the
 * scenario.
 */
export const TOLD_EVENTS: ServerEvent[] = [
  { type: "session.stream_delta", payload: { sessionId: "s-specimen", delta: "Rele", done: false } },
  { type: "session.stream_delta", payload: { sessionId: "s-specimen", delta: "", done: false, reset: true } },
  { type: "assistant.reply_delta", payload: { delta: "Le jardin", language: "fr" } },
];

export function readFixture(file: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURES_DIR, file), "utf8"));
}

export function writeFixture(file: string, value: unknown): void {
  mkdirSync(FIXTURES_DIR, { recursive: true });
  writeFileSync(join(FIXTURES_DIR, file), `${JSON.stringify(normalized(value), null, 2)}\n`);
}

export function fixtureExists(file: string): boolean {
  return existsSync(join(FIXTURES_DIR, file));
}
