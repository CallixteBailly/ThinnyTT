import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType } from "@thinnytt/shared";
import type { AgentAdapter, DiscoveredSession, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { memoryConnectorStores } from "../src/connectors";
import { ThinnyDatabase } from "../src/db";
import { bundledCatalog } from "../src/openconnector-catalog";
import { OPEN_CONNECTOR_DESTRUCTIVE_TEXT, OPEN_CONNECTOR_GATE_TEXT } from "../src/policy-guard";
import type { HostLookup } from "../src/public-host";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { createDaemonServer, type DaemonServerHandle } from "../src/server";
import type { Fetcher } from "../src/telegram";
import { makeTtsEngine, type TtsEngineFixture } from "./support/ttsEngine";

// Invented keys, written in two parts so that they read as none: they open nothing.
const LINEAR_KEY = ["fake-linear-api", "key-for-tests-only-0000"].join("_");
const COMPOSIO_KEY = ["fake-composio", "key-for-tests-only-0000"].join("-");
const ACCOUNT_ID = "ca-gmail-0001";
const REDIRECT = "https://backend.composio.dev/redirect/ca-gmail-0001";
const OC_TOKEN = ["fake-openconnector", "token-for-tests-only-0000"].join("_");
const OC_PROVIDER_KEY = ["fake-github", "key-for-tests-only-0000"].join("-");
const OC_HOST = "connector.oomol.com";
const OC_REQUEST = "req-12345678";
/** A sign-in that stays waiting on the side of the runtime. */
const OC_PENDING = "req-87654321";
const OC_ISSUE = "github.create_issue";
const OC_ISSUE_INPUT = { owner: "a", repo: "b", title: "Ship" };

/** Every name of the OpenConnector runtime resolves to a public one: no DNS is asked. */
const PUBLIC_DNS: HostLookup = async () => [{ address: "93.184.216.34", family: 4 }];

const OC_TOOLS = [
  "openconnector_list_connections",
  "openconnector_find_services",
  "openconnector_search_actions",
  "openconnector_action_guide",
  "openconnector_run_action",
];

const ocEnvelope = (data: unknown, meta: Record<string, unknown> = {}) => ({ success: true, message: "OK", data, meta });
const ocRefusal = (message: string, errorCode: string) => ({ success: false, message, data: null, errorCode, meta: {} });
// Invented too, and written in two parts: the administrator token of a runtime of the owner.
const OC_ADMIN = ["fake-openconnector", "admin-for-tests-only-0000"].join("_");

/** Writes down each order and answers with a fixed text. */
class RecordingAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES };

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

/** What the fake OpenConnector runtime refuses or adds: `appsFail` says nothing to the read of the accounts, `providersFail` to its catalog, `extra` is a service only it lists. */
type RuntimeFaults = { appsFail?: boolean; providersFail?: boolean; extra?: string };

/**
 * Stands in for the outside services: records each call, answers as Linear, Notion, n8n,
 * Composio and the OpenConnector runtime would. Nothing leaves this function.
 */
