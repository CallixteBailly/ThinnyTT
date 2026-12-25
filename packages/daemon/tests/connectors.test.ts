import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType, type ScheduleRecord } from "@thinnytt/shared";
import type { AgentAdapter, DiscoveredSession, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { OUTLOOK_CLIENT_ID_VAR, TELEGRAM_TOKEN_VAR, rerunReply, rerunRequest } from "../src/connectors";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { createDaemonServer, type DaemonServerHandle } from "../src/server";
import type { Fetcher } from "../src/telegram";
import { makeTtsEngine, type TtsEngineFixture } from "./support/ttsEngine";

// An invented token, written in two parts so that it reads as none: it opens nothing.
const TOKEN = ["123456789", "fake-telegram-bot-token-for-tests-only-0000"].join(":");

const task = (title: string): ScheduleRecord => ({
  id: `id-${title.toLowerCase()}`,
  title,
  prompt: title,
  agentType: "claude",
  projectId: null,
  cwd: null,
  timing: { kind: "daily", time: "07:26" },
  target: "reuse",
  enabled: true,
  sessionId: null,
  lastRunAt: null,
  nextRunAt: null,
  runCount: 0,
  createdAt: "2026-12-13T10:00:00.000Z",
  updatedAt: "2026-12-13T10:00:00.000Z",
});

describe("« relance » on the channel", () => {
  test("reads the task it names, capitals, accents and article aside, and nothing else", () => {
    expect(rerunRequest("relance")).toEqual({ title: null });
    expect(rerunRequest("Relance le résumé du matin")).toEqual({ title: "resume du matin" });
    expect(rerunRequest("Relance Test")).toEqual({ title: "test" });
    // A sentence that merely starts like it, or does not mention it, goes to the assistant.
    expect(rerunRequest("relance-moi plus tard")).toBeNull();
    expect(rerunRequest("Bonjour, le résumé du matin est prêt ?")).toBeNull();
    expect(rerunRequest("")).toBeNull();
  });

  test("reruns the task it names, and names the tasks when the name is unclear", async () => {
    const tasks = [task("Résumé du matin"), task("Test")];
    const run: string[] = [];
    const launch = async (target: ScheduleRecord) => {
      run.push(target.title);
      return true;
    };

    expect(await rerunReply({ title: "resume du matin" }, tasks, launch)).toBe("Je relance « Résumé du matin ».");
    expect(run).toEqual(["Résumé du matin"]);
    // Two tasks and no name: the choice is asked, nothing runs.
    expect(await rerunReply({ title: null }, tasks, launch)).toBe("Laquelle : Résumé du matin, Test ?");
    expect(await rerunReply({ title: "sauvegarde" }, tasks, launch)).toBe(
      "Aucune tâche ne s'appelle « sauvegarde ». Voici celles qui existent : Résumé du matin, Test.",
    );
    expect(run).toEqual(["Résumé du matin"]);
    // One task alone, and no name: it is the one.
    expect(await rerunReply({ title: null }, [tasks[0]!], launch)).toBe("Je relance « Résumé du matin ».");
    expect(await rerunReply({ title: null }, [], launch)).toBe("Aucune tâche planifiée.");
    // A task the scheduler could not start is said so.
    expect(await rerunReply({ title: "test" }, tasks, async () => false)).toBe("Je n'ai pas pu relancer « Test ».");
  });
});

/** Writes down each order and answers as `answer` says. */
class RecordingAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  /** Runnable unattended, so the tasks of these tests may run it. */
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES, unattended: true };
  public readonly prompts: string[] = [];

  constructor(agentType: AgentType, private readonly answer: () => string) {
    this.agentType = agentType;
  }

  public async detect(): Promise<AgentAvailability> {
    return { agentType: this.agentType, installed: true, binaryPath: `/mock/${this.agentType}`, acpAvailable: false, version: "1.0.0" };
  }

  public async discoverSessions(): Promise<DiscoveredSession[]> {
    return [];
  }

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    this.prompts.push(opts.prompt);
    const outputText = this.answer();
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve({ ok: true, nativeSessionId: `native-${this.prompts.length}`, outputText, summary: outputText }),
    };
  }
}

/** Stands in for the Bot API: records each call, answers each poll from `inbox`. */
function botApi(inbox: unknown[]) {
  const calls: Array<{ path: string; body: Record<string, unknown> }> = [];
  const fetcher: Fetcher = async (input, init) => {
    const path = input.split("/").at(-1)!;
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    calls.push({ path, body });
    const ok = (result: unknown) =>
      new Response(JSON.stringify({ ok: true, result }), { status: 200, headers: { "content-type": "application/json" } });
    if (path === "getUpdates") return ok(inbox.splice(0));
    if (path === "getMe") return ok({ id: 77, is_bot: true, first_name: "Thinny", username: "thinny_test_bot" });
    return ok({ message_id: 1 });
  };
  const sent = () => calls.filter((call) => call.path === "sendMessage").map((call) => call.body);
  return { calls, fetcher, sent };
}

