import { beforeEach, describe, expect, test } from "bun:test";
import { ConnectorError } from "../src/connector-error";
import { bundledServiceCount } from "../src/openconnector-catalog";
import { clearPublicHostCache, type HostLookup } from "../src/public-host";
import type { Fetcher } from "../src/telegram";
import {
  OPENCONNECTOR_HOSTED_ORIGIN,
  OPENCONNECTOR_ORIGIN_VAR,
  OpenConnectorConnector,
  isActionId,
  isServiceId,
  validateOpenConnectorOrigin,
} from "../src/openconnector-connector";

// Invented, and written in two parts so that they read as none: they open nothing.
const TOKEN = ["fake-openconnector", "token-for-tests-only-0000"].join("_");
const GITHUB_KEY = ["fake-github", "key-for-tests-only-0000"].join("-");
const ORIGIN = "https://connect.example.org";
const ENV_ORIGIN = "https://env.example.org";
const REQUEST_ID = "r-11111111-2222";

/** Every address resolves to a public one, whatever the name. */
const PUBLIC_DNS: HostLookup = async () => [{ address: "93.184.216.34", family: 4 }];

const APP = {
  id: "gmail:default",
  service: "gmail",
  status: "active",
  alias: "default",
  authType: "oauth2",
  displayName: "Alex",
  accountLabel: "Alex",
  isDefault: true,
  scopes: ["gmail.send"],
};

const PROVIDERS = [
  {
    service: "github",
    displayName: "GitHub",
    iconUrl: null,
    homepageUrl: "https://github.com",
    categories: [{ id: "developer", displayName: "developer" }],
    scenario: "developer",
    authTypes: ["api_key", "oauth2"],
  },
  {
    service: "hackernews",
    displayName: "Hacker News",
    iconUrl: null,
    homepageUrl: null,
    categories: [{ id: "communication", displayName: "communication" }],
    authTypes: ["no_auth"],
  },
];

const GET_USER = {
  id: "github.get_current_user",
  service: "github",
  name: "get_current_user",
  description: "Read the user the token belongs to.",
  requiredScopes: [],
  providerPermissions: [],
  inputSchema: { type: "object", properties: {}, required: [] },
  outputSchema: { type: "object", properties: { login: { type: "string" } } },
  followUpActions: [{ actionId: "github.list_repositories" }],
  asyncLifecycle: null,
  execution: { locallyExecutable: true, catalogOnly: false, needsCredential: true, noAuthRunnable: false },
  operationType: "read",
};

const CREATE_ISSUE = {
  ...GET_USER,
  id: "github.create_issue",
  name: "create_issue",
  description: "Create an issue in a repository.",
  requiredScopes: ["repo"],
  inputSchema: {
    type: "object",
    properties: { owner: { type: "string" }, repo: { type: "string" }, title: { type: "string" } },
    required: ["owner", "repo", "title"],
  },
  followUpActions: [],
  operationType: "write",
};

/** What the runtime lists for a service that needs no account: a virtual connection, not one of the owner. */
const VIRTUAL = {
  id: "hackernews:default",
  providerAccountId: "hackernews:public",
  service: "hackernews",
  status: "active",
  alias: "default",
  authType: "no_auth",
  displayName: "Hacker News Public",
  accountLabel: "Hacker News Public",
  isDefault: true,
  scopes: [],
};

interface Call {
  host: string;
  path: string;
  query: string;
  method: string;
  authorization: string | undefined;
  alias: string | undefined;
  redirect: RequestInit["redirect"] | undefined;
  body: unknown;
}

/**
 * Stands in for an OpenConnector runtime: records each call and answers as the runtime would,
 * with its envelope. Nothing leaves this function.
 */
function runtime() {
  const calls: Call[] = [];
  const overrides = new Map<string, () => Response>();
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const envelope = (data: unknown, meta: Record<string, unknown> = {}) =>
    json({ success: true, message: "OK", data, meta });
  const fetcher: Fetcher = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    calls.push({
      host: url.host,
      path: url.pathname,
      query: url.search,
      method,
      authorization: headers.get("authorization") ?? undefined,
      alias: headers.get("x-oo-connector-alias") ?? undefined,
      redirect: init?.redirect,
      body: typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined,
    });
    const override = overrides.get(`${method} ${url.pathname}`);
    if (override) return override();
    switch (url.pathname) {
      case "/v1/apps":
        return envelope([VIRTUAL, APP]);
      case "/v1/providers":
        return envelope(PROVIDERS);
      case "/v1/actions":
        return envelope([GET_USER, CREATE_ISSUE]);
      case "/v1/actions/github.get_current_user":
        return envelope(GET_USER);
      case "/v1/actions/github.delete_repository":
        return envelope({ ...GET_USER, id: "github.delete_repository", name: "delete_repository", operationType: "destructive" });
      case "/v1/actions/dokploy.ai-one":
        // The catalog says read where the words of the id would ask.
        return envelope({ ...GET_USER, id: "dokploy.ai-one", service: "dokploy", name: "ai-one", operationType: "read" });
      case "/v1/actions/github.create_issue":
        return envelope({ id: 1, number: 7 }, { executionId: "e1", actionId: "github.create_issue", auditPersisted: true });
      case "/v1/connections/gmail/connect":
        return envelope({
          authorizationUrl: "https://accounts.google.com/o/oauth2/auth?state=s1",
          stateHandle: "s1",
          connectionRequestId: REQUEST_ID,
          status: "initiated",
          expiresAt: "2026-12-18T12:10:00.000Z",
        });
      case `/v1/connection-requests/${REQUEST_ID}`:
        return envelope({
          connectionRequestId: REQUEST_ID,
          service: "gmail",
          status: "connected",
          appId: "gmail:default",
          errorCode: null,
          errorMessage: null,
          expiresAt: "2026-12-18T12:10:00.000Z",
          createdAt: 1_700_000_000_000,
          updatedAt: 1_700_000_005_000,
        });
      case "/v1/connections/github/connect/api-key":
        return envelope({ ...APP, id: "github:default", service: "github", authType: "api_key", providerAccountId: "42", comment: null });
      default:
        return new Response("token not found", { status: 404 });
    }
  };
  const answer = (method: string, path: string, response: () => Response) => {
    overrides.set(`${method} ${path}`, response);
  };
  const to = (path: string) => calls.filter((call) => call.path === path);
  return { calls, fetcher, answer, to };
}

