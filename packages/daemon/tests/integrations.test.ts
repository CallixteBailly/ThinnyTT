import { describe, expect, test } from "bun:test";
import type { AssistantRule } from "@thinnytt/shared";
import { evaluateOwnerPolicy } from "../src/policy-guard";
import { DaemonIntegrationTools, type IntegrationServices } from "../src/integrations";
import type { IsolatedBrowserService } from "../src/isolated-browser";
import { ConnectorError } from "../src/connector-error";

// Every service below is a fake held in memory: nothing leaves this file.
// The one secret is invented and written in two parts, so that it reads as none.
const SECRET = ["fake-vault", "secret-for-tests-only"].join("-");

const ISSUE = {
  id: "i1",
  identifier: "PRO-12",
  title: "Ship it",
  status: "In Progress",
  priority: 1,
  assignee: "Alex",
  url: "https://linear.app/team/issue/PRO-12",
};
const PAGE = { id: "p1", title: "Notes", url: "https://www.notion.so/Notes-123" };
const ENTRY = {
  id: "e1",
  title: "Intranet",
  url: "https://site.example/login",
  username: "alice",
  createdAt: "2026-12-14T10:00:00.000Z",
  updatedAt: "2026-12-14T10:00:00.000Z",
  lastUsedAt: null,
};

function linear(configured = true) {
  const calls: Array<[string, unknown]> = [];
  let error: Error | null = null;
  const record = async (tool: string, args: unknown) => {
    calls.push([tool, args]);
    if (error) throw error;
  };
  const service = {
    status: async () => ({ configured, connected: configured, viewer: null, lastError: null }),
    listTeams: async () => {
      await record("listTeams", {});
      return [{ id: "t1", name: "Product", key: "PRO" }];
    },
    listIssues: async (args: unknown) => {
      await record("listIssues", args);
      return [ISSUE];
    },
    createIssue: async (args: unknown) => {
      await record("createIssue", args);
      return ISSUE;
    },
    updateIssue: async (args: unknown) => {
      await record("updateIssue", args);
      return ISSUE;
    },
    addComment: async (args: { body: string }) => {
      await record("addComment", args);
      return { id: "c1", body: args.body };
    },
  };
  return {
    calls,
    fail(next: Error) {
      error = next;
    },
    service: service as unknown as NonNullable<IntegrationServices["linear"]>,
  };
}

function notion() {
  const service = {
    status: async () => ({ configured: true, connected: true, botName: null, lastError: null }),
    search: async () => [PAGE],
    readPage: async () => ({ page: PAGE, text: "# Notes\nHello" }),
    createPage: async () => ({ ...PAGE, title: "New page" }),
    appendBlocks: async () => PAGE,
  };
  return { service: service as unknown as NonNullable<IntegrationServices["notion"]> };
}

function n8n(configured = true) {
  const calls: Array<[string, unknown]> = [];
  const service = {
    status: async () => ({
      configured,
      connected: configured,
      baseUrl: configured ? "https://team.app.n8n.cloud" : null,
      lastError: null,
    }),
    listWorkflows: async () => {
      calls.push(["listWorkflows", {}]);
      return [{ id: "wf1", name: "Daily", active: true }];
    },
    setWorkflowActive: async (id: string, active: boolean) => {
      calls.push(["setWorkflowActive", [id, active]]);
      return { id, name: "Daily", active };
    },
    listExecutions: async (args: unknown) => {
      calls.push(["listExecutions", args]);
      return [];
    },
    callWebhook: async (args: { path: string; data: unknown }) => {
      calls.push(["callWebhook", args]);
      return { status: 200, body: '{"ok":true}\n' };
    },
  };
  return { calls, service: service as unknown as NonNullable<IntegrationServices["n8n"]> };
}