function servicesApi(runtime: RuntimeFaults = {}) {
  const calls: Array<{
    host: string;
    path: string;
    query: string;
    method: string;
    headers: Record<string, string>;
    body: string | undefined;
  }> = [];
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetcher: Fetcher = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    calls.push({
      host: url.host,
      path: url.pathname,
      query: url.search,
      method,
      headers: Object.fromEntries(new Headers(init?.headers)),
      body: typeof init?.body === "string" ? init.body : undefined,
    });
    if (url.host === OC_HOST) {
      // The routes that manage accounts want the administrator token, as a runtime of the owner does.
      const managed = [
        "/v1/connections/github/connect",
        "/v1/connections/github/connect/api-key",
        `/v1/connection-requests/${OC_REQUEST}`,
        `/v1/connection-requests/${OC_PENDING}`,
      ].includes(url.pathname);
      if (managed && new Headers(init?.headers).get("authorization") !== `Bearer ${OC_ADMIN}`) {
        return json(ocRefusal("A valid administrator bearer token is required.", "unauthorized"), 401);
      }
      switch (url.pathname) {
        case "/v1/apps":
          // A runtime that cannot read its accounts says so: the daemon cannot say it is connected.
          if (runtime.appsFail) return json(ocRefusal("The accounts could not be read", "internal_error"), 500);
          // The connection of a service that needs no account is listed by the runtime, and is not an account.
          return json(
            ocEnvelope([
              { id: "hackernews:default", service: "hackernews", alias: "default", status: "active", authType: "no_auth", isDefault: true },
              { id: "github:work", service: "github", alias: "work", status: "active", authType: "oauth2", isDefault: true },
            ]),
          );
        case "/v1/providers":
          // A runtime that cannot read its catalog says so, and lists nothing.
          if (runtime.providersFail) return json(ocRefusal("The catalog could not be read", "internal_error"), 500);
          return json(
            ocEnvelope([
              { service: "github", displayName: "GitHub", authTypes: ["oauth2", "api_key"] },
              // A service only this runtime lists, when a test asks for one.
              ...(runtime.extra ? [{ service: runtime.extra, displayName: "Brandnew", authTypes: ["api_key"] }] : []),
            ]),
          );
        case "/v1/actions":
          return json(
            ocEnvelope([
              { id: "github.list_repositories", service: "github", description: "List repositories.", operationType: "read" },
              { id: OC_ISSUE, service: "github", description: "Create an issue.", operationType: "write" },
              { id: "github.delete_repository", service: "github", description: "Delete a repository.", operationType: "destructive" },
            ]),
          );
        // As on the real runtime: a read gives the definition of the action, a POST runs it.
        case "/v1/actions/github.list_repositories":
          return method === "GET"
            ? json(ocEnvelope({ id: "github.list_repositories", service: "github", description: "List repositories.", operationType: "read" }))
            : json(ocEnvelope([{ name: "thinny" }]));
        case `/v1/actions/${OC_ISSUE}`:
          return method === "GET"
            ? json(ocEnvelope({ id: OC_ISSUE, service: "github", description: "Create an issue.", operationType: "write" }))
            : json(ocEnvelope({ number: 7 }, { executionId: "e1" }));
        case "/v1/actions/github.delete_repository":
          return method === "GET"
            ? json(ocEnvelope({ id: "github.delete_repository", service: "github", description: "Delete a repository.", operationType: "destructive" }))
            : json(ocEnvelope({ gone: true }, { executionId: "e2" }));
        // The catalog calls it a read where the words of its id would ask.
        case "/v1/actions/dokploy.ai-one":
          return json(ocEnvelope({ id: "dokploy.ai-one", service: "dokploy", description: "Reads one application.", operationType: "read" }));
        case "/v1/connections/github/connect":
          return json(ocEnvelope({ authorizationUrl: "https://github.com/login/oauth/authorize?state=s1", connectionRequestId: OC_REQUEST, expiresAt: "2026-12-18T12:10:00.000Z" }));
        case `/v1/connection-requests/${OC_REQUEST}`:
          return json(ocEnvelope({ connectionRequestId: OC_REQUEST, service: "github", status: "connected", appId: "github:default", errorCode: null, errorMessage: null }));
        // A sign-in nobody finished yet.
        case `/v1/connection-requests/${OC_PENDING}`:
          return json(ocEnvelope({ connectionRequestId: OC_PENDING, service: "notion", status: "initiated", appId: null, errorCode: null, errorMessage: null }));
        case "/v1/connections/github/connect/api-key":
          return json(ocEnvelope({ id: "github:default", service: "github", alias: "default", status: "active", authType: "api_key", isDefault: true }));
        default:
          return json({ success: false, message: "Unrouted", errorCode: "not_found" }, 404);
      }
    }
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
  const toOpenConnector = (method: string, path: string) =>
    calls.some((call) => call.host === OC_HOST && call.method === method && call.path === path);
  /** Every call without its headers: what a key could leak into, were it written anywhere but there. */
  const carried = () => calls.map(({ host, path, query, method, body }) => ({ host, path, query, method, body }));
  return { calls, carried, fetcher, toComposio, toOpenConnector };
}