function connector(
  api: ReturnType<typeof runtime>,
  patch: {
    token?: string | null;
    adminToken?: string | null;
    origin?: string | null;
    env?: Record<string, string | undefined>;
    dns?: HostLookup;
    now?: () => number;
    fetch?: Fetcher;
  } = {},
) {
  return new OpenConnectorConnector(
    {
      token: async () => (patch.token === undefined ? TOKEN : patch.token),
      adminToken: async () => (patch.adminToken === undefined ? null : patch.adminToken),
      origin: async () => (patch.origin === undefined ? "" : patch.origin),
    },
    {
      fetch: patch.fetch ?? api.fetcher,
      dnsLookup: patch.dns ?? PUBLIC_DNS,
      env: patch.env ?? {},
      now: patch.now,
      timeoutMs: patch.fetch ? 40 : undefined,
    },
  );
}

/** The message, the status and the code of a ConnectorError, or the failure as text. */
async function failure(run: () => Promise<unknown>): Promise<{ message: string; status: number | null; code: string | null }> {
  try {
    await run();
  } catch (error) {
    if (error instanceof ConnectorError) return { message: error.message, status: error.status, code: error.code };
    return { message: String(error), status: null, code: null };
  }
  return { message: "", status: null, code: null };
}

describe("the origin of the OpenConnector runtime", () => {
  test("is reduced to a bare https origin", () => {
    expect(validateOpenConnectorOrigin(" HTTPS://Connect.Example.org/ ")).toBe(ORIGIN);
    expect(validateOpenConnectorOrigin("https://connector.oomol.com")).toBe(OPENCONNECTOR_HOSTED_ORIGIN);
  });

  test("refuses what is not one, and says why", async () => {
    const cases: Array<[string, RegExp]> = [
      ["", /empty/],
      ["connect.example.org", /not a URL/],
      ["http://connect.example.org", /https/],
      ["https://user:pass@connect.example.org", /credentials/],
      ["https://connect.example.org/v1", /origin/],
      ["https://connect.example.org/?q=1", /query/],
      ["https://connect.example.org/#x", /fragment/],
      ["https://connect.example.org:8443", /port/],
      ["https://127.0.0.1", /IP address/],
      ["https://[::1]", /IP address/],
      ["https://localhost", /local name/],
      ["https://a.localhost", /local name/],
      ["https://under_score.example.org", /not written as a name/],
    ];
    for (const [value, reason] of cases) {
      const result = await failure(() => Promise.resolve().then(() => validateOpenConnectorOrigin(value)));
      expect(result.message).toMatch(reason);
    }
  });

  test("takes a service id and an action id as the runtime writes them, and nothing else", () => {
    for (const value of ["github", "hackernews", "google_calendar", "a-b_c9"]) expect(isServiceId(value)).toBe(true);
    for (const value of ["", "GitHub", "a.b", "a/b", "a%2Fb", "a b", "..", "x".repeat(101)]) {
      expect(isServiceId(value)).toBe(false);
    }
    for (const value of ["github.get_current_user", "hackernews.get_top_stories", "notion.append_block", "svc.a-b.c_d"]) {
      expect(isActionId(value)).toBe(true);
    }
    for (const value of ["", "github", ".name", "github.", "github..name", "github.na/me", "github.na%2Fme", "github.Na me", "github.n?x"]) {
      expect(isActionId(value)).toBe(false);
    }
  });
});

