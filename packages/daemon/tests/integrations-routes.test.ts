import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentAvailability, AgentType } from "@thinnytt/shared";
import type { AgentAdapter, DiscoveredSession, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { memoryConnectorStores } from "../src/connectors";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { createDaemonServer, type DaemonServerHandle } from "../src/server";
import type { Fetcher } from "../src/telegram";
import { makeTtsEngine, type TtsEngineFixture } from "./support/ttsEngine";

// Invented keys, written in two parts so that they read as none: they open nothing.
const LINEAR_KEY = ["fake-linear-api", "key-for-tests-only-0000"].join("_");
const COMPOSIO_KEY = ["fake-composio", "key-for-tests-only-0000"].join("-");
const ACCOUNT_ID = "ca-gmail-0001";
const REDIRECT = "https://backend.composio.dev/redirect/ca-gmail-0001";

/** Writes down each order and answers with a fixed text. */
class RecordingAdapter implements AgentAdapter {
  public readonly agentType: AgentType;

  constructor(agentType: AgentType) {
    this.agentType = agentType;
  }

  public async detect(): Promise<AgentAvailability> {
    return { agentType: this.agentType, installed: true, binaryPath: `/mock/${this.agentType}`, acpAvailable: false, version: "1.0.0" };
  }

  public async discoverSessions(): Promise<DiscoveredSession[]> {
    return [];
  }

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    const outputText = `Done: ${opts.prompt}`;
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve({ ok: true, nativeSessionId: "native-1", outputText, summary: outputText }),
    };
  }
}

/**
 * Stands in for the outside services: records each call, answers as Linear, Notion, n8n and
 * Composio would. Nothing leaves this function.
 */
function servicesApi() {
  const calls: Array<{ host: string; path: string; method: string }> = [];
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetcher: Fetcher = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    calls.push({ host: url.host, path: url.pathname, method });
    if (url.host === "api.linear.app") return json({ data: { viewer: { name: "Alex", email: "alex@example.com" } } });
    if (url.host === "api.notion.com") return json({ object: "user", type: "bot", name: "", bot: { workspace_name: "Thinny" } });
    if (url.host === "backend.composio.dev") {
      if (url.pathname.includes("/auth_configs")) return json({ items: [{ id: "ac-gmail-0001", is_composio_managed: true }] });
      if (url.pathname.endsWith("/connected_accounts/link")) return json({ connected_account_id: ACCOUNT_ID, redirect_url: REDIRECT });
      if (url.pathname.endsWith("/connected_accounts")) {
        return json({ items: [{ id: ACCOUNT_ID, status: "ACTIVE", toolkit: { slug: "gmail" }, created_at: "2026-12-14T08:00:00Z" }], next_cursor: null });
      }
      if (url.pathname.includes("/tools/execute/")) return json({ data: { id: "msg-1" } });
      return json({ id: ACCOUNT_ID, status: "ACTIVE" });
    }
    if (url.pathname.startsWith("/api/v1/workflows")) return json({ data: [{ id: "wf1", name: "Daily", active: true }], nextCursor: null });
    return json({ error: "unrouted" }, 404);
  };
  const toComposio = (tool: string) => calls.some((call) => call.host === "backend.composio.dev" && call.path.endsWith(`/tools/execute/${tool}`));
  return { calls, fetcher, toComposio };
}