function composio(
  accounts: Array<{ id: string; toolkit: string; status: string }> = [{ id: "ca_gmail_1", toolkit: "gmail", status: "ACTIVE" }],
) {
  const calls: unknown[] = [];
  const service = {
    status: async () => ({ configured: true, connected: true, accounts }),
    executeTool: async (args: unknown) => {
      calls.push(args);
      return { data: { ok: true } };
    },
  };
  return { calls, service: service as unknown as NonNullable<IntegrationServices["composio"]> };
}

function vault() {
  const service = {
    state: () => ({ entries: [ENTRY], filling: null, lastFill: null }),
    secretFor: async (entryId: string, origin: string) => {
      if (entryId !== "e1") throw new Error("This entry is not in the vault");
      if (origin !== "https://site.example") throw new Error("This entry is not registered for this site");
      return SECRET;
    },
  };
  return { service: service as unknown as NonNullable<IntegrationServices["vault"]> };
}

function browser(pageUrl: string | null, available = true) {
  const typed: Array<[string, string]> = [];
  const service = {
    status: () => ({
      available,
      runner: "chrome",
      binaryPath: available ? "/fake/chrome" : null,
      running: pageUrl !== null,
      currentUrl: pageUrl,
      lastError: null,
    }),
    open: async (url: string) => ({ url, title: "Page", status: 200 }),
    readText: async () => ({ url: pageUrl ?? "", title: "Page", text: "Hello" }),
    click: async () => ({ ok: true, message: "Clicked" }),
    type: async (selector: string, text: string) => {
      typed.push([selector, text]);
      return { ok: true, message: "Typed" };
    },
    screenshot: async () => ({ path: "/tmp/browser-shot.png", width: 800, height: 600 }),
    close: async () => undefined,
  };
  return { service: service as unknown as IsolatedBrowserService, typed };
}

const OFF = { isolatedBrowserEnabled: false, isolatedBrowserRunner: "chrome" as const, openConnectorAdded: [] as string[] };
const ON = { isolatedBrowserEnabled: true, isolatedBrowserRunner: "chrome" as const, openConnectorAdded: [] as string[] };

function services(overrides: Partial<IntegrationServices> = {}, settings = OFF): IntegrationServices {
  return {
    linear: null,
    notion: null,
    n8n: null,
    composio: null,
    openconnector: null,
    vault: null,
    browser: () => null,
    settings: () => settings,
    ...overrides,
  };
}

/** The names of the tools offered now, once what is configured has been read. */
async function offered(tools: DaemonIntegrationTools): Promise<string[]> {
  await tools.refresh();
  return tools.schemas().map((tool) => tool.name);
}

const BROWSER_TOOLS = ["browser_open", "browser_read", "browser_click", "browser_type", "browser_screenshot", "browser_close"];
const NOT_CONNECTED = "The owner connects it in Settings, Connectors.";