describe("the OpenConnector connector", () => {
  beforeEach(() => clearPublicHostCache());

  test("is not configured without a token, and asks nothing", async () => {
    const api = runtime();
    const status = await connector(api, { token: null }).status();
    expect(status).toEqual({ configured: false, connected: false, origin: null, serviceCount: bundledServiceCount(), lastError: null });
    expect(api.calls).toHaveLength(0);
    await expect(connector(api, { token: null }).listServices()).rejects.toThrow(/not configured: no token/);
    expect(api.calls).toHaveLength(0);
  });

  test("talks to the gateway hosted by OOMOL when the settings hold no origin", async () => {
    const api = runtime();
    const status = await connector(api).status();
    expect(status).toMatchObject({ configured: true, connected: true, origin: OPENCONNECTOR_HOSTED_ORIGIN });
    expect(api.to("/v1/apps")).toHaveLength(1);
    expect(api.calls[0]!.host).toBe("connector.oomol.com");
  });

  test("reads its origin from the environment before the settings", async () => {
    const api = runtime();
    const status = await connector(api, { origin: ORIGIN, env: { [OPENCONNECTOR_ORIGIN_VAR]: `${ENV_ORIGIN}/` } }).status();
    expect(status).toMatchObject({ configured: true, connected: true, origin: ENV_ORIGIN });
    expect(api.calls[0]!.host).toBe("env.example.org");
  });

  test("sends the token as a bearer to the origin only, and never follows a redirect", async () => {
    const api = runtime();
    await connector(api, { origin: ORIGIN }).listConnections();
    await connector(api, { origin: ORIGIN }).listServices();
    expect(api.calls.length).toBeGreaterThan(1);
    for (const call of api.calls) {
      expect(call.host).toBe("connect.example.org");
      expect(call.authorization).toBe(`Bearer ${TOKEN}`);
      expect(call.redirect).toBe("error");
    }
  });

  test("refuses an origin that resolves to a private address before anything is sent", async () => {
    const api = runtime();
    const privateDns: HostLookup = async () => [{ address: "127.0.0.1", family: 4 }];
    const status = await connector(api, { origin: "https://tunnel.example.org", dns: privateDns }).status();
    // The origin stays the one the connector is told to talk to, so that the settings name it.
    expect(status).toEqual({
      configured: true,
      connected: false,
      origin: "https://tunnel.example.org",
      serviceCount: bundledServiceCount(),
      lastError: "The host of OpenConnector resolved to a private, reserved or local address",
    });
    const result = await failure(() => connector(api, { origin: ORIGIN, dns: privateDns }).listServices());
    expect(result.message).toBe("The host of OpenConnector resolved to a private, reserved or local address");
    expect(result.code).toBeNull();
    expect(api.calls).toHaveLength(0);
  });

  test("names its refusals by a code, never by the words of a sentence", async () => {
    const api = runtime();
    // A runtime of the owner: its management routes refuse the token of the runtime.
    api.answer("POST", "/v1/connections/github/connect", () =>
      new Response(
        JSON.stringify({ success: false, message: "A valid administrator bearer token is required.", errorCode: "unauthorized" }),
        { status: 401, headers: { "content-type": "application/json" } },
      ),
    );
    const withoutAdmin = await failure(() => connector(api, { origin: ORIGIN }).connectOAuth({ service: "github" }));
    expect(withoutAdmin).toEqual({
      message: "A valid administrator bearer token is required. [unauthorized]",
      status: 401,
      code: "admin_token_required",
    });
    const withAdmin = await failure(() =>
      connector(api, { origin: ORIGIN, adminToken: "admin-token-for-tests-only" }).connectOAuth({ service: "github" }),
    );
    expect(withAdmin.code).toBe("admin_token_refused");

    // The hosted gateway, in plain text: the key itself is refused.
    api.answer("POST", "/v1/connections/github/connect/api-key", () =>
      new Response("invalid token", { status: 401, headers: { "content-type": "text/plain" } }),
    );
    const refused = await failure(() => connector(api, { origin: ORIGIN }).connectApiKey({ service: "github", apiKey: GITHUB_KEY }));
    expect(refused).toEqual({ message: "invalid token", status: 401, code: "runtime_token_refused" });

    // A refused input keeps the code of the runtime, and nothing configured has one of its own.
    api.answer("POST", "/v1/actions/github.create_issue", () =>
      new Response(JSON.stringify({ success: false, message: "Input is not valid", errorCode: "invalid_input", data: [] }), {
        status: 400,
        headers: { "content-type": "application/json" },
      }),
    );
    const invalid = await failure(() =>
      connector(api, { origin: ORIGIN }).run({ actionId: "github.create_issue", input: { owner: "o", repo: "r", title: "t" } }),
    );
    expect(invalid).toEqual({ message: "Input is not valid [invalid_input]", status: 400, code: "invalid_input" });
    const unconfigured = await failure(() => connector(api, { token: null, origin: ORIGIN }).listServices());
    expect(unconfigured).toEqual({
      message: "OpenConnector is not configured: no token",
      status: null,
      code: "not_configured",
    });
  });

  test("says when the runtime refused the token", async () => {
    const api = runtime();
    api.answer("GET", "/v1/apps", () => new Response("token not found", { status: 401 }));
    const status = await connector(api, { origin: ORIGIN }).status();
    expect(status).toMatchObject({ configured: true, connected: false, lastError: "OpenConnector refused the token" });
  });

  test("keeps its answer for a minute, then asks again", async () => {
    const api = runtime();
    let clock = 1_000_000;
    const subject = connector(api, { origin: ORIGIN, now: () => clock });
    await subject.status();
    clock += 59_000;
    await subject.status();
    expect(api.to("/v1/apps")).toHaveLength(1);
    clock += 2_000;
    await subject.status();
    expect(api.to("/v1/apps")).toHaveLength(2);
  });

  test("keeps nothing once the token is gone, and asks again when the token or the runtime changes", async () => {
    const api = runtime();
    let token: string | null = TOKEN;
    let origin = ORIGIN;
    // The host of the connector changes under it: a token that goes, a token and a runtime that change.
    const mutable = new OpenConnectorConnector(
      {
        token: async () => token,
        origin: async () => origin,
      },
      { fetch: api.fetcher, dnsLookup: PUBLIC_DNS, env: {}, now: () => 1_000_000 },
    );
    expect(await mutable.status()).toMatchObject({ configured: true, connected: true, origin: ORIGIN });
    await mutable.listConnections();
    await mutable.listServices("git");
    expect(api.to("/v1/apps")).toHaveLength(1);
    expect(api.to("/v1/providers")).toHaveLength(1);

    // The token goes: the next answer says so at once, without asking.
    token = null;
    expect(await mutable.status()).toEqual({ configured: false, connected: false, origin: null, serviceCount: bundledServiceCount(), lastError: null });
    await expect(mutable.listConnections()).rejects.toThrow(/not configured/);

    // Another token: nothing of the first one is served.
    token = ["fake-openconnector", "token-for-tests-only-0001"].join("_");
    await mutable.status();
    await mutable.listConnections();
    await mutable.listServices("git");
    expect(api.to("/v1/apps")).toHaveLength(2);
    expect(api.to("/v1/providers")).toHaveLength(2);

    // Another runtime: the catalog is read again there.
    origin = "https://other.example.org";
    await mutable.status();
    await mutable.listServices("git");
    expect(api.to("/v1/providers")).toHaveLength(3);
    expect(api.calls.filter((call) => call.path === "/v1/providers").map((call) => call.host)).toEqual([
      "connect.example.org",
      "connect.example.org",
      "other.example.org",
    ]);
  });

  test("lists the accounts the runtime holds, without a credential and without its virtual ones", async () => {
    const api = runtime();
    const apps = await connector(api, { origin: ORIGIN }).listConnections();
    expect(apps).toEqual([
      { id: "gmail:default", service: "gmail", alias: "default", status: "active", displayName: "Alex", authType: "oauth2", isDefault: true },
    ]);
    // The hosted gateway names the alias `connectionName`: both are read.
    api.answer("GET", "/v1/apps", () => {
      const body = { success: true, message: "OK", data: [{ ...APP, connectionName: "work", alias: undefined }], meta: {} };
      return new Response(JSON.stringify(body), { status: 200 });
    });
    const other = await connector(api, { origin: ORIGIN }).listConnections();
    expect(other[0]!.alias).toBe("work");
    expect(JSON.stringify(other)).not.toContain("scopes");
    // The connection the runtime lists for a service that needs no account is not an account of the owner.
    expect(JSON.stringify(apps)).not.toContain("hackernews");
  });

  test("says what an action does, as the catalog says it, from the lists or from a read of its own", async () => {
    const api = runtime();
    const subject = connector(api, { origin: ORIGIN });
    // Not in a list read before: the action is read on its own, once, then kept.
    expect(await subject.operation("github.delete_repository")).toBe("destructive");
    expect(await subject.operation("github.delete_repository")).toBe("destructive");
    expect(api.to("/v1/actions/github.delete_repository")).toHaveLength(1);
    // The word of the catalog stands over the words of the id.
    expect(await subject.operation("dokploy.ai-one")).toBe("read");
    // The actions of a service read before answer without a request.
    await subject.listActions("github");
    expect(await subject.operation("github.create_issue")).toBe("write");
    expect(await subject.operation("github.get_current_user")).toBe("read");
    expect(api.to("/v1/actions/github.create_issue")).toHaveLength(0);
    // Unknown to a list already read, not an id, no token, or a runtime out of reach: nothing is said.
    expect(await subject.operation("github.no_such_action")).toBeNull();
    expect(await subject.operation("not an id")).toBeNull();
    expect(await connector(api, { token: null }).operation("github.create_issue")).toBeNull();
    const down = connector(api, { origin: ORIGIN, fetch: async () => new Response("down", { status: 503 }) });
    expect(await down.operation("hackernews.get_top_stories")).toBeNull();
  });

  test("manages the accounts with the administrator token when one is given, and with the token otherwise", async () => {
    const api = runtime();
    const ADMIN = ["fake-openconnector", "admin-for-tests-only-00"].join("_");
    const asAdmin = connector(api, { origin: ORIGIN, adminToken: ADMIN });
    await asAdmin.connectOAuth({ service: "gmail" });
    await asAdmin.connectApiKey({ service: "github", apiKey: GITHUB_KEY });
    await asAdmin.connectionRequest(REQUEST_ID);
    const managed = ["/v1/connections/gmail/connect", "/v1/connections/github/connect/api-key", `/v1/connection-requests/${REQUEST_ID}`];
    expect(managed.map((path) => api.to(path)[0]!.authorization)).toEqual([`Bearer ${ADMIN}`, `Bearer ${ADMIN}`, `Bearer ${ADMIN}`]);
    // The catalog and the runs keep the token of the runtime.
    await asAdmin.listServices();
    expect(api.to("/v1/providers")[0]!.authorization).toBe(`Bearer ${TOKEN}`);
    // Without an administrator token, the same token goes everywhere.
    const plain = connector(api, { origin: ORIGIN });
    await plain.connectOAuth({ service: "gmail" });
    expect(api.to("/v1/connections/gmail/connect")[1]!.authorization).toBe(`Bearer ${TOKEN}`);
  });

  test("lists the services once, then filters them by itself", async () => {
    const api = runtime();
    const subject = connector(api, { origin: ORIGIN });
    const all = await subject.listServices();
    // The rows carry what the runtime says of a service, and nothing it does not say.
    expect(all).toEqual([
      { service: "github", displayName: "GitHub", categories: ["developer"], authTypes: ["api_key", "oauth2"], scenario: "developer", homepageUrl: "https://github.com" },
      { service: "hackernews", displayName: "Hacker News", categories: ["communication"], authTypes: ["no_auth"], scenario: "", homepageUrl: null },
    ]);
    expect(await subject.listServices("git")).toEqual([all[0]]);
    expect((await subject.listServices("HACKER"))[0]!.service).toBe("hackernews");
    expect((await subject.listServices("developer")).map((service) => service.service)).toEqual(["github"]);
    expect(await subject.listServices("nothing-like-it")).toEqual([]);
    expect(api.to("/v1/providers")).toHaveLength(1);
    expect(api.to("/v1/providers")[0]!.query).toBe("");
  });

  test("reads a service as the catalog shows it, and keeps of its home page only an http or https address", async () => {
    const api = runtime();
    // The list is kept ten minutes: the clock moves between two answers of the runtime.
    let clock = 1_000_000;
    const subject = connector(api, { origin: ORIGIN, now: () => clock });
    const row = (patch: Record<string, unknown>): Record<string, unknown> => ({ service: "github", displayName: "GitHub", authTypes: ["oauth2"], ...patch });
    const answer = (rows: unknown[]) => {
      clock += 11 * 60_000;
      api.answer(
        "GET",
        "/v1/providers",
        () => new Response(JSON.stringify({ success: true, message: "OK", data: rows }), { status: 200, headers: { "content-type": "application/json" } }),
      );
    };

    // A category stands by the name the catalog gives it, else by its id, else as it is written.
    answer([row({ categories: [{ id: "developer" }, "Source", { id: "tools", displayName: "Tools" }], homepageUrl: "javascript:alert(1)" })]);
    expect(await subject.listServices()).toEqual([
      { service: "github", displayName: "GitHub", categories: ["developer", "Source", "Tools"], authTypes: ["oauth2"], scenario: "", homepageUrl: null },
    ]);
    // An http or https address is a link, cut of what surrounds it; any other scheme is not shown.
    answer([row({ homepageUrl: "  https://github.com/open  " })]);
    expect((await subject.listServices())[0]?.homepageUrl).toBe("https://github.com/open");
    answer([row({ homepageUrl: "ftp://github.com" })]);
    expect((await subject.listServices())[0]?.homepageUrl).toBeNull();
    // A row without a service id is not a service.
    answer([row({ service: "not an id!" }), { displayName: "No id" }, "a string"]);
    expect(await subject.listServices()).toEqual([]);
  });

  test("lists the actions of one service once, keeping what the assistant needs", async () => {
    const api = runtime();
    const subject = connector(api, { origin: ORIGIN });
    const actions = await subject.listActions("github");
    expect(actions.map((action) => action.id)).toEqual(["github.get_current_user", "github.create_issue"]);
    expect(actions[1]).toEqual({
      id: "github.create_issue",
      service: "github",
      name: "create_issue",
      description: "Create an issue in a repository.",
      requiredScopes: ["repo"],
      inputSchema: CREATE_ISSUE.inputSchema,
      executable: true,
      needsCredential: true,
      operationType: "write",
    });
    expect(actions[0]!.operationType).toBe("read");
    expect("outputSchema" in actions[1]!).toBe(false);
    await subject.listActions("github");
    expect(api.to("/v1/actions")).toHaveLength(1);
    expect(api.to("/v1/actions")[0]!.query).toBe("?service=github");
    // A service is named as the runtime names it, before anything is sent.
    const result = await failure(() => subject.listActions("../v1/apps"));
    expect(result.message).toMatch(/not written as the runtime/);
    expect(api.calls).toHaveLength(1);
  });

  test("reads one action, and says when the runtime does not know it", async () => {
    const api = runtime();
    const subject = connector(api, { origin: ORIGIN });
    expect((await subject.action("github.get_current_user")).name).toBe("get_current_user");
    api.answer("GET", "/v1/actions/github.nothing", () => {
      const body = { success: false, message: "Unknown action: github.nothing", data: null, errorCode: "unknown_action", meta: {} };
      return new Response(JSON.stringify(body), { status: 404 });
    });
    const result = await failure(() => subject.action("github.nothing"));
    expect(result).toEqual({ message: "Unknown action: github.nothing [unknown_action]", status: 404, code: "unknown_action" });
  });

  test("runs an action with its input, on the account that is named or the default one", async () => {
    const api = runtime();
    const subject = connector(api, { origin: ORIGIN });
    const output = await subject.run({ actionId: "github.create_issue", input: { owner: "a", repo: "b", title: "Ship" } });
    expect(output).toEqual({ data: { id: 1, number: 7 }, executionId: "e1" });
    const first = api.to("/v1/actions/github.create_issue")[0]!;
    expect(first.method).toBe("POST");
    expect(first.body).toEqual({ input: { owner: "a", repo: "b", title: "Ship" } });
    expect(first.alias).toBeUndefined();
    await subject.run({ actionId: "github.create_issue", input: {}, connectionName: "work" });
    expect(api.to("/v1/actions/github.create_issue")[1]!.alias).toBe("work");
    // An input that is not an object never leaves.
    for (const input of [[], "x", 42, null]) {
      const result = await failure(() => subject.run({ actionId: "github.create_issue", input: input as never }));
      expect(result.message).toMatch(/"input" must be an object/);
    }
    expect(api.to("/v1/actions/github.create_issue")).toHaveLength(2);
  });

  test("says what the runtime refused, in the three shapes it answers with, without the token", async () => {
    const api = runtime();
    const subject = connector(api, { origin: ORIGIN });
    api.answer("POST", "/v1/actions/github.create_issue", () => {
      const body = { success: false, message: "title: Required", data: { scope: "body" }, errorCode: "invalid_input", meta: {} };
      return new Response(JSON.stringify(body), { status: 400 });
    });
    const envelope = await failure(() => subject.run({ actionId: "github.create_issue", input: {} }));
    expect(envelope).toEqual({ message: "title: Required [invalid_input]", status: 400, code: "invalid_input" });
    // An answer without its id of run is still an answer.
    api.answer("POST", "/v1/actions/github.create_issue", () => {
      const body = { success: true, message: "OK", data: { ok: true } };
      return new Response(JSON.stringify(body), { status: 200 });
    });
    expect(await subject.run({ actionId: "github.create_issue", input: {} })).toEqual({ data: { ok: true }, executionId: null });
    api.answer("POST", "/v1/connections/github/connect/api-key", () => {
      const body = { errorCode: "forbidden", errorMessage: "The key of this user cannot connect an app" };
      return new Response(JSON.stringify(body), { status: 403 });
    });
    const flat = await failure(() => subject.connectApiKey({ service: "github", apiKey: GITHUB_KEY }));
    // A code of the runtime that says more than "unauthorized" is kept over the name of the route.
    expect(flat).toEqual({
      message: "The key of this user cannot connect an app [forbidden]",
      status: 403,
      code: "forbidden",
    });
    api.answer("GET", "/v1/providers", () => {
      const body = { error: { code: "unauthorized", message: "A runtime token is required." } };
      return new Response(JSON.stringify(body), { status: 401 });
    });
    const middleware = await failure(() => subject.listServices());
    expect(middleware).toEqual({ message: "A runtime token is required. [unauthorized]", status: 401, code: "unauthorized" });
    // A body that is not JSON keeps the default message.
    api.answer("GET", "/v1/providers", () => new Response("<html>Bad gateway</html>", { status: 502 }));
    const plain = await failure(() => connector(api, { origin: ORIGIN }).listServices());
    expect(plain).toEqual({ message: "OpenConnector could not read its services (HTTP 502)", status: 502, code: null });
    // Unless it is the one line the hosted gateway answers a bad key with.
    api.answer("GET", "/v1/providers", () => new Response("invalid token", { status: 401, headers: { "content-type": "text/plain" } }));
    expect(await failure(() => connector(api, { origin: ORIGIN }).listServices())).toEqual({
      message: "invalid token",
      status: 401,
      code: null,
    });
    // An input the runtime refused is said with what it found wrong, a few reasons at most.
    api.answer("POST", "/v1/actions/github.create_issue", () => {
      const body = {
        success: false,
        message: "Action input does not match the action schema.",
        data: [
          { instanceLocation: "#", error: 'Instance does not have required property "owner".' },
          { error: "second" },
          { error: "third" },
          { error: "fourth" },
        ],
        errorCode: "invalid_input",
        meta: {},
      };
      return new Response(JSON.stringify(body), { status: 400 });
    });
    expect((await failure(() => subject.run({ actionId: "github.create_issue", input: {} }))).message).toBe(
      'Action input does not match the action schema.: Instance does not have required property "owner".; second; third [invalid_input]',
    );
    for (const result of [envelope, flat, middleware, plain]) {
      expect(result.message).not.toContain(TOKEN);
      expect(result.message).not.toContain(GITHUB_KEY);
    }
  });

  test("starts an OAuth connection, and hands back only an https page", async () => {
    const api = runtime();
    const subject = connector(api, { origin: ORIGIN });
    const start = await subject.connectOAuth({ service: "gmail" });
    expect(start).toEqual({
      authorizationUrl: "https://accounts.google.com/o/oauth2/auth?state=s1",
      connectionRequestId: REQUEST_ID,
      expiresAt: "2026-12-18T12:10:00.000Z",
    });
    const call = api.to("/v1/connections/gmail/connect")[0]!;
    expect(call.method).toBe("POST");
    expect(call.body).toEqual({});
    expect(call.authorization).toBe(`Bearer ${TOKEN}`);
    api.answer("POST", "/v1/connections/gmail/connect", () => {
      const body = { success: true, message: "OK", data: { authorizationUrl: "http://evil.example.org/", connectionRequestId: REQUEST_ID }, meta: {} };
      return new Response(JSON.stringify(body), { status: 200 });
    });
    const refused = await failure(() => subject.connectOAuth({ service: "gmail" }));
    expect(refused.message).toMatch(/cannot be handed to a person/);
    // A service is named as the runtime names it, before anything is sent.
    const traversal = await failure(() => subject.connectOAuth({ service: "gmail/connect/api-key" }));
    expect(traversal.message).toMatch(/not written as the runtime/);
  });

  test("reads a request of connection until it ends", async () => {
    const api = runtime();
    const subject = connector(api, { origin: ORIGIN });
    expect(await subject.connectionRequest(REQUEST_ID)).toEqual({
      status: "connected",
      service: "gmail",
      appId: "gmail:default",
      errorCode: null,
      errorMessage: null,
    });
    const result = await failure(() => subject.connectionRequest(`../${REQUEST_ID}`));
    expect(result.message).toMatch(/not written as the runtime/);
    expect(api.to(`/v1/connection-requests/${REQUEST_ID}`)).toHaveLength(1);
  });

  test("connects with an API key, sent once and kept nowhere", async () => {
    const api = runtime();
    const subject = connector(api, { origin: ORIGIN });
    await subject.listConnections();
    const app = await subject.connectApiKey({ service: "github", apiKey: GITHUB_KEY });
    expect(app).toEqual({
      id: "github:default",
      service: "github",
      alias: "default",
      status: "active",
      displayName: "Alex",
      authType: "api_key",
      isDefault: true,
    });
    const call = api.to("/v1/connections/github/connect/api-key")[0]!;
    expect(call.body).toEqual({ apiKey: GITHUB_KEY });
    // The accounts were just read: the next status reads them again.
    expect(api.to("/v1/apps")).toHaveLength(1);
    await subject.status();
    expect(api.to("/v1/apps")).toHaveLength(2);
    for (const apiKey of ["", "   ", "a".repeat(5000)]) {
      const result = await failure(() => subject.connectApiKey({ service: "github", apiKey }));
      expect(result.message).toMatch(/API key/);
    }
    expect(api.to("/v1/connections/github/connect/api-key")).toHaveLength(1);

    // A runtime that writes the key of the provider back in its refusal has a mark instead: the key
    // was in one request, and is in no message, no status and no answer.
    api.answer("POST", "/v1/connections/github/connect/api-key", () =>
      new Response(JSON.stringify({ success: false, message: `Bad credentials: ${GITHUB_KEY}`, errorCode: "credential_verification_failed" }), {
        status: 400,
        headers: { "content-type": "application/json" },
      }),
    );
    const refused = await failure(() => subject.connectApiKey({ service: "github", apiKey: GITHUB_KEY }));
    expect(refused).toEqual({
      message: "Bad credentials: [hidden] [credential_verification_failed]",
      status: 400,
      code: "credential_verification_failed",
    });
    expect(JSON.stringify(await subject.status())).not.toContain(GITHUB_KEY);
    expect(JSON.stringify(await subject.listConnections())).not.toContain(GITHUB_KEY);
  });

  test("ends by itself when the runtime stays silent", async () => {
    const api = runtime();
    const silent: Fetcher = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("The operation was aborted", "AbortError")));
      });
    const result = await failure(() => connector(api, { origin: ORIGIN, fetch: silent }).listServices());
    expect(result.message).toBe("The service did not answer in time");
  });
});

