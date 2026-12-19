import { describe, expect, test } from "bun:test";
import { DaemonIntegrationTools, type IntegrationServices } from "../src/integrations";
import type { OpenConnectorAction, OpenConnectorConnection, OpenConnectorService } from "../src/openconnector-connector";

// The runtime of OpenConnector is a fake held in memory: nothing leaves this file.

const REPOSITORIES: OpenConnectorAction = {
  id: "github.list_repositories",
  service: "github",
  name: "List repositories",
  description: "Lists the repositories of the owner.",
  requiredScopes: ["repo"],
  inputSchema: {
    type: "object",
    properties: {
      owner: { type: "string", description: "The owner of the repositories." },
      limit: { type: "integer", description: "How many at most." },
    },
    required: [],
  },
  executable: true,
  needsCredential: true,
  operationType: "read",
};

const CREATE_ISSUE: OpenConnectorAction = {
  id: "github.create_issue",
  service: "github",
  name: "Create an issue",
  description: "Opens an issue in a repository.",
  requiredScopes: ["repo"],
  inputSchema: {
    type: "object",
    properties: {
      owner: { type: "string" },
      repo: { type: "string" },
      title: { type: "string", description: "The title." },
      labels: { type: "array", items: { type: "string" } },
      kind: { anyOf: [{ type: "string" }, { type: "null" }] },
      state: { type: "string", enum: ["open", "closed"] },
    },
    required: ["owner", "repo", "title"],
  },
  executable: true,
  needsCredential: true,
  operationType: "write",
};

/** The catalog calls it a read where the words of its id would ask. */
const AI_ONE: OpenConnectorAction = {
  ...REPOSITORIES,
  id: "dokploy.ai-one",
  service: "dokploy",
  name: "ai-one",
  description: "Reads one application.",
  operationType: "read",
};

const SERVICES: OpenConnectorService[] = [
  { service: "github", displayName: "GitHub", categories: ["development"], authTypes: ["oauth2", "api_key"], scenario: "developer", homepageUrl: "https://github.com" },
  { service: "gmail", displayName: "Gmail", categories: ["mail"], authTypes: ["oauth2"], scenario: "communication", homepageUrl: null },
  { service: "hackernews", displayName: "Hacker News", categories: ["news"], authTypes: [], scenario: "", homepageUrl: null },
];

const ACCOUNTS: OpenConnectorConnection[] = [
  {
    id: "c1",
    service: "github",
    alias: "work",
    status: "active",
    displayName: "GitHub",
    authType: "oauth2",
    isDefault: true,
  },
  { id: "c2", service: "github", alias: "personal", status: "active", displayName: "GitHub", authType: "oauth2", isDefault: false },
];

function openconnector(options: { configured?: boolean; accountsFail?: boolean } = {}) {
  const configured = options.configured ?? true;
  const calls: Array<{ call: string; args: unknown }> = [];
  const service = {
    status: async () => ({ configured, connected: configured, origin: "https://connector.oomol.com", serviceCount: 3, lastError: null }),
    listConnections: async () => {
      calls.push({ call: "listConnections", args: {} });
      if (options.accountsFail) throw new Error("The accounts could not be read");
      return ACCOUNTS;
    },
    listServices: async (query: string) => {
      calls.push({ call: "listServices", args: { query } });
      return SERVICES.filter((item) => item.service.includes(query) || item.displayName.toLowerCase().includes(query.toLowerCase()));
    },
    searchActions: async (name: string, query = "") => {
      calls.push({ call: "searchActions", args: { service: name, query } });
      if (name === "dokploy") return query ? [] : [AI_ONE];
      return [REPOSITORIES, CREATE_ISSUE].filter((item) => item.id.includes(query));
    },
    action: async (id: string) => {
      calls.push({ call: "action", args: { id } });
      const found = [REPOSITORIES, CREATE_ISSUE, AI_ONE].find((item) => item.id === id);
      if (!found) throw new Error("OpenConnector does not know this action");
      return found;
    },
    operation: async (id: string) => [REPOSITORIES, CREATE_ISSUE, AI_ONE].find((item) => item.id === id)?.operationType ?? null,
    run: async (input: { actionId: string; input: Record<string, unknown>; connectionName?: string }) => {
      calls.push({ call: "run", args: input });
      return { data: { id: 1, number: 7, text: "x".repeat(9000) }, executionId: "exec-1" };
    },
  };
  return { calls, service: service as unknown as NonNullable<IntegrationServices["openconnector"]> };
}

/**
 * The tools with OpenConnector alone: no other service, no browser. The services the owner added
 * are those of the settings.
 */