/** A message as the Bot API gives it. */
const message = (updateId: number, chatId: number, name: string, text: string) => ({
  update_id: updateId,
  message: { message_id: updateId, date: 1, chat: { id: chatId, type: "private", first_name: name }, text },
});

/** What the agent ends with when an order was launched without the user. */
const WITH_RECAP = "Travail fait.\n```recap\n- Boîte lue.\n- Trois messages.\n```";

describe("the Telegram channel of the daemon", () => {
  let orchestrator: ThinnyOrchestrator | null = null;
  let handle: DaemonServerHandle | null = null;
  let dir = "";
  let ttsMade: TtsEngineFixture | null = null;

  afterEach(async () => {
    if (handle) {
      await handle.stop();
      handle = null;
    }
    if (ttsMade) {
      await ttsMade.engine.stop();
      ttsMade.cleanup();
      ttsMade = null;
    }
    if (orchestrator) {
      await orchestrator.shutdown();
      orchestrator = null;
    }
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
      dir = "";
    }
    delete process.env[TELEGRAM_TOKEN_VAR];
    delete process.env[OUTLOOK_CLIENT_ID_VAR];
  });

  const call = async (path: string, init: RequestInit = {}, authenticated = true) => {
    const res = await fetch(`${handle!.baseUrl}${path}`, {
      ...init,
      headers: {
        ...(authenticated ? { Authorization: `Bearer ${handle!.token}` } : {}),
        "Content-Type": "application/json",
      },
    });
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };

  /** A task of the tests, in a project whose folder is the temporary one. */
  function createTask(db: ThinnyDatabase, orchestrator: ThinnyOrchestrator, title = "Résumé du matin"): ScheduleRecord {
    db.upsertProject({ id: "demo", name: "Demo", path: dir, defaultAgent: "claude", gitBranch: null });
    return orchestrator.schedules.create({
      title,
      prompt: "Résume mes mails",
      agentType: "claude",
      projectId: "demo",
      timing: { kind: "once", at: "2099-01-01T08:00:00Z" },
    });
  }

  async function start(
    options: { token?: string; inbox?: unknown[]; recaps?: boolean; chats?: number[]; prepare?: (db: ThinnyDatabase, orchestrator: ThinnyOrchestrator) => void } = {},
  ) {
    dir = mkdtempSync(join(tmpdir(), "thinny-connectors-"));
    const db = new ThinnyDatabase(join(dir, "daemon.sqlite"));
    const adapter = new RecordingAdapter("claude", () => WITH_RECAP);
    // The other adapters are replaced too: left real, the discovery would read the sessions of this Mac.
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: adapter, zcode: new RecordingAdapter("zcode", () => "done"), hermes: new RecordingAdapter("hermes", () => "done") },
    });
    await orchestrator.init();
    // The assistant answers by its command router here: no model is called.
    db.updateSettings({
      assistantProvider: "deterministic",
      language: "fr",
      telegramRecaps: options.recaps ?? false,
      telegramChats: options.chats ?? [42],
    });
    options.prepare?.(db, orchestrator);
    if (options.token) process.env[TELEGRAM_TOKEN_VAR] = options.token;
    const api = botApi([...(options.inbox ?? [])]);
    ttsMade = makeTtsEngine();
    handle = await createDaemonServer({
      port: 0,
      writeDaemonJson: false,
      orchestrator,
      connectorsFetch: api.fetcher,
      connectorsIdleMs: 5,
      tts: ttsMade.engine,
    });
    await Bun.sleep(60);
    return { db, adapter, api };
  }

  test("says where it stands, keeps a token it is given, and refuses one that is not a token", async () => {
    await start();
    const empty = await call("/api/connectors/telegram");
    expect(empty.status).toBe(200);
    expect(empty.body).toMatchObject({ tokenSaved: false, tokenFromEnv: false, connected: false, bot: null, polling: true, recaps: false, chats: [42], unknown: [] });

    const refused = await call("/api/connectors/telegram/token", { method: "PUT", body: JSON.stringify({ value: "fake-saved-key-for-tests" }) });
    expect(refused.status).toBe(400);
    expect(refused.body).toEqual({ error: "Token refused", saved: false });

    const saved = await call("/api/connectors/telegram/token", { method: "PUT", body: JSON.stringify({ value: TOKEN }) });
    expect(saved.status).toBe(200);
    expect(saved.body).toEqual({ saved: true });
    const status = await call("/api/connectors/telegram");
    expect(status.body).toMatchObject({ tokenSaved: true, tokenFromEnv: false, connected: true, bot: { id: 77, name: "Thinny" } });

    const cleared = await call("/api/connectors/telegram/token", { method: "DELETE" });
    expect(cleared.body).toEqual({ saved: false });
    expect((await call("/api/connectors/telegram")).body.tokenSaved).toBe(false);

    // Nothing of the connectors without the bearer token.
    expect((await call("/api/connectors/telegram", {}, false)).status).toBe(401);
    // A path that is not theirs falls through to the usual refusal.
    expect((await call("/api/connectors/nope")).status).toBe(404);
  });

  test("lets a conversation in, and out again, and reports the ones that wrote without being allowed", async () => {
    const { db, api } = await start({ token: TOKEN, inbox: [message(1, 999, "Quelqu'un", "Bonjour")] });
    // The stranger got nothing, not even a refusal, and is reported.
    expect(api.sent()).toEqual([]);
    const before = (await call("/api/connectors/telegram")).body;
    expect(before.unknown).toEqual([{ id: 999, name: "Quelqu'un", at: expect.any(String) }]);
    expect(before.chats).toEqual([42]);

    const allowed = await call("/api/connectors/telegram/chats", { method: "POST", body: JSON.stringify({ chatId: 999 }) });
    expect(allowed.status).toBe(200);
    expect(db.getSettings().telegramChats).toEqual([42, 999]);
    const after = (await call("/api/connectors/telegram")).body;
    expect(after.unknown).toEqual([]);
    expect(after.chats).toEqual([42, 999]);

    expect((await call("/api/connectors/telegram/chats", { method: "POST", body: JSON.stringify({ chatId: "neuf" }) })).status).toBe(400);
    const removed = await call("/api/connectors/telegram/chats", { method: "DELETE", body: JSON.stringify({ chatId: 999 }) });
    expect(removed.status).toBe(200);
    expect(db.getSettings().telegramChats).toEqual([42]);
  });

  test("takes a message of an allowed conversation to the assistant, sends its answer back, and does not speak aloud", async () => {
    const spoken: unknown[] = [];
    const { api } = await start({
      token: TOKEN,
      inbox: [message(1, 42, "Anthony", "relance-moi plus tard")],
      prepare: (_db, orch) => {
        orch.onEvent((event) => {
          if (event.type === "assistant.speak") spoken.push(event.payload);
        });
      },
    });
    expect(api.sent()).toHaveLength(1);
    expect(api.sent()[0]!.chat_id).toBe(42);
    // Answered by the command router of the assistant, which understood no command.
    expect(String(api.sent()[0]!.text)).not.toBe("");
    expect(spoken).toEqual([]);
  });

  test("reruns the task a « relance » names, and says so", async () => {
    const { adapter, api } = await start({
      token: TOKEN,
      inbox: [message(1, 42, "Anthony", "Relance le résumé du matin")],
      prepare: (db, orchestrator) => {
        createTask(db, orchestrator);
      },
    });
    expect(adapter.prompts[0]).toContain("Résume mes mails");
    expect(api.sent()).toEqual([{ chat_id: 42, text: "Je relance « Résumé du matin »." }]);
  });

  test("sends the recap of a finished task to the allowed conversations, when asked to", async () => {
    const { adapter, api } = await start({
      token: TOKEN,
      recaps: true,
      prepare: (db, orchestrator) => void createTask(db, orchestrator),
    });
    const [created] = orchestrator!.schedules.list();
    await orchestrator!.schedules.runNow(created.id);
    await Bun.sleep(20);
    expect(adapter.prompts[0]).toContain("Résume mes mails");
    expect(api.sent()).toEqual([{ chat_id: 42, text: "Récap « Résumé du matin »\n- Boîte lue.\n- Trois messages." }]);
  });

  test("sends no recap when the setting is off, and none for a conversation typed in the session of the task", async () => {
    const { db, api } = await start({ token: TOKEN, recaps: false, prepare: (db, orchestrator) => void createTask(db, orchestrator) });
    const [created] = orchestrator!.schedules.list();
    await orchestrator!.schedules.runNow(created.id);
    await Bun.sleep(30);
    expect(api.sent()).toEqual([]);

    // Once enabled, the next scheduled run sends its recap; a follow-up typed by hand does not.
    db.updateSettings({ telegramRecaps: true });
    await orchestrator!.schedules.runNow(created.id);
    await Bun.sleep(30);
    expect(api.sent()).toHaveLength(1);

    const sessionId = orchestrator!.schedules.runs(created.id)[0]!.sessionId!;
    await orchestrator!.sendMessageToSession(sessionId, "Encore", { taskRecap: false }).turnPromise;
    await Bun.sleep(40);
    expect(api.sent()).toHaveLength(1);
  });

  test("stops with the daemon", async () => {
    const { api } = await start({ token: TOKEN });
    expect(api.calls.length).toBeGreaterThan(0);
    const calls = api.calls.length;
    await handle!.stop();
    handle = null;
    await Bun.sleep(40);
    expect(api.calls.length).toBe(calls);
  });

  test("serves Outlook device-code sign-in, inbox route, and the read_inbox tool while keeping Computer Use intact", async () => {
    const CLIENT_ID = "11111111-2222-4333-8444-555555555555";
    const ACCESS = ["fake-outlook-access", "daemon-test-token"].join("-");
    const REFRESH = ["fake-outlook-refresh", "daemon-test-token"].join("-");
    const fetcher: Fetcher = async (url) => {
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
      if (url.endsWith("/devicecode")) {
        return json({
          device_code: "dev-daemon-1",
          user_code: "THIN-1234",
          verification_uri: "https://microsoft.com/devicelogin",
          expires_in: 600,
          interval: 1,
          message: "Enter THIN-1234",
        });
      }
      if (url.endsWith("/token")) {
        return json({ access_token: ACCESS, refresh_token: REFRESH, expires_in: 3600 });
      }
      if (url.startsWith("https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages")) {
        return json({
          value: [
            {
              id: "m-1",
              subject: "Devis client",
              from: { emailAddress: { name: "Marc", address: "marc@example.com" } },
              receivedDateTime: "2026-12-13T08:00:00Z",
              bodyPreview: "Voici le devis mis à jour.",
              isRead: false,
            },
          ],
        });
      }
      return json({ ok: true, result: [] });
    };

    dir = mkdtempSync(join(tmpdir(), "thinny-connectors-outlook-"));
    const db = new ThinnyDatabase(join(dir, "daemon.sqlite"));
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: {
        claude: new RecordingAdapter("claude", () => "ok"),
        zcode: new RecordingAdapter("zcode", () => "ok"),
        hermes: new RecordingAdapter("hermes", () => "ok"),
      },
    });
    await orchestrator.init();
    ttsMade = makeTtsEngine();
    handle = await createDaemonServer({
      port: 0,
      writeDaemonJson: false,
      orchestrator,
      connectorsFetch: fetcher,
      connectorsIdleMs: 5,
      tts: ttsMade.engine,
    });

    // Not configured yet: status shows disconnected, inbox returns 409, signin returns 400.
    expect((await call("/api/connectors/outlook")).body).toMatchObject({
      clientIdSaved: false,
      connected: false,
      signingIn: false,
    });
    expect((await call("/api/connectors/outlook/inbox")).status).toBe(409);
    expect((await call("/api/connectors/outlook/signin", { method: "POST" })).status).toBe(400);

    // Invalid client ID is refused; valid UUID is stored.
    expect(
      (await call("/api/connectors/outlook/client", { method: "PUT", body: JSON.stringify({ value: "not-a-uuid" }) }))
        .status,
    ).toBe(400);
    expect(
      (await call("/api/connectors/outlook/client", { method: "PUT", body: JSON.stringify({ value: CLIENT_ID }) }))
        .body,
    ).toEqual({ saved: true });

    // Start device-code sign-in and let the fast poll finish.
    const started = await call("/api/connectors/outlook/signin", { method: "POST" });
    expect(started.status).toBe(200);
    expect(started.body.devicePrompt.userCode).toBe("THIN-1234");
    await Bun.sleep(40);
    expect((await call("/api/connectors/outlook")).body).toMatchObject({
      clientIdSaved: true,
      connected: true,
      signingIn: false,
    });

    // Both the HTTP route and the assistant's read_inbox tool return the inbox.
    const inbox = await call("/api/connectors/outlook/inbox?limit=5&unreadOnly=true");
    expect(inbox.status).toBe(200);
    expect(inbox.body.messages).toHaveLength(1);
    expect(inbox.body.messages[0].subject).toBe("Devis client");

    const toolRes = await handle.assistant.executeTool("read_inbox", { limit: 5, unreadOnly: true });
    expect(toolRes.ok).toBe(true);
    expect(toolRes.action.summary).toBe("1 email(s)");

    // Computer Use remains enabled and available alongside Outlook.
    expect(db.getSettings().computerUseEnabled).toBe(true);

    // Disconnecting forgets tokens and makes read_inbox fall back cleanly with a message mentioning Computer Use.
    expect((await call("/api/connectors/outlook", { method: "DELETE" })).body).toEqual({ connected: false });
    const disconnectedTool = await handle.assistant.executeTool("read_inbox", {});
    expect(disconnectedTool.ok).toBe(false);
    expect(String((disconnectedTool.result as { error: string }).error)).toContain("Computer Use");

    // Deleting client ID clears it too.
    expect((await call("/api/connectors/outlook/client", { method: "DELETE" })).body).toEqual({ saved: false });
    expect((await call("/api/connectors/outlook")).body.clientIdSaved).toBe(false);
  });
});