describe("the outside services through the daemon", () => {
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
  });

  const call = async (path: string, init: RequestInit = {}) => {
    const res = await fetch(`${handle!.baseUrl}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${handle!.token}`, "Content-Type": "application/json" },
    });
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
  const put = (path: string, body: unknown) => call(path, { method: "PUT", body: JSON.stringify(body) });

  async function start() {
    dir = mkdtempSync(join(tmpdir(), "thinny-integrations-"));
    const db = new ThinnyDatabase(join(dir, "daemon.sqlite"));
    // The adapters are replaced: left real, the discovery would read the sessions of this Mac.
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: {
        claude: new RecordingAdapter("claude"),
        zcode: new RecordingAdapter("zcode"),
        hermes: new RecordingAdapter("hermes"),
      },
    });
    await orchestrator.init();
    // The assistant answers by its command router here: no model is called.
    db.updateSettings({ jarvisProvider: "deterministic", language: "fr" });
    const api = servicesApi();
    ttsMade = makeTtsEngine();
    handle = await createDaemonServer({
      port: 0,
      writeDaemonJson: false,
      orchestrator,
      connectorStores: memoryConnectorStores(),
      connectorsFetch: api.fetcher,
      connectorsIdleMs: 5,
      tts: ttsMade.engine,
    });
    await Bun.sleep(60);
    return { db, api };
  }

  const offered = () => handle!.jarvis.integrations!.schemas().map((tool) => tool.name);

  test("answers the owner alone, and lends nothing while nothing is configured", async () => {
    const { api } = await start();
    expect((await fetch(`${handle!.baseUrl}/api/connectors/services`)).status).toBe(401);

    const services = (await call("/api/connectors/services")).body;
    expect(services.linear).toMatchObject({
      name: "linear",
      keySaved: false,
      keyFromEnv: false,
      configured: false,
      envVar: "THINNY_LINEAR_API_KEY",
    });
    expect(services.notion).toMatchObject({ name: "notion", keySaved: false, configured: false, envVar: "THINNY_NOTION_TOKEN" });
    expect(services.n8n).toMatchObject({ keySaved: false, urlSaved: false, savedUrl: "", envVar: "THINNY_N8N_API_KEY" });
    expect(services.composio).toMatchObject({ name: "composio", keySaved: false, accounts: [] });
    expect(services.whatsapp).toMatchObject({ name: "whatsapp", keySaved: false, configured: false, recaps: false });
    expect(services.browser).toMatchObject({ enabled: false, runner: "chrome", running: false, currentUrl: null, lastError: null });
    expect(typeof services.browser.available).toBe("boolean");
    expect(services.nudges).toEqual({ enabled: false, lastRun: null });
    expect(services.tools).toEqual(["vault_list", "vault_fill"]);
    // Nothing was asked of any service: there is nothing to ask with.
    expect(api.calls).toEqual([]);
  });

  test("saves a key of Linear, refuses one that is not a key, and stops lending Linear once it is gone", async () => {
    const { api } = await start();
    const refused = await put("/api/connectors/linear/token", { value: "short" });
    expect(refused).toEqual({ status: 400, body: { error: "Linear key refused", saved: false } });
    expect((await call("/api/connectors/linear/token", { method: "POST", body: "{}" })).status).toBe(405);
    expect(offered()).toEqual(["vault_list", "vault_fill"]);

    expect(await put("/api/connectors/linear/token", { value: LINEAR_KEY })).toEqual({ status: 200, body: { saved: true } });
    const status = (await call("/api/connectors/linear")).body;
    expect(status).toMatchObject({
      name: "linear",
      keySaved: true,
      keyFromEnv: false,
      configured: true,
      connected: true,
      viewer: { name: "Alex", email: "alex@example.com" },
    });
    expect(JSON.stringify(status)).not.toContain(LINEAR_KEY);
    await Bun.sleep(40);
    expect(offered()).toEqual([
      "linear_list_teams",
      "linear_list_issues",
      "linear_create_issue",
      "linear_update_issue",
      "linear_comment_issue",
      "vault_list",
      "vault_fill",
    ]);
    expect(api.calls.filter((callMade) => callMade.host === "api.linear.app")).toHaveLength(1);

    // The key goes: the answer kept for a minute does not outlive it.
    expect(await call("/api/connectors/linear/token", { method: "DELETE" })).toEqual({ status: 200, body: { saved: false } });
    expect((await call("/api/connectors/linear")).body).toMatchObject({ keySaved: false, configured: false, connected: false });
    expect(offered()).toEqual(["vault_list", "vault_fill"]);
  });

  test("holds only an address of n8n Cloud in the settings", async () => {
    await start();
    const refused = await put("/api/connectors/n8n/url", { url: "http://localhost:5678" });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toBeTruthy();
    expect((await put("/api/connectors/n8n/url", { url: "https://box.example.com" })).status).toBe(400);

    const saved = await put("/api/connectors/n8n/url", { url: "https://team.app.n8n.cloud" });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ savedUrl: "https://team.app.n8n.cloud", urlSaved: true, urlFromEnv: false });
    expect((await call("/api/connectors/n8n/url", { method: "DELETE" })).body).toMatchObject({ savedUrl: "", urlSaved: false });
  });

  test("connects an account of Composio in the browser of the owner, then lends Gmail", async () => {
    const { api } = await start();
    expect((await call("/api/connectors/composio/connections", { method: "POST", body: JSON.stringify({ toolkit: "dropbox" }) })).status).toBe(400);
    // Without a key, the service cannot be asked: the settings say so instead of failing.
    expect((await call("/api/connectors/composio/connections", { method: "POST", body: JSON.stringify({ toolkit: "gmail" }) })).status).toBe(409);

    expect(await put("/api/connectors/composio/key", { value: COMPOSIO_KEY })).toEqual({ status: 200, body: { saved: true } });
    const link = await call("/api/connectors/composio/connections", { method: "POST", body: JSON.stringify({ toolkit: "Gmail" }) });
    expect(link).toEqual({ status: 200, body: { connectedAccountId: ACCOUNT_ID, redirectUrl: REDIRECT } });
    const status = (await call("/api/connectors/composio")).body;
    expect(status.accounts).toEqual([{ id: ACCOUNT_ID, toolkit: "gmail", status: "ACTIVE", createdAt: "2026-12-14T08:00:00Z" }]);
    expect(JSON.stringify(status)).not.toContain(COMPOSIO_KEY);
    await Bun.sleep(40);
    expect(offered()).toEqual(["composio_gmail_list", "composio_gmail_read", "composio_send_email", "vault_list", "vault_fill"]);

    // An identifier is letters, digits, "_" and "-": anything else is not a route of the connections.
    expect((await call("/api/connectors/composio/connections/not%20an%20id", { method: "DELETE" })).status).toBe(404);
    expect((await call(`/api/connectors/composio/connections/${ACCOUNT_ID}`, { method: "DELETE" })).status).toBe(200);
    await Bun.sleep(40);
    // The fake service still lists the account: the assistant is lent what the service says.
    expect(offered()).toEqual(["composio_gmail_list", "composio_gmail_read", "composio_send_email", "vault_list", "vault_fill"]);
    expect(api.toComposio("GMAIL_SEND_EMAIL")).toBe(false);
  });

  test("a mail sent by Composio waits for the owner, and goes only once they say yes", async () => {
    const { api } = await start();
    await put("/api/connectors/composio/key", { value: COMPOSIO_KEY });
    await Bun.sleep(40);
    const rule = await handle!.jarvis.executeTool("add_rule", {
      text: "Toujours demander avant d'envoyer un e-mail ou un message externe",
      category: "approval",
    });
    expect(rule.ok).toBe(true);

    const mail = { to: "bob@example.com", subject: "Hi", body: "Hello" };
    const gated = await handle!.jarvis.executeTool("composio_send_email", mail);
    expect(gated.ok).toBe(true);
    expect(gated.result).toMatchObject({ waiting: true, rule: "Toujours demander avant d'envoyer un e-mail ou un message externe" });
    expect(api.toComposio("GMAIL_SEND_EMAIL")).toBe(false);

    const proposal = handle!.jarvis.getPendingProposal();
    expect(proposal).not.toBeNull();
    const settled = await handle!.jarvis.settlePendingProposal(proposal!.id, true, "fr");
    expect(settled).not.toBeNull();
    expect(api.toComposio("GMAIL_SEND_EMAIL")).toBe(true);
    expect(JSON.stringify(api.calls)).not.toContain(COMPOSIO_KEY);

    // The rule removed, a mail goes without asking.
    const listed = await handle!.jarvis.executeTool("list_rules", {});
    const rules = (listed.result as { rules: Array<{ id: string }> }).rules;
    for (const item of rules) await handle!.jarvis.executeTool("delete_rule", { id: item.id });
    const sent = await handle!.jarvis.executeTool("composio_send_email", { ...mail, subject: "Again" });
    expect(sent.result).not.toMatchObject({ waiting: true });
    expect(api.calls.filter((callMade) => callMade.path.endsWith("/tools/execute/GMAIL_SEND_EMAIL"))).toHaveLength(2);
  });

  test("a refusal of the owner is a refusal of the server, before any mail leaves", async () => {
    const { api } = await start();
    await put("/api/connectors/composio/key", { value: COMPOSIO_KEY });
    await Bun.sleep(40);
    await handle!.jarvis.executeTool("add_rule", { text: "Ne jamais ouvrir de navigateur", category: "approval" });
    const denied = await handle!.jarvis.executeTool("browser_open", { url: "https://example.com" });
    expect(denied.ok).toBe(false);
    expect(denied.action.summary).toBe('Blocked by owner rule: "Ne jamais ouvrir de navigateur"');
    expect(api.calls).toHaveLength(1);
  });

  test("the order to prepare reads the inbox, and says so when it cannot", async () => {
    await start();
    const prepared = await handle!.jarvis.handleMessage({ text: "prépare", source: "text" });
    expect(prepared.replyText).toContain("Je n'ai pas pu lire ta boite");
    expect(prepared.actions.map((action) => action.tool)).toEqual(["read_inbox"]);

    // A sentence that merely starts like it is not the order.
    const other = await handle!.jarvis.handleMessage({ text: "prépare la réunion de demain", source: "text" });
    expect(other.replyText).not.toContain("Je n'ai pas pu lire ta boite");
  });

  test("keeps the WhatsApp settings, the state of the browser and the empty vault", async () => {
    await start();
    expect((await put("/api/connectors/whatsapp/number", { recipient: "12" })).status).toBe(400);
    const number = await put("/api/connectors/whatsapp/number", { phoneNumberId: "123456789012345", recipient: "33612345678", recaps: true });
    expect(number.status).toBe(200);
    expect(number.body).toMatchObject({ phoneNumberId: "123456789012345", recipient: "33612345678", recaps: true });

    const browser = await call("/api/connectors/browser");
    expect(browser.status).toBe(200);
    expect(browser.body).toMatchObject({ enabled: false, runner: "chrome", running: false, currentUrl: null, lastError: null });
    expect((await call("/api/connectors/browser", { method: "DELETE" })).status).toBe(200);

    expect((await call("/api/connectors/vault")).body).toEqual({ entries: [], filling: null, lastFill: null });
  });
});