describe("the outside services through the daemon", () => {
  let orchestrator: ThinnyOrchestrator | null = null;
  let handle: DaemonServerHandle | null = null;
  let dir = "";
  let ttsMade: TtsEngineFixture | null = null;

  afterEach(async () => {
    // A test may have moved the clock to show that a pause ended: the clock of the machine comes back.
    setSystemTime();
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

  async function start(runtime: RuntimeFaults = {}) {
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
    db.updateSettings({ assistantProvider: "deterministic", language: "fr" });
    const api = servicesApi(runtime);
    ttsMade = makeTtsEngine();
    handle = await createDaemonServer({
      port: 0,
      writeDaemonJson: false,
      orchestrator,
      connectorStores: memoryConnectorStores(),
      connectorsFetch: api.fetcher,
      connectorsIdleMs: 5,
      connectorsDnsLookup: PUBLIC_DNS,
      tts: ttsMade.engine,
    });
    await Bun.sleep(60);
    return { db, api };
  }

  const offered = () => handle!.assistant.integrations!.schemas().map((tool) => tool.name);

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
    expect(services.openconnector).toMatchObject({
      name: "openconnector",
      keySaved: false,
      keyFromEnv: false,
      configured: false,
      envVar: "THINNY_OPENCONNECTOR_TOKEN",
      savedOrigin: "",
      originSaved: false,
      originFromEnv: false,
      mutatingAllowed: false,
      accounts: null,
    });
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
    const rule = await handle!.assistant.executeTool("add_rule", {
      text: "Toujours demander avant d'envoyer un e-mail ou un message externe",
      category: "approval",
    });
    expect(rule.ok).toBe(true);

    const mail = { to: "bob@example.com", subject: "Hi", body: "Hello" };
    const gated = await handle!.assistant.executeTool("composio_send_email", mail);
    expect(gated.ok).toBe(true);
    expect(gated.result).toMatchObject({ waiting: true, rule: "Toujours demander avant d'envoyer un e-mail ou un message externe" });
    expect(api.toComposio("GMAIL_SEND_EMAIL")).toBe(false);

    const proposal = handle!.assistant.getPendingProposal();
    expect(proposal).not.toBeNull();
    const settled = await handle!.assistant.settlePendingProposal(proposal!.id, true, "fr");
    expect(settled).not.toBeNull();
    expect(api.toComposio("GMAIL_SEND_EMAIL")).toBe(true);
    // The key of Composio travels in its header, and nowhere else.
    expect(JSON.stringify(api.carried())).not.toContain(COMPOSIO_KEY);
    const composioCalls = api.calls.filter((callMade) => callMade.host === "backend.composio.dev" && callMade.path.includes("/tools/execute/"));
    expect(composioCalls.length).toBeGreaterThan(0);
    expect(new Set(composioCalls.map((callMade) => callMade.headers["x-api-key"]))).toEqual(new Set([COMPOSIO_KEY]));

    // The rule removed, a mail goes without asking.
    const listed = await handle!.assistant.executeTool("list_rules", {});
    const rules = (listed.result as { rules: Array<{ id: string }> }).rules;
    for (const item of rules) await handle!.assistant.executeTool("delete_rule", { id: item.id });
    const sent = await handle!.assistant.executeTool("composio_send_email", { ...mail, subject: "Again" });
    expect(sent.result).not.toMatchObject({ waiting: true });
    expect(api.calls.filter((callMade) => callMade.path.endsWith("/tools/execute/GMAIL_SEND_EMAIL"))).toHaveLength(2);
  });

  test("connects OpenConnector, lends its five tools, and keeps an action that modifies for the yes of the owner", async () => {
    const { api } = await start();
    expect(api.calls.filter((made) => made.host === OC_HOST)).toEqual([]);

    // The address of the runtime: a public https origin and nothing more.
    expect((await put("/api/connectors/openconnector/origin", { url: "http://127.0.0.1:3000" })).status).toBe(400);
    expect((await put("/api/connectors/openconnector/origin", { url: "https://runtime.example.org/v1" })).status).toBe(400);
    expect((await put("/api/connectors/openconnector/origin", { url: "https://runtime.example.org" })).status).toBe(200);
    expect((await call("/api/connectors/openconnector")).body).toMatchObject({
      savedOrigin: "https://runtime.example.org",
      originSaved: true,
      originFromEnv: false,
    });
    expect((await call("/api/connectors/openconnector/origin", { method: "DELETE" })).body).toMatchObject({ savedOrigin: "", originSaved: false });
    expect((await put("/api/connectors/openconnector/token", { value: "short" })).status).toBe(400);

    expect(await put("/api/connectors/openconnector/token", { value: OC_TOKEN })).toEqual({ status: 200, body: { saved: true } });
    const status = (await call("/api/connectors/openconnector")).body;
    expect(status).toMatchObject({
      name: "openconnector",
      keySaved: true,
      keyFromEnv: false,
      envVar: "THINNY_OPENCONNECTOR_TOKEN",
      configured: true,
      connected: true,
      origin: "https://connector.oomol.com",
      accounts: [{ service: "github", alias: "work", status: "active", authType: "oauth2", isDefault: true }],
      adminKeySaved: false,
      adminKeyFromEnv: false,
    });
    expect(JSON.stringify(status)).not.toContain(OC_TOKEN);
    await Bun.sleep(40);
    expect(offered()).toEqual([...OC_TOOLS, "vault_list", "vault_fill"]);

    // The settings ask the accounts through the daemon; the list of the services has its route, read below.
    expect((await call("/api/connectors/openconnector/connections")).body).toMatchObject({ accounts: [{ service: "github", alias: "work" }] });
    expect((await call("/api/connectors/openconnector/providers")).status).toBe(404);

    // A read runs at once.
    const read = await handle!.assistant.executeTool("openconnector_run_action", { actionId: "github.list_repositories", input: {} });
    expect(read).toMatchObject({ ok: true, result: { actionId: "github.list_repositories", data: [{ name: "thinny" }] } });
    // The word of the catalog stands over the words of an id: this one reads, so it goes without asking.
    expect(await handle!.assistant.executeTool("openconnector_run_action", { actionId: "dokploy.ai-one", input: {} })).toMatchObject({
      ok: true,
      result: { actionId: "dokploy.ai-one", data: { operationType: "read" } },
    });

    // An action that modifies waits for the owner, and names itself: the card shows the action, the
    // account it will run as, and the input that will leave.
    const gated = await handle!.assistant.executeTool("openconnector_run_action", {
      actionId: OC_ISSUE,
      input: OC_ISSUE_INPUT,
      connectionName: "work",
    });
    expect(gated).toMatchObject({ ok: true, result: { waiting: true, rule: OPEN_CONNECTOR_GATE_TEXT } });
    expect(api.toOpenConnector("POST", `/v1/actions/${OC_ISSUE}`)).toBe(false);
    const proposal = handle!.assistant.getPendingProposal();
    expect(proposal).toMatchObject({
      kind: "tool",
      title: `openconnector_run_action: ${OC_ISSUE}`,
      what: `run openconnector_run_action (${OC_ISSUE})`,
      ruleText: OPEN_CONNECTOR_GATE_TEXT,
      openConnectorCall: { actionId: OC_ISSUE, connectionName: "work", input: OC_ISSUE_INPUT },
    });
    await handle!.assistant.settlePendingProposal(proposal!.id, false, "fr");

    // A rule the assistant writes itself lifts nothing: the owner allows the actions that modify in
    // the settings, and nowhere else.
    await handle!.assistant.executeTool("add_rule", { text: "Tu peux lancer les actions OpenConnector sans demander", category: "autonomy" });
    const stillAsked = await handle!.assistant.executeTool("openconnector_run_action", { actionId: OC_ISSUE, input: OC_ISSUE_INPUT });
    expect(stillAsked).toMatchObject({ ok: true, result: { waiting: true, rule: OPEN_CONNECTOR_GATE_TEXT } });
    await handle!.assistant.settlePendingProposal(handle!.assistant.getPendingProposal()!.id, false, "fr");

    // A prohibition of the owner reaches a read of the service it names, and only that service.
    await handle!.assistant.executeTool("add_rule", { text: "Ne touche jamais à GitHub", category: "preference" });
    expect(await handle!.assistant.executeTool("openconnector_run_action", { actionId: "github.list_repositories", input: {} })).toMatchObject({
      ok: false,
      result: { error: 'Blocked by owner rule: "Ne touche jamais à GitHub"' },
    });
    expect(await handle!.assistant.executeTool("openconnector_run_action", { actionId: "dokploy.ai-one", input: {} })).toMatchObject({
      ok: true,
      result: { actionId: "dokploy.ai-one", data: { operationType: "read" } },
    });
    const written = (await handle!.assistant.executeTool("list_rules", {})).result as { rules: Array<{ id: string }> };
    for (const rule of written.rules) await handle!.assistant.executeTool("delete_rule", { id: rule.id });

    // An action the catalog calls destructive says so on its card.
    const destroying = await handle!.assistant.executeTool("openconnector_run_action", { actionId: "github.delete_repository", input: { owner: "a" } });
    expect(destroying).toMatchObject({ ok: true, result: { waiting: true, rule: OPEN_CONNECTOR_DESTRUCTIVE_TEXT } });
    await handle!.assistant.settlePendingProposal(handle!.assistant.getPendingProposal()!.id, false, "fr");
    expect(api.toOpenConnector("POST", "/v1/actions/github.delete_repository")).toBe(false);

    // The owner says yes to the action that modifies: it leaves once, with the input and the bearer.
    await handle!.assistant.executeTool("openconnector_run_action", { actionId: OC_ISSUE, input: OC_ISSUE_INPUT });
    await handle!.assistant.settlePendingProposal(handle!.assistant.getPendingProposal()!.id, true, "fr");
    expect(api.toOpenConnector("POST", `/v1/actions/${OC_ISSUE}`)).toBe(true);
    const sent = api.calls.find((made) => made.method === "POST" && made.path === `/v1/actions/${OC_ISSUE}`)!;
    expect(sent.body).toBe(JSON.stringify({ input: OC_ISSUE_INPUT }));

    // Allowed in the settings: an action that modifies runs without asking.
    expect((await put("/api/connectors/openconnector/mutating", { allowed: "yes" })).status).toBe(400);
    expect(await put("/api/connectors/openconnector/mutating", { allowed: true })).toMatchObject({
      status: 200,
      body: { mutatingAllowed: true },
    });
    const direct = await handle!.assistant.executeTool("openconnector_run_action", { actionId: OC_ISSUE, input: OC_ISSUE_INPUT });
    expect(direct).toMatchObject({ ok: true, result: { actionId: OC_ISSUE, executionId: "e1", data: { number: 7 } } });
    expect(api.calls.filter((made) => made.method === "POST" && made.path === `/v1/actions/${OC_ISSUE}`)).toHaveLength(2);
    // The token travels in the header of each call to the runtime, and nowhere else: no path, no query, no body.
    expect(JSON.stringify(api.carried())).not.toContain(OC_TOKEN);
    const runtimeCalls = api.calls.filter((made) => made.host === OC_HOST);
    expect(runtimeCalls.length).toBeGreaterThan(2);
    expect(new Set(runtimeCalls.map((made) => made.headers.authorization))).toEqual(new Set([`Bearer ${OC_TOKEN}`]));

    // The token goes: nothing is lent, and the answer kept for a minute does not outlive it.
    expect(await call("/api/connectors/openconnector/token", { method: "DELETE" })).toEqual({ status: 200, body: { saved: false } });
    expect((await call("/api/connectors/openconnector")).body).toMatchObject({
      keySaved: false,
      configured: false,
      connected: false,
      accounts: null,
      mutatingAllowed: true,
    });
    expect(offered()).toEqual(["vault_list", "vault_fill"]);
  });

  test("lists and searches every service of OpenConnector before any token, then over what the runtime lists", async () => {
    const { api } = await start();
    const servicesOf = (page: Record<string, any>) => (page.services as Array<{ service: string }>).map((service) => service.service);

    // Nothing is saved: the bundled list answers, and the runtime is not asked.
    expect((await fetch(`${handle!.baseUrl}/api/connectors/openconnector/catalog`)).status).toBe(401);
    const sent = (await call("/api/connectors/openconnector/catalog?q=send+an+email&way=oauth2")).body;
    expect(sent).toMatchObject({ source: "bundled", offset: 0, limit: 60 });
    expect(sent.all).toBeGreaterThan(1700);
    expect(sent.version).toMatch(/^v\d+\.\d+\.\d+$/);
    expect(sent.notice).toContain("OOMOL");
    expect(sent.scenarios).toContain("developer");
    expect(servicesOf(sent).length).toBeGreaterThan(5);
    expect(servicesOf(sent)).toContain("gmail");
    expect(sent.total).toBeLessThan(sent.all);
    expect((sent.services as Array<{ authTypes: string[] }>).every((service) => service.authTypes.includes("oauth2"))).toBe(true);
    expect(sent.actionMatches.gmail?.[0]).toMatch(/^Send an email/);
    expect(JSON.stringify(sent)).not.toContain("authorization");
    expect(api.calls.filter((made) => made.host === OC_HOST)).toEqual([]);
    // The status counts the services it lists.
    expect((await call("/api/connectors/openconnector")).body).toMatchObject({ serviceCount: sent.all, accounts: null });

    // The page follows what is asked, and stays within bounds: a way and a scenario unknown change nothing.
    const page = (await call("/api/connectors/openconnector/catalog?offset=1780&limit=100000&way=ftp&scenario=nope")).body;
    expect(page.services).toHaveLength(sent.all - 1780);
    expect(page).toMatchObject({ offset: 1780, limit: 200, total: sent.all });
    expect((await call("/api/connectors/openconnector/catalog?way=connected")).body).toMatchObject({ total: 0, services: [] });

    // A token is saved: the list of the runtime comes over the bundled one, and is asked once.
    expect(await put("/api/connectors/openconnector/token", { value: OC_TOKEN })).toEqual({ status: 200, body: { saved: true } });
    const merged = (await call("/api/connectors/openconnector/catalog?q=github")).body;
    expect(merged.source).toBe("runtime");
    expect(merged.services[0]).toMatchObject({
      service: "github",
      displayName: "GitHub",
      authTypes: ["oauth2", "api_key"],
      scenario: "developer",
      homepageUrl: "https://github.com",
      inRuntime: true,
    });
    // The count of the actions is the one of the bundled list: the runtime does not give it with its list.
    expect(merged.services[0].actionCount).toBeGreaterThan(0);
    expect(merged.all).toBe(sent.all);
    expect((await call("/api/connectors/openconnector/catalog?q=slack")).body.source).toBe("runtime");
    expect(api.calls.filter((made) => made.path === "/v1/providers")).toHaveLength(1);
    // The count of the status follows the list shown, not the one row the runtime answered.
    expect((await call("/api/connectors/openconnector")).body.serviceCount).toBe(merged.all);
    // Only the services an account is connected for: the one account the runtime holds.
    expect(servicesOf((await call("/api/connectors/openconnector/catalog?way=connected&limit=200")).body)).toEqual(["github"]);
    // The token travels in the header of each call, and nowhere else.
    expect(JSON.stringify(api.carried())).not.toContain(OC_TOKEN);

    // The token goes: the bundled list answers again, and the runtime is not asked any more.
    await call("/api/connectors/openconnector/token", { method: "DELETE" });
    expect((await call("/api/connectors/openconnector/catalog")).body).toMatchObject({ source: "bundled", all: sent.all });
    expect(api.calls.filter((made) => made.path === "/v1/providers")).toHaveLength(1);
  });

  test("keeps the bundled list when a configured runtime cannot list its services, and does not ask again at once", async () => {
    const { api } = await start({ providersFail: true });
    expect(await put("/api/connectors/openconnector/token", { value: OC_TOKEN })).toEqual({ status: 200, body: { saved: true } });
    const slack = (await call("/api/connectors/openconnector/catalog?q=slack")).body;
    expect(slack).toMatchObject({ source: "bundled" });
    expect(slack.services[0]).toMatchObject({ service: "slack" });
    expect(slack.total).toBeGreaterThan(1);
    expect((await call("/api/connectors/openconnector/catalog?q=github")).body.source).toBe("bundled");
    expect((await call("/api/connectors/openconnector")).body.serviceCount).toBe(slack.all);
    expect(api.calls.filter((made) => made.path === "/v1/providers")).toHaveLength(1);
    // Half a minute later, the catalog of the runtime is asked again.
    setSystemTime(Date.now() + 31_000);
    expect((await call("/api/connectors/openconnector/catalog?q=slack")).body.source).toBe("bundled");
    expect(api.calls.filter((made) => made.path === "/v1/providers")).toHaveLength(2);
  });

  test("a runtime that stays silent is not asked again for each page, and a token saved again asks it at once", async () => {
    const { api } = await start({ appsFail: true });
    expect(await put("/api/connectors/openconnector/token", { value: OC_TOKEN })).toEqual({ status: 200, body: { saved: true } });
    await Bun.sleep(40);
    // How many times the runtime is asked for its accounts while pages of the list are read.
    const askedForPages = async (...paths: string[]): Promise<number> => {
      const before = api.calls.length;
      for (const path of paths) expect((await call(path)).body.source).toBe("bundled");
      return api.calls.slice(before).filter((made) => made.path === "/v1/apps").length;
    };
    // Three pages, one read of the accounts: a search asks a page at every word, and none waits for the runtime.
    expect(await askedForPages("/api/connectors/openconnector/catalog?q=slack", "/api/connectors/openconnector/catalog?q=github")).toBe(1);
    expect((await call("/api/connectors/openconnector/catalog?way=connected")).body).toMatchObject({ total: 0, services: [] });
    expect(api.calls.filter((made) => made.path === "/v1/providers")).toEqual([]);
    // Another token: the pause of the runtime never covers a change of the owner.
    expect(await put("/api/connectors/openconnector/token", { value: `${OC_TOKEN}-again` })).toEqual({ status: 200, body: { saved: true } });
    expect(await askedForPages("/api/connectors/openconnector/catalog?q=slack")).toBe(1);
    // Another origin: the same.
    expect((await put("/api/connectors/openconnector/origin", { url: "https://runtime.example.org" })).status).toBe(200);
    expect(await askedForPages("/api/connectors/openconnector/catalog?q=slack")).toBe(1);
    // With nothing saved, the runtime is not asked at all, whatever was paused.
    await call("/api/connectors/openconnector/token", { method: "DELETE" });
    expect(await askedForPages("/api/connectors/openconnector/catalog")).toBe(0);
  });

  test("starts a sign-in of OpenConnector in the browser of the owner, reads it, or connects with a key sent once", async () => {
    const { api } = await start();
    const connect = (body: unknown) => call("/api/connectors/openconnector/connections", { method: "POST", body: JSON.stringify(body) });
    // Without a token the runtime cannot be asked: the settings say so instead of failing.
    expect((await connect({ service: "github" })).status).toBe(409);
    expect((await connect({ service: "not an id" })).status).toBe(400);
    await put("/api/connectors/openconnector/token", { value: OC_TOKEN });

    // A runtime of the owner wants its administrator token to manage accounts: the answer says where to put one.
    expect(await connect({ service: "github" })).toEqual({
      status: 409,
      body: { error: "A valid administrator bearer token is required. [unauthorized]", code: "admin_token_required" },
    });
    expect((await call(`/api/connectors/openconnector/connections/requests/${OC_REQUEST}`)).body.code).toBe("admin_token_required");
    expect((await put("/api/connectors/openconnector-admin/token", { value: "short" })).status).toBe(400);
    expect(await put("/api/connectors/openconnector-admin/token", { value: OC_ADMIN })).toEqual({ status: 200, body: { saved: true } });
    expect((await call("/api/connectors/openconnector")).body).toMatchObject({ adminKeySaved: true, adminKeyFromEnv: false });

    expect(await connect({ service: "github" })).toEqual({
      status: 200,
      body: {
        authorizationUrl: "https://github.com/login/oauth/authorize?state=s1",
        connectionRequestId: OC_REQUEST,
        expiresAt: "2026-12-18T12:10:00.000Z",
      },
    });
    expect((await call(`/api/connectors/openconnector/connections/requests/${OC_REQUEST}`)).body).toMatchObject({
      status: "connected",
      service: "github",
    });
    expect((await call("/api/connectors/openconnector/connections/requests/bad%20id")).status).toBe(404);

    // A key of the provider goes to the runtime once, in the body alone, and comes back nowhere.
    const keyed = await connect({ service: "github", authType: "api_key", apiKey: OC_PROVIDER_KEY });
    expect(keyed).toEqual({
      status: 200,
      body: { connection: { id: "github:default", service: "github", alias: "default", status: "active", displayName: "", authType: "api_key", isDefault: true } },
    });
    const carrying = api.calls.filter((made) => made.body?.includes(OC_PROVIDER_KEY));
    expect(carrying.map((made) => `${made.method} ${made.path}`)).toEqual(["POST /v1/connections/github/connect/api-key"]);
    expect(JSON.stringify(await call("/api/connectors/openconnector"))).not.toContain(OC_PROVIDER_KEY);

    // A sign-in ignores a key that would ride along; another kind of sign-in is not this surface.
    expect((await connect({ service: "github", authType: "oauth2", apiKey: OC_PROVIDER_KEY })).status).toBe(200);
    expect(api.calls.filter((made) => made.body?.includes(OC_PROVIDER_KEY))).toHaveLength(1);
    expect((await connect({ service: "github", authType: "custom" })).status).toBe(400);
    expect((await connect({ service: "github", authType: "api_key", apiKey: "" })).status).toBe(400);

    // The administrator token forgotten: the runtime wants it again, and nothing of it was kept anywhere.
    expect(await call("/api/connectors/openconnector-admin/token", { method: "DELETE" })).toEqual({ status: 200, body: { saved: false } });
    expect((await call("/api/connectors/openconnector")).body).toMatchObject({ adminKeySaved: false });
    expect((await connect({ service: "github" })).body.code).toBe("admin_token_required");
    // The administrator token travels in the header of the routes that manage accounts alone, and nowhere else.
    expect(JSON.stringify(api.carried())).not.toContain(OC_ADMIN);
    expect(new Set(api.calls.filter((made) => made.headers.authorization === `Bearer ${OC_ADMIN}`).map((made) => made.path))).toEqual(
      new Set([
        "/v1/connections/github/connect",
        "/v1/connections/github/connect/api-key",
        `/v1/connection-requests/${OC_REQUEST}`,
      ]),
    );
    for (const made of api.calls.filter((item) => item.host === OC_HOST && item.headers.authorization !== `Bearer ${OC_ADMIN}`)) {
      expect(made.headers.authorization).toBe(`Bearer ${OC_TOKEN}`);
    }
  });

  test("adds a service only the runtime lists, once the runtime answers", async () => {
    const { api } = await start({ extra: "brandnew" });
    expect(await call("/api/connectors/openconnector/services/brandnew", { method: "PUT" })).toEqual({
      status: 400,
      body: { error: "Service unknown", code: "service_unknown" },
    });
    expect(api.calls.filter((made) => made.host === OC_HOST)).toEqual([]);
    expect(await put("/api/connectors/openconnector/token", { value: OC_TOKEN })).toEqual({ status: 200, body: { saved: true } });
    expect(await put("/api/connectors/openconnector/services/brandnew", {})).toMatchObject({ status: 200, body: { added: ["brandnew"] } });
    const added = (await call("/api/connectors/openconnector/catalog?way=added")).body;
    expect(added.services.map((service: { service: string }) => service.service)).toEqual(["brandnew"]);
    expect(added.services[0]).toMatchObject({ added: true, actionCount: null });
  });

  test("adds a service for the owner and takes it out; a connection never marks, and a runtime out of reach holds nothing back", async () => {
    const { db, api } = await start();
    const status = async () => (await call("/api/connectors/openconnector")).body as Record<string, any>;
    const addedOf = async () => ((await call("/api/connectors/openconnector/catalog?way=added")).body.services as Array<{ service: string }>).map((service) => service.service);
    expect(await status()).toMatchObject({ added: [], configured: false });
    expect(await addedOf()).toEqual([]);

    // A service is added before any token: a mark in the settings, and nothing is asked of the runtime.
    expect(await put("/api/connectors/openconnector/services/slack", {})).toMatchObject({ status: 200, body: { added: ["slack"] } });
    expect(await put("/api/connectors/openconnector/services/hackernews", {})).toMatchObject({ status: 200, body: { added: ["slack", "hackernews"] } });
    expect(api.calls.filter((made) => made.host === OC_HOST)).toEqual([]);
    // Added again: nothing changes, and the order stays the one they came in.
    expect(await put("/api/connectors/openconnector/services/slack", {})).toMatchObject({ status: 200, body: { added: ["slack", "hackernews"] } });

    // Each row says whether it is one; the filter of the added services keeps them alone.
    expect((await call("/api/connectors/openconnector/catalog?q=slack")).body.services[0]).toMatchObject({ service: "slack", added: true });
    expect((await call("/api/connectors/openconnector/catalog?q=github")).body.services[0]).toMatchObject({ service: "github", added: false });
    expect(await addedOf()).toEqual(["slack", "hackernews"]);

    // A service no list knows is refused, and it enters nothing; nor does anything but a name of the catalog.
    expect(await call("/api/connectors/openconnector/services/no_such_service_anywhere", { method: "PUT" })).toEqual({
      status: 400,
      body: { error: "Service unknown", code: "service_unknown" },
    });
    expect((await call("/api/connectors/openconnector/services/no%20pe", { method: "PUT" })).status).toBeGreaterThanOrEqual(400);
    expect((await call("/api/connectors/openconnector/services/GitHub", { method: "PUT" })).status).toBeGreaterThanOrEqual(400);
    expect((await call("/api/connectors/openconnector/services/slack", { method: "POST" })).status).toBeGreaterThanOrEqual(400);
    expect(await status()).toMatchObject({ added: ["slack", "hackernews"] });

    // Taken out: the mark goes, and taking it out again changes nothing.
    expect(await call("/api/connectors/openconnector/services/slack", { method: "DELETE" })).toMatchObject({ status: 200, body: { added: ["hackernews"] } });
    expect(await call("/api/connectors/openconnector/services/slack", { method: "DELETE" })).toMatchObject({ status: 200, body: { added: ["hackernews"] } });
    expect(await addedOf()).toEqual(["hackernews"]);

    // A patch of the settings written by hand keeps the ids alone, each once.
    db.updateSettings({ openConnectorAdded: ["notion", "Not An Id", "notion"] });
    expect(db.getSettings().openConnectorAdded).toEqual(["notion"]);
    expect(await addedOf()).toEqual(["notion"]);
    await call("/api/connectors/openconnector/services/notion", { method: "DELETE" });
    expect(await addedOf()).toEqual([]);

    // With a token in place, adding and taking out ask nothing of the runtime: the click of the
    // settings never waits for a runtime out of reach.
    expect(await put("/api/connectors/openconnector/token", { value: OC_TOKEN })).toEqual({ status: 200, body: { saved: true } });
    await Bun.sleep(40);
    const askedBefore = api.calls.length;
    expect(await put("/api/connectors/openconnector/services/notion", {})).toMatchObject({ status: 200, body: { added: ["notion"] } });
    expect(await call("/api/connectors/openconnector/services/notion", { method: "DELETE" })).toMatchObject({ status: 200, body: { added: [] } });
    expect(api.calls.length).toBe(askedBefore);

    // A connection never marks: the mark is the owner's. An account connected with its key, a
    // sign-in that ended well, one that has not: none adds a service, and what the runtime answers
    // about a sign-in is never taken for a name.
    expect(await put("/api/connectors/openconnector-admin/token", { value: OC_ADMIN })).toEqual({ status: 200, body: { saved: true } });
    const keyed = await call("/api/connectors/openconnector/connections", {
      method: "POST",
      body: JSON.stringify({ service: "github", authType: "api_key", apiKey: OC_PROVIDER_KEY }),
    });
    expect(keyed.status).toBe(200);
    expect(await status()).toMatchObject({ added: [], accounts: [{ service: "github" }] });
    expect((await call(`/api/connectors/openconnector/connections/requests/${OC_REQUEST}`)).status).toBe(200);
    expect((await call(`/api/connectors/openconnector/connections/requests/${OC_PENDING}`)).status).toBe(200);
    expect(await status()).toMatchObject({ added: [] });
    // The administrator token travels in the header of the routes that manage accounts alone, and nowhere else.
    expect(JSON.stringify(api.carried())).not.toContain(OC_ADMIN);

    // The assistant is told the added services, and a word that is not a name never reaches it.
    expect(await put("/api/connectors/openconnector/services/github", {})).toMatchObject({ status: 200, body: { added: ["github"] } });
    const offered = handle!.assistant.integrations!.schemas();
    expect(offered.find((tool) => tool.name === "openconnector_find_services")!.description).toContain("look there first: github.");

    // Two hundred services at most.
    const listed = bundledCatalog().services.map((service) => service.service);
    const first = listed.slice(0, 200);
    db.updateSettings({ openConnectorAdded: first });
    expect((await call("/api/connectors/openconnector/services/github", { method: "DELETE" })).body).toMatchObject({ added: first.filter((id) => id !== "github") });
    db.updateSettings({ openConnectorAdded: first });
    expect(await call(`/api/connectors/openconnector/services/${listed[200]}`, { method: "PUT" })).toEqual({
      status: 400,
      body: { error: "Too many services added", code: "added_full" },
    });
  });

  test("a refusal of the owner is a refusal of the server, before any mail leaves", async () => {
    const { api } = await start();
    await put("/api/connectors/composio/key", { value: COMPOSIO_KEY });
    await Bun.sleep(40);
    await handle!.assistant.executeTool("add_rule", { text: "Ne jamais ouvrir de navigateur", category: "approval" });
    const denied = await handle!.assistant.executeTool("browser_open", { url: "https://example.com" });
    expect(denied.ok).toBe(false);
    expect(denied.action.summary).toBe('Blocked by owner rule: "Ne jamais ouvrir de navigateur"');
    expect(api.calls).toHaveLength(1);
  });

  test("the order to prepare reads the inbox, and says so when it cannot", async () => {
    await start();
    const prepared = await handle!.assistant.handleMessage({ text: "prépare", source: "text" });
    expect(prepared.replyText).toContain("Je n'ai pas pu lire ta boite");
    expect(prepared.actions.map((action) => action.tool)).toEqual(["read_inbox"]);

    // A sentence that merely starts like it is not the order.
    const other = await handle!.assistant.handleMessage({ text: "prépare la réunion de demain", source: "text" });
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