function tools(services: Partial<IntegrationServices>, added: readonly string[] = []) {
  const all: IntegrationServices = {
    linear: null,
    notion: null,
    n8n: null,
    composio: null,
    openconnector: null,
    vault: null,
    browser: () => null,
    settings: () => ({ isolatedBrowserEnabled: false, isolatedBrowserRunner: "chrome", openConnectorAdded: [...added] }),
    ...services,
  };
  return new DaemonIntegrationTools(all);
}

const OPEN_CONNECTOR_TOOLS = [
  "openconnector_list_connections",
  "openconnector_find_services",
  "openconnector_search_actions",
  "openconnector_action_guide",
  "openconnector_run_action",
];

describe("the tools OpenConnector lends the assistant", () => {
  test("lend nothing while no token is in place, and refuse to run one", async () => {
    const { calls, service } = openconnector({ configured: false });
    const subject = tools({ openconnector: service });
    await subject.refresh();
    expect(subject.schemas()).toEqual([]);
    expect(await subject.perform("openconnector_run_action", { actionId: "github.create_issue", input: {} })).toMatchObject({
      ok: false,
      result: { error: "OpenConnector is not connected. The owner connects it in Settings, Connectors." },
    });
    expect(calls).toEqual([]);
  });

  test("lend five tools while a token is in place, and nothing else", async () => {
    const { service } = openconnector();
    const subject = tools({ openconnector: service });
    await subject.refresh();
    expect(subject.schemas().map((tool) => tool.name)).toEqual(OPEN_CONNECTOR_TOOLS);
    const guide = subject.schemas().find((tool) => tool.name === "openconnector_action_guide");
    expect(guide!.input_schema).toEqual({ type: "object", properties: { actionId: { type: "string" } }, required: ["actionId"] });
    const run = subject.schemas().find((tool) => tool.name === "openconnector_run_action");
    expect(run!.input_schema.required).toEqual(["actionId", "input"]);
    expect(run!.description).toContain("waits for the owner to confirm");
    // Without the service at all, a tool is known and refused, never ignored.
    const bare = tools({});
    await bare.refresh();
    const refused = await bare.perform("openconnector_find_services", { query: "github" });
    expect(refused).toMatchObject({ ok: false, action: { ok: false } });
  });

  test("list the accounts, without their id", async () => {
    const { calls, service } = openconnector();
    const subject = tools({ openconnector: service });
    await subject.refresh();
    const outcome = await subject.perform("openconnector_list_connections", {});
    expect(outcome).toMatchObject({
      ok: true,
      result: {
        count: 2,
        accounts: [
          { service: "github", alias: "work", displayName: "GitHub", authType: "oauth2", status: "active", isDefault: true },
          { service: "github", alias: "personal", displayName: "GitHub", authType: "oauth2", status: "active", isDefault: false },
        ],
      },
    });
    expect(JSON.stringify(outcome)).not.toContain('"c1"');
    expect(calls.map((made) => made.call)).toEqual(["listConnections"]);
  });

  test("find services by a word, at most 25, and say which have an account", async () => {
    const { calls, service } = openconnector();
    const subject = tools({ openconnector: service });
    await subject.refresh();
    const found = await subject.perform("openconnector_find_services", { query: "git" });
    expect(found).toMatchObject({
      ok: true,
      result: {
        count: 1,
        services: [{ service: "github", displayName: "GitHub", categories: ["development"], authTypes: ["oauth2", "api_key"], connected: true }],
      },
    });
    expect(calls[0]).toEqual({ call: "listServices", args: { query: "git" } });

    // A word is required, and a limit above the ceiling comes down to it.
    expect(await subject.perform("openconnector_find_services", {})).toMatchObject({ ok: false, result: { error: '"query" is required' } });
    expect(await subject.perform("openconnector_find_services", { query: "", limit: 900 })).toMatchObject({
      ok: false,
      result: { error: '"query" is required' },
    });
    // "github" and "GitHub" hold no "a": gmail and Hacker News do.
    expect(await subject.perform("openconnector_find_services", { query: "a", limit: 900 })).toMatchObject({ ok: true, result: { count: 2 } });
    expect(calls.filter((made) => made.call === "listServices")).toHaveLength(2);

    // When the accounts cannot be read, the answer says so instead of inventing.
    const blind = openconnector({ accountsFail: true });
    const other = tools({ openconnector: blind.service });
    await other.refresh();
    expect(await other.perform("openconnector_find_services", { query: "hacker" })).toMatchObject({
      ok: true,
      result: { services: [{ service: "hackernews", connected: null }] },
    });

    // The ceiling of 25 holds on a runtime that answers more; twelve when no limit is asked.
    const wide = openconnector();
    const listed = wide.service.listServices.bind(wide.service);
    wide.service.listServices = (async (query: string) => {
      await listed(query);
      return Array.from({ length: 40 }, (_, index) => ({ ...SERVICES[0]!, service: `git${index}`, displayName: `Git ${index}` }));
    }) as typeof wide.service.listServices;
    const many = tools({ openconnector: wide.service });
    await many.refresh();
    for (const [asked, count] of [
      [900, 25],
      [30, 25],
      [7, 7],
      [undefined, 12],
    ] as const) {
      const found = await many.perform("openconnector_find_services", { query: "git", limit: asked });
      expect(found).toMatchObject({ ok: true, result: { count } });
      expect((found!.result as { services: unknown[] }).services).toHaveLength(count);
    }
  });

  test("tell the assistant which services the owner added, and find those first", async () => {
    const { service } = openconnector();
    const subject = tools({ openconnector: service }, ["gmail"]);
    await subject.refresh();
    const described = subject.schemas().find((tool) => tool.name === "openconnector_find_services")!.description;
    // The sentence names the added services and nothing else: GitHub has an account, but was not added.
    expect(described.split("look there first:")[1]).toBe(" gmail.");

    // Without an added service, the description says nothing about them.
    const none = tools({ openconnector: service });
    await none.refresh();
    expect(none.schemas().find((tool) => tool.name === "openconnector_find_services")!.description).not.toContain("look there first");

    // A long list is cut: thirty names, then how many others.
    const many = tools({ openconnector: service }, Array.from({ length: 32 }, (_, index) => `service_${index}`));
    await many.refresh();
    const cut = many.schemas().find((tool) => tool.name === "openconnector_find_services")!.description;
    expect(cut).toContain("service_29");
    expect(cut).not.toContain("service_30");
    expect(cut).toContain("2 others");

    // A word that is not the name of a service never reaches the assistant, wherever it came from.
    const dirty = tools({ openconnector: service }, ["ok_id", "Not An Id", "with space", "x".repeat(101)]);
    await dirty.refresh();
    const cleaned = dirty.schemas().find((tool) => tool.name === "openconnector_find_services")!.description;
    expect(cleaned.split("look there first:")[1]).toBe(" ok_id.");

    // The accounts come with the added services, and a search puts an added service first.
    expect(await subject.perform("openconnector_list_connections", {})).toMatchObject({ ok: true, result: { count: 2, added: ["gmail"] } });
    expect(await subject.perform("openconnector_find_services", { query: "a", limit: 1 })).toMatchObject({
      ok: true,
      result: { count: 1, services: [{ service: "gmail", added: true, connected: false }] },
    });
    expect(await subject.perform("openconnector_find_services", { query: "git" })).toMatchObject({
      ok: true,
      result: { services: [{ service: "github", added: false, connected: true }] },
    });
  });

  test("search the actions of one service, at most 20, saying which modify", async () => {
    const { calls, service } = openconnector();
    const subject = tools({ openconnector: service });
    await subject.refresh();
    const found = await subject.perform("openconnector_search_actions", { service: "github" });
    expect(found).toMatchObject({
      ok: true,
      result: {
        count: 2,
        more: false,
        actions: [
          { id: "github.list_repositories", description: "Lists the repositories of the owner.", mutating: false, executable: true, needsCredential: true },
          { id: "github.create_issue", description: "Opens an issue in a repository.", mutating: true, executable: true, needsCredential: true },
        ],
      },
    });
    expect(calls[0]).toEqual({ call: "searchActions", args: { service: "github", query: "" } });
    await subject.perform("openconnector_search_actions", { service: "github", query: "create" });
    expect(calls[1]).toEqual({ call: "searchActions", args: { service: "github", query: "create" } });
    expect(await subject.perform("openconnector_search_actions", {})).toMatchObject({ ok: false, result: { error: '"service" is required' } });

    // Above twenty, the answer keeps twenty and says there is more; ten when no limit is asked.
    const many = openconnector();
    const original = many.service.searchActions.bind(many.service);
    many.service.searchActions = (async (name: string, query = "") => {
      await original(name, query);
      return Array.from({ length: 25 }, (_, index) => ({ ...CREATE_ISSUE, id: `github.create_issue_${index}` }));
    }) as typeof many.service.searchActions;
    const other = tools({ openconnector: many.service });
    await other.refresh();
    expect(await other.perform("openconnector_search_actions", { service: "github" })).toMatchObject({ ok: true, result: { count: 10, more: true } });
    expect(await other.perform("openconnector_search_actions", { service: "github", limit: 50 })).toMatchObject({ ok: true, result: { count: 20, more: true } });

    // What the catalog says stands over the words of the id: this one is a read.
    expect(await subject.perform("openconnector_search_actions", { service: "dokploy" })).toMatchObject({
      ok: true,
      result: { actions: [{ id: "dokploy.ai-one", mutating: false }] },
    });
  });

  test("say what the catalog says an action does, and nothing when nothing does", async () => {
    const { service } = openconnector();
    const subject = tools({ openconnector: service });
    await subject.refresh();
    expect(await subject.openConnectorOperation("github.create_issue")).toBe("write");
    expect(await subject.openConnectorOperation("github.list_repositories")).toBe("read");
    expect(await subject.openConnectorOperation("github.no_such_action")).toBeNull();
    // Without the service, or when it cannot answer, the words of the id decide upstream.
    const bare = tools({});
    await bare.refresh();
    expect(await bare.openConnectorOperation("github.create_issue")).toBeNull();
    const broken = openconnector();
    broken.service.operation = (async () => {
      throw new Error("down");
    }) as typeof broken.service.operation;
    const other = tools({ openconnector: broken.service });
    await other.refresh();
    expect(await other.openConnectorOperation("github.create_issue")).toBeNull();
  });

  test("read the guide of an action: what it does, its parameters, the accounts it could run as", async () => {
    const { service } = openconnector();
    const subject = tools({ openconnector: service });
    await subject.refresh();
    const guide = await subject.perform("openconnector_action_guide", { actionId: "github.create_issue" });
    expect(guide).toMatchObject({
      ok: true,
      result: {
        action: { id: "github.create_issue", description: "Opens an issue in a repository.", mutating: true, requiredScopes: ["repo"] },
        parameters: [
          { name: "owner", required: true, type: "string", description: "" },
          { name: "repo", required: true, type: "string", description: "" },
          { name: "title", required: true, type: "string", description: "The title." },
          { name: "labels", required: false, type: "array", description: "" },
          { name: "kind", required: false, type: "one of", description: "" },
          { name: "state", required: false, type: "string", description: "", enum: ["open", "closed"] },
        ],
        inputSchema: CREATE_ISSUE.inputSchema,
        accounts: [
          { service: "github", alias: "work", displayName: "GitHub", authType: "oauth2", status: "active", isDefault: true },
          { service: "github", alias: "personal", displayName: "GitHub", authType: "oauth2", status: "active", isDefault: false },
        ],
      },
    });
    // An unknown action is a refusal in one line, not a silence.
    expect(await subject.perform("openconnector_action_guide", { actionId: "github.remove_repository" })).toMatchObject({
      ok: false,
      action: { ok: false, summary: "OpenConnector does not know this action" },
    });
    expect(await subject.perform("openconnector_action_guide", {})).toMatchObject({ ok: false, result: { error: '"actionId" is required' } });

    // A schema too long to travel whole is left out and said so; the list of its parameters stands.
    const wide = openconnector();
    wide.service.action = (async () => ({
      ...CREATE_ISSUE,
      inputSchema: {
        type: "object",
        properties: {
          owner: { type: "string", description: "o".repeat(9000) },
          repo: { type: "string", description: "r".repeat(9000) },
          title: { type: "string" },
        },
        required: ["owner", "repo", "title"],
      },
    })) as typeof wide.service.action;
    const other = tools({ openconnector: wide.service });
    await other.refresh();
    expect(await other.perform("openconnector_action_guide", { actionId: "github.create_issue" })).toMatchObject({
      ok: true,
      result: {
        inputSchema: null,
        schemaTooLong: true,
        parameters: [
          { name: "owner", required: true },
          { name: "repo", required: true },
          { name: "title", required: true },
        ],
      },
    });
    // And the guide says that it carries its schema whole when it is short enough.
    expect((guide!.result as { schemaTooLong?: boolean }).schemaTooLong).toBe(false);
  });

  test("run an action with its input and, when named, its account; the answer is cut", async () => {
    const { calls, service } = openconnector();
    const subject = tools({ openconnector: service });
    await subject.refresh();
    const outcome = await subject.perform("openconnector_run_action", {
      actionId: "github.create_issue",
      input: { owner: "a", repo: "b", title: "Ship" },
      connectionName: "work",
    });
    expect(calls).toEqual([{ call: "run", args: { actionId: "github.create_issue", input: { owner: "a", repo: "b", title: "Ship" }, connectionName: "work" } }]);
    expect(outcome).toMatchObject({
      ok: true,
      result: { actionId: "github.create_issue", executionId: "exec-1", data: { id: 1, number: 7 } },
      action: { summary: 'Ran "github.create_issue"' },
    });
    expect((outcome!.result as { data: { text: string } }).data.text).toHaveLength(8000);

    // An input that is not an object never leaves.
    expect(await subject.perform("openconnector_run_action", { actionId: "github.create_issue", input: "x" })).toMatchObject({
      ok: false,
      result: { error: '"input" must be an object, as the guide of the action describes' },
    });
    expect(calls).toHaveLength(1);
  });
});