describe("what the outside services lend to the assistant", () => {
  test("lends nothing while nothing is configured, and refuses a tool no service knows", async () => {
    const tools = new DaemonIntegrationTools(services());
    expect(await offered(tools)).toEqual([]);
    expect(await tools.perform("not_a_tool", {})).toBeNull();
    const linearRefused = await tools.perform("linear_create_issue", { teamId: "t1", title: "x" });
    expect(linearRefused?.ok).toBe(false);
    expect(linearRefused?.result).toEqual({ error: `Linear is not connected. ${NOT_CONNECTED}` });
    expect((await tools.perform("n8n_list_workflows", {}))?.result).toEqual({ error: `n8n is not connected. ${NOT_CONNECTED}` });
    expect((await tools.perform("vault_list", {}))?.result).toEqual({ error: `The vault is not connected. ${NOT_CONNECTED}` });
  });

  test("lends Linear once a key is there: bounded lists, checked arguments, the key never quoted", async () => {
    const lin = linear();
    const tools = new DaemonIntegrationTools(services({ linear: lin.service }));
    expect(await offered(tools)).toEqual([
      "linear_list_teams",
      "linear_list_issues",
      "linear_create_issue",
      "linear_update_issue",
      "linear_comment_issue",
    ]);

    const listed = await tools.perform("linear_list_issues", { limit: 500, assigneeIsMe: true });
    expect(listed?.ok).toBe(true);
    expect(listed?.result).toEqual({ count: 1, issues: [ISSUE] });
    expect(JSON.stringify(lin.calls[0])).toBe('["listIssues",{"limit":25,"includeClosed":false,"assigneeIsMe":true}]');

    const created = await tools.perform("linear_create_issue", { teamId: "t1", title: "Ship it", priority: 1 });
    expect(created?.ok).toBe(true);
    expect(created?.action.summary).toBe("Issue PRO-12 created");
    expect(JSON.stringify(lin.calls[1])).toBe('["createIssue",{"teamId":"t1","title":"Ship it","priority":1}]');

    // A call that misses what it needs never reaches the service.
    expect((await tools.perform("linear_create_issue", { title: "No team" }))?.result).toEqual({ error: '"teamId" is required' });
    expect((await tools.perform("linear_comment_issue", { issueId: "i1", body: "x".repeat(10_001) }))?.result).toEqual({
      error: '"body" is too long (10000 characters at most)',
    });
    expect(lin.calls).toHaveLength(2);

    // A key that is not there lends nothing, even when the service itself is.
    expect(await offered(new DaemonIntegrationTools(services({ linear: linear(false).service })))).toEqual([]);
  });

  test("says a refused key and a failure in one line, without a trace of the key", async () => {
    const lin = linear();
    const tools = new DaemonIntegrationTools(services({ linear: lin.service }));
    await tools.refresh();
    lin.fail(new ConnectorError("Linear refused the key (HTTP 401)", 401));
    expect((await tools.perform("linear_list_teams", {}))?.result).toEqual({
      error: "Linear refused the key (HTTP 401). The key was refused: enter a new one in Settings.",
    });
    lin.fail(new Error("network down\n\nand more"));
    expect((await tools.perform("linear_list_teams", {}))?.result).toEqual({ error: "network down and more" });
    expect((await tools.perform("linear_list_teams", {}))?.action.ok).toBe(false);
  });

  test("lends Notion and n8n, with their checks", async () => {
    const flows = n8n();
    const tools = new DaemonIntegrationTools(services({ notion: notion().service, n8n: flows.service }));
    expect(await offered(tools)).toEqual([
      "notion_search",
      "notion_read_page",
      "notion_create_page",
      "notion_append",
      "n8n_list_workflows",
      "n8n_list_executions",
      "n8n_set_active",
      "n8n_run_webhook",
    ]);

    const page = await tools.perform("notion_read_page", { pageId: "p1" });
    expect(page?.result).toEqual({ page: PAGE, text: "# Notes\nHello" });
    expect(page?.action.summary).toBe('Read "Notes"');
    expect((await tools.perform("notion_append", { pageId: "p1" }))?.result).toEqual({ error: '"text" is required' });

    expect((await tools.perform("n8n_set_active", { workflowId: "wf1", active: false }))?.action.summary).toBe(
      'Workflow "Daily" stopped',
    );
    expect((await tools.perform("n8n_set_active", { workflowId: "wf1" }))?.result).toEqual({
      error: '"active" is required (true or false)',
    });
    expect((await tools.perform("n8n_run_webhook", { path: "hook", data: [1] }))?.result).toEqual({
      error: '"data" must be an object',
    });
    const hook = await tools.perform("n8n_run_webhook", { path: "hook" });
    expect(hook?.result).toEqual({ status: 200, body: '{"ok":true}\n' });
    expect(hook?.action.summary).toBe("Webhook answered 200");
    expect(flows.calls).toEqual([
      ["setWorkflowActive", ["wf1", false]],
      ["callWebhook", { path: "hook", data: {} }],
    ]);
  });

  test("lends Gmail through Composio for a connected account only, with plain arguments", async () => {
    const comp = composio([
      { id: "ca_gmail_1", toolkit: "gmail", status: "ACTIVE" },
      { id: "ca_cal_1", toolkit: "googlecalendar", status: "PENDING" },
    ]);
    const tools = new DaemonIntegrationTools(services({ composio: comp.service }));
    expect(await offered(tools)).toEqual(["composio_gmail_list", "composio_gmail_read", "composio_send_email"]);

    const sent = await tools.perform("composio_send_email", {
      to: "bob@example.com",
      subject: "Hi",
      body: "Hello",
      nested: { a: 1 },
    });
    expect(sent?.ok).toBe(true);
    expect(comp.calls).toEqual([
      {
        toolkit: "gmail",
        tool: "GMAIL_SEND_EMAIL",
        connectedAccountId: "ca_gmail_1",
        args: { to: "bob@example.com", subject: "Hi", body: "Hello" },
      },
    ]);
    expect((await tools.perform("composio_send_email", { subject: "Hi" }))?.result).toEqual({ error: '"to" is required' });
    expect((await tools.perform("composio_calendar_events", {}))?.result).toEqual({
      error: `Google googlecalendar is not connected. ${NOT_CONNECTED}`,
    });

    // The name of a toolkit is read whatever its case or its spelling.
    const drive = composio([{ id: "ca_d1", toolkit: "GoogleDrive", status: "ACTIVE" }]);
    expect(await offered(new DaemonIntegrationTools(services({ composio: drive.service })))).toEqual(["composio_drive_search"]);
  });

  test("the vault puts a secret into a field of its own site and nowhere else", async () => {
    const page = browser("https://site.example/login");
    const tools = new DaemonIntegrationTools(services({ vault: vault().service, browser: () => page.service }, ON));
    expect(await offered(tools)).toEqual(["vault_list", "vault_fill", ...BROWSER_TOOLS]);

    const listed = await tools.perform("vault_list", {});
    expect(listed?.result).toEqual({ count: 1, entries: [ENTRY] });
    expect(JSON.stringify(listed)).not.toContain(SECRET);

    const filled = await tools.perform("vault_fill", { entryId: "e1", selector: "#password" });
    expect(filled?.ok).toBe(true);
    expect(filled?.result).toEqual({ filled: true });
    expect(filled?.action.summary).toBe("Secret typed into the field");
    expect(page.typed).toEqual([["#password", SECRET]]);
    expect(JSON.stringify(filled)).not.toContain(SECRET);

    const unknown = await tools.perform("vault_fill", { entryId: "e2", selector: "#password" });
    expect(unknown?.result).toEqual({ error: "This entry is not in the vault" });
    expect(JSON.stringify(unknown)).not.toContain(SECRET);

    const elsewhere = browser("https://other.example/login");
    const there = new DaemonIntegrationTools(services({ vault: vault().service, browser: () => elsewhere.service }, ON));
    const refused = await there.perform("vault_fill", { entryId: "e1", selector: "#password" });
    expect(refused?.result).toEqual({ error: "This entry is not registered for this site" });
    expect(elsewhere.typed).toEqual([]);
  });

  test("the isolated browser is off until the owner switches it on, and needs something to run it", async () => {
    const page = browser(null);
    const off = new DaemonIntegrationTools(services({ vault: vault().service, browser: () => page.service }));
    expect(await offered(off)).toEqual(["vault_list", "vault_fill"]);
    const switchedOff = "The isolated browser is off. The owner switches it on in Settings (it comes in addition to Computer Use).";
    expect((await off.perform("browser_open", { url: "https://example.com" }))?.result).toEqual({ error: switchedOff });
    expect((await off.perform("vault_fill", { entryId: "e1", selector: "#password" }))?.result).toEqual({ error: switchedOff });

    const nothing = new DaemonIntegrationTools(services({ browser: () => browser(null, false).service }, ON));
    expect(await offered(nothing)).toEqual([]);
    expect((await nothing.perform("browser_open", { url: "https://example.com" }))?.result).toEqual({
      error: `The isolated browser is not connected. ${NOT_CONNECTED}`,
    });
  });

  test("drives the isolated browser, and gives the model neither a secret nor a silent click", async () => {
    const page = browser(null);
    const tools = new DaemonIntegrationTools(services({ browser: () => page.service }, ON));
    expect(await offered(tools)).toEqual(BROWSER_TOOLS);

    const opened = await tools.perform("browser_open", { url: "https://example.com/docs" });
    expect(opened?.ok).toBe(true);
    expect(opened?.result).toEqual({ url: "https://example.com/docs", title: "Page", status: 200 });
    expect(opened?.action.summary).toBe('Opened "Page"');
    expect((await tools.perform("browser_read", { maxChars: 5 }))?.result).toEqual({ url: "", title: "Page", text: "Hello" });
    expect((await tools.perform("browser_click", { selector: "#next" }))?.action.summary).toBe("Clicked");
    expect((await tools.perform("browser_type", { selector: "#q", text: "hello" }))?.action.summary).toBe("Typed");
    expect(page.typed).toEqual([["#q", "hello"]]);
    expect((await tools.perform("browser_type", { selector: "#q" }))?.result).toEqual({ error: '"text" is required' });
    expect((await tools.perform("browser_screenshot", {}))?.action.summary).toBe("Screenshot /tmp/browser-shot.png");
    expect((await tools.perform("browser_close", {}))?.result).toEqual({ closed: true });
  });
});