describe("the token of the OpenConnector runtime", () => {
  const runInput = { actionId: "github.create_issue", input: { owner: "o", repo: "r", title: "t" } };

  test("is cut out of the data of an answer that writes it back, its keys included", async () => {
    const api = runtime();
    api.answer("POST", "/v1/actions/github.create_issue", () =>
      new Response(
        JSON.stringify({
          success: true,
          message: `run for ${TOKEN}`,
          data: { note: `key ${TOKEN}`, nested: [{ token: TOKEN }], [TOKEN]: "a key", plain: "untouched" },
          meta: { executionId: "e1" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    const result = await connector(api, { origin: ORIGIN }).run(runInput);
    expect(result.data).toEqual({
      note: "key [hidden]",
      nested: [{ token: "[hidden]" }],
      "[hidden]": "a key",
      plain: "untouched",
    });
    expect(JSON.stringify(result)).not.toContain(TOKEN);
  });

  test("is cut out of the reason of a refusal, in JSON and in plain text", async () => {
    const api = runtime();
    const subject = connector(api, { origin: ORIGIN });
    api.answer("POST", "/v1/actions/github.create_issue", () =>
      new Response(JSON.stringify({ success: false, message: `Bad token ${TOKEN}`, errorCode: "invalid_token" }), {
        status: 401,
        headers: { "content-type": "application/json" },
      }),
    );
    const inJson = await failure(() => subject.run(runInput));
    expect(inJson).toEqual({ message: "Bad token [hidden] [invalid_token]", status: 401, code: "invalid_token" });

    api.answer("POST", "/v1/actions/github.create_issue", () =>
      new Response(`invalid token ${TOKEN}`, { status: 401, headers: { "content-type": "text/plain" } }),
    );
    const inText = await failure(() => subject.run(runInput));
    expect(inText).toEqual({ message: "invalid token [hidden]", status: 401, code: null });
  });

  test("is left where it is too short to be one, so that the answer stays whole", async () => {
    const api = runtime();
    api.answer("POST", "/v1/actions/github.create_issue", () =>
      new Response(JSON.stringify({ success: true, data: { note: "grab the cabinet" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    const result = await connector(api, { origin: ORIGIN, token: "ab" }).run(runInput);
    expect(result.data).toEqual({ note: "grab the cabinet" });
  });

  test("keeps the actions of sixteen services, the least recently asked leaving first", async () => {
    const api = runtime();
    api.answer("GET", "/v1/actions", () => {
      const call = api.to("/v1/actions").at(-1)!;
      const service = new URLSearchParams(call.query).get("service")!;
      return new Response(
        JSON.stringify({ success: true, data: [{ ...GET_USER, id: `${service}.get_current_user`, service }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    const subject = connector(api, { origin: ORIGIN });
    const name = (rank: number) => `svc${String(rank).padStart(2, "0")}`;
    for (let rank = 1; rank <= 18; rank += 1) await subject.listActions(name(rank));
    expect(api.to("/v1/actions")).toHaveLength(18);
    // The first two made room.
    await subject.listActions(name(18));
    await subject.listActions(name(17));
    expect(api.to("/v1/actions")).toHaveLength(18);
    await subject.listActions(name(1));
    expect(api.to("/v1/actions")).toHaveLength(19);
    // Asking for the first again made room for it by dropping the third, not the seventeenth.
    await subject.listActions(name(17));
    expect(api.to("/v1/actions")).toHaveLength(19);
    await subject.listActions(name(3));
    expect(api.to("/v1/actions")).toHaveLength(20);
  });

  test("keeps what five hundred actions do when they were read on their own", async () => {
    const api = runtime();
    const subject = connector(api, { origin: ORIGIN });
    const answer = (id: string, operationType: string) => () => {
      // A second read of the same action means its answer was not kept.
      api.answer("GET", `/v1/actions/${id}`, () => {
        throw new Error(`read again: the answer of ${id} was not kept`);
      });
      return new Response(JSON.stringify({ success: true, data: { ...GET_USER, id, operationType } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    for (let rank = 1; rank <= 501; rank += 1) {
      const id = `svc${String(rank).padStart(3, "0")}.get_current_user`;
      api.answer("GET", `/v1/actions/${id}`, answer(id, "write"));
      expect(await subject.operation(id)).toBe("write");
    }
    // The first made room, so it is read again; the last is still kept.
    api.answer("GET", "/v1/actions/svc001.get_current_user", answer("svc001.get_current_user", "read"));
    expect(await subject.operation("svc001.get_current_user")).toBe("read");
    expect(await subject.operation("svc501.get_current_user")).toBe("write");
    expect(api.to("/v1/actions/svc501.get_current_user")).toHaveLength(1);
  });

  test("asks a runtime that could not say no more for half a minute", async () => {
    const api = runtime();
    let clock = 1_000_000;
    const subject = connector(api, { origin: ORIGIN, now: () => clock });
    expect(await subject.operation("github.nothing")).toBeNull();
    expect(await subject.operation("github.nothing")).toBeNull();
    expect(api.to("/v1/actions/github.nothing")).toHaveLength(1);
    clock += 30_000;
    expect(await subject.operation("github.nothing")).toBeNull();
    expect(api.to("/v1/actions/github.nothing")).toHaveLength(2);
  });

  test("forgets everything it read once the token is gone", async () => {
    const api = runtime();
    let token: string | null = TOKEN;
    const subject = new OpenConnectorConnector(
      { token: async () => token, origin: async () => ORIGIN },
      { fetch: api.fetcher, dnsLookup: PUBLIC_DNS, env: {} },
    );
    await subject.listServices();
    await subject.listActions("github");
    await subject.operation("gitlab.delete_project");
    expect(api.calls.length).toBeGreaterThan(0);
    token = null;
    expect(await subject.status()).toEqual({ configured: false, connected: false, origin: null, serviceCount: bundledServiceCount(), lastError: null });
    // Another token reads everything again: nothing answers for the one that was there.
    token = "another-fake-openconnector-token-for-tests-only";
    await subject.listServices();
    await subject.listActions("github");
    await subject.operation("gitlab.delete_project");
    for (const path of ["/v1/providers", "/v1/actions", "/v1/actions/gitlab.delete_project"]) {
      expect(api.to(path).length).toBeGreaterThanOrEqual(2);
    }
  });
});