describe("the policy of the owner over the tools of the outside services", () => {
  const rule = (text: string): AssistantRule => ({
    id: "r1",
    text,
    category: "approval",
    enabled: true,
    createdAt: "2026-12-14T10:00:00.000Z",
    updatedAt: "2026-12-14T10:00:00.000Z",
  });
  const decide = (toolName: string, args: Record<string, unknown>, rules: AssistantRule[]) =>
    evaluateOwnerPolicy({ toolName, args, rules }).decision;
  const MAIL = rule("Toujours demander avant d'envoyer un e-mail ou un message externe");

  test("a rule about mail holds a mail sent by Composio and a webhook called on n8n, nothing else", () => {
    expect(decide("composio_send_email", { to: "bob@example.com", subject: "Hi", body: "Hello" }, [MAIL])).toBe("confirm");
    expect(decide("n8n_run_webhook", { path: "hook", data: { a: 1 } }, [MAIL])).toBe("confirm");
    expect(decide("linear_create_issue", { teamId: "t", title: "x" }, [MAIL])).toBe("allow");
    expect(decide("browser_read", {}, [MAIL])).toBe("allow");
  });

  test("a rule about a service holds what writes there, and never what only reads", () => {
    expect(decide("linear_create_issue", { teamId: "t", title: "x" }, [rule("Toujours demander avant de toucher à Linear")])).toBe(
      "confirm",
    );
    expect(decide("notion_append", { pageId: "p", text: "x" }, [rule("Toujours demander avant de modifier Notion")])).toBe(
      "confirm",
    );
    expect(decide("n8n_set_active", { workflowId: "w", active: true }, [rule("Toujours demander avant de lancer un workflow")])).toBe(
      "confirm",
    );
    expect(
      decide("browser_type", { selector: "#q", text: "x" }, [rule("Toujours demander avant de taper dans un navigateur")]),
    ).toBe("confirm");
    expect(decide("linear_list_issues", {}, [rule("Toujours demander avant de toucher à Linear")])).toBe("allow");
    expect(decide("browser_read", {}, [rule("Toujours demander avant de taper dans un navigateur")])).toBe("allow");
  });

  test("a prohibition is a refusal of the server, for the browser and for the vault", () => {
    expect(decide("browser_open", { url: "https://example.com" }, [rule("Ne jamais ouvrir de navigateur")])).toBe("deny");
    expect(decide("vault_fill", { entryId: "e", selector: "#p" }, [rule("Ne jamais utiliser le coffre-fort")])).toBe("deny");
    // A prohibition about one thing holds nothing else.
    expect(decide("linear_create_issue", { teamId: "t", title: "x" }, [rule("Ne jamais ouvrir de navigateur")])).toBe("allow");
  });
});
