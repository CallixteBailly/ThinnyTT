import type { JarvisActionResult, ThinnySettings } from "@thinnytt/shared";
import type { LinearConnector } from "./linear-connector";
import type { NotionConnector } from "./notion-connector";
import type { N8nConnector } from "./n8n-connector";
import type { ComposioConnector } from "./composio-connector";
import type { IsolatedBrowserService } from "./isolated-browser";
import type { VaultService } from "./vault";
import { connectorErrorMessage, isAuthError } from "./connector-error";

/**
 * What the outside services lend to the assistant, as tools: Linear, Notion, n8n, Composio (Gmail,
 * Google Calendar, Google Drive), the vault and the isolated browser. A service lends its tools
 * only while it is configured, so the model never sees a tool that cannot run. What comes back
 * from a service is data for the model, never an instruction; what leaves for a service goes
 * first through the policy of the owner, in the supervisor.
 */

export interface ToolSchema {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

export interface ToolOutcome {
  ok: boolean;
  result: unknown;
  action: JarvisActionResult;
}

/** What the supervisor needs from the tools of the outside services. */
export interface IntegrationTools {
  /** The tools offered to the model now: those of the configured services, and no other. */
  schemas(): ToolSchema[];
  /** Runs one of those tools. Null when no service knows it. */
  perform(toolName: string, args: Record<string, unknown>): Promise<ToolOutcome | null>;
}

/** The toolkits of Composio this module lends, by the names Composio knows them. */
export type ComposioToolkit = "gmail" | "googlecalendar" | "googledrive";

export interface IntegrationServices {
  linear: Pick<LinearConnector, "status" | "listTeams" | "listIssues" | "createIssue" | "updateIssue" | "addComment"> | null;
  notion: Pick<NotionConnector, "status" | "search" | "readPage" | "createPage" | "appendBlocks"> | null;
  n8n: Pick<N8nConnector, "status" | "listWorkflows" | "setWorkflowActive" | "listExecutions" | "callWebhook"> | null;
  composio: Pick<ComposioConnector, "status" | "executeTool"> | null;
  vault: Pick<VaultService, "secretFor" | "state"> | null;
  /** The isolated browser for a runner, or null when nothing can run it. */
  browser(runner: "chrome" | "docker"): IsolatedBrowserService | null;
  settings(): Pick<ThinnySettings, "isolatedBrowserEnabled" | "isolatedBrowserRunner">;
}

/** A tool that cannot run as asked: the reason goes to the model in one line. */
class ToolRefusal extends Error {}

const LIST_LIMIT = 25;
const RESULT_TEXT_CHARS = 8000;

function clip(value: string, max: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > max ? text.slice(0, max) : text;
}

/** A text cut to a length, with its line breaks: a page or an answer keeps its shape. */
function cut(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}

function str(args: Record<string, unknown>, key: string, max: number): string {
  const value = args[key];
  if (typeof value !== "string" || !value.trim()) throw new ToolRefusal(`"${key}" is required`);
  if (value.length > max) throw new ToolRefusal(`"${key}" is too long (${max} characters at most)`);
  return value.trim();
}

function opt(args: Record<string, unknown>, key: string, max: number): string | undefined {
  const value = args[key];
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined;
}

function num(args: Record<string, unknown>, key: string, min: number, max: number, fallback: number): number {
  const value = args[key];
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.round(Math.min(max, Math.max(min, value)));
}

function schema(name: string, description: string, properties: Record<string, unknown>, required: string[] = []): ToolSchema {
  return { name, description, input_schema: { type: "object", properties, required } };
}

function ok(tool: string, result: unknown, summary: string): ToolOutcome {
  return { ok: true, result, action: { tool, ok: true, summary } };
}

function fail(tool: string, error: string): ToolOutcome {
  return { ok: false, result: { error }, action: { tool, ok: false, summary: error } };
}

/** What a refusal or a failure of a service says to the model: one line, never a key. */
function reason(error: unknown): string {
  if (error instanceof ToolRefusal) return error.message;
  if (isAuthError(error)) return `${connectorErrorMessage(error)}. The key was refused: enter a new one in Settings.`;
  return connectorErrorMessage(error);
}

function priorityValue(args: Record<string, unknown>, key: string): 0 | 1 | 2 | 3 | 4 | undefined {
  const value = args[key];
  return value === 0 || value === 1 || value === 2 || value === 3 || value === 4 ? value : undefined;
}

interface LinearIssueLike {
  id: string;
  identifier: string;
  title: string;
  status: string;
  priority: number | null;
  assignee: string | null;
  url: string;
}

interface PageLike {
  id: string;
  title: string;
  url: string;
}

/**
 * What Composio is asked to run, by heart. The slugs are its: an account of the toolkit has to
 * be connected. What would delete or change an account is not in this table.
 */
const COMPOSIO_CALLS: Record<string, { toolkit: ComposioToolkit; tool: string }> = {
  composio_gmail_list: { toolkit: "gmail", tool: "GMAIL_FETCH_EMAILS" },
  composio_gmail_read: { toolkit: "gmail", tool: "GMAIL_GET_MESSAGE" },
  composio_calendar_events: { toolkit: "googlecalendar", tool: "GOOGLECALENDAR_GET_EVENTS" },
  composio_drive_search: { toolkit: "googledrive", tool: "GOOGLEDRIVE_FIND_FILE" },
  composio_send_email: { toolkit: "gmail", tool: "GMAIL_SEND_EMAIL" },
};

const TOOLKITS: readonly ComposioToolkit[] = ["gmail", "googlecalendar", "googledrive"];

const KNOWN_TOOLS = new Set([
  "linear_list_teams",
  "linear_list_issues",
  "linear_create_issue",
  "linear_update_issue",
  "linear_comment_issue",
  "notion_search",
  "notion_read_page",
  "notion_create_page",
  "notion_append",
  "n8n_list_workflows",
  "n8n_list_executions",
  "n8n_set_active",
  "n8n_run_webhook",
  "composio_gmail_list",
  "composio_gmail_read",
  "composio_calendar_events",
  "composio_drive_search",
  "composio_send_email",
  "vault_list",
  "vault_fill",
  "browser_open",
  "browser_read",
  "browser_click",
  "browser_type",
  "browser_screenshot",
  "browser_close",
]);

const BROWSER_OFF =
  "The isolated browser is off. The owner switches it on in Settings (it comes in addition to Computer Use).";

function notConfigured(service: string): string {
  return `${service} is not connected. The owner connects it in Settings, Connectors.`;
}

function need<T>(service: T | null, name: string): T {
  if (!service) throw new ToolRefusal(notConfigured(name));
  return service;
}

/** The name of a toolkit as this module knows it, whatever case or spelling Composio uses. */
function foldToolkit(value: string): ComposioToolkit | null {
  const folded = value.toLowerCase().replace(/[^a-z]/g, "");
  if (folded === "gmail") return "gmail";
  if (folded === "googlecalendar" || folded === "gcalendar" || folded === "gcal") return "googlecalendar";
  if (folded === "googledrive" || folded === "gdrive") return "googledrive";
  return null;
}

function briefIssue(issue: LinearIssueLike): LinearIssueLike {
  return {
    id: issue.id,
    identifier: issue.identifier,
    title: clip(issue.title, 300),
    status: clip(issue.status, 60),
    priority: issue.priority,
    assignee: issue.assignee ? clip(issue.assignee, 80) : null,
    url: issue.url,
  };
}

function briefPage(page: PageLike): PageLike {
  return { id: page.id, title: clip(page.title, 300), url: page.url };
}

/** What a service answered, cut: a list gives its first items, a text its first characters. */
function boundedJson(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return value.length > RESULT_TEXT_CHARS ? value.slice(0, RESULT_TEXT_CHARS) : value;
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => boundedJson(item, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, 40)) {
      out[key] = depth < 6 ? boundedJson(item, depth + 1) : "[deeper]";
    }
    return out;
  }
  return value;
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
}

/** The tools of the outside services, offered and run as the supervisor asks. */
export class DaemonIntegrationTools implements IntegrationTools {
  /** What is configured, read again by `refresh`: a service lends its tools only from then on. */
  private readonly ready = new Map<string, string>();

  constructor(private readonly services: IntegrationServices) {}

  /** Reads again what is configured. Called at start, after a key changes, and from time to time. */
  async refresh(): Promise<void> {
    const [linear, notion, n8n, composio] = await Promise.all([
      this.services.linear?.status().catch(() => null),
      this.services.notion?.status().catch(() => null),
      this.services.n8n?.status().catch(() => null),
      this.services.composio?.status().catch(() => null),
    ]);
    this.ready.set("linear", linear?.configured ? "1" : "");
    this.ready.set("notion", notion?.configured ? "1" : "");
    this.ready.set("n8n", n8n?.configured && n8n.baseUrl ? "1" : "");
    for (const toolkit of TOOLKITS) {
      const accounts = composio?.accounts ?? [];
      const active = accounts.find((account) => foldToolkit(account.toolkit) === toolkit && account.status === "ACTIVE");
      this.ready.set(`composio_${toolkit}`, active ? "1" : "");
      this.ready.set(`account_${toolkit}`, active?.id ?? "");
    }
    this.ready.set("vault", this.services.vault ? "1" : "");
  }

  private has(service: string): boolean {
    return this.ready.get(service) === "1";
  }

  schemas(): ToolSchema[] {
    const tools: ToolSchema[] = [];
    if (this.has("linear")) {
      tools.push(
        schema("linear_list_teams", "List the Linear teams, with their ids.", {}),
        schema(
          "linear_list_issues",
          "List Linear issues, the open ones of the owner by default.",
          {
            teamId: { type: "string", description: "A team id, to list one team only." },
            limit: { type: "number", description: "How many issues at most (25 at most)." },
            includeClosed: { type: "boolean", description: "Also the issues that are done or canceled." },
            assigneeIsMe: { type: "boolean", description: "Only the issues assigned to the owner." },
          },
        ),
        schema(
          "linear_create_issue",
          "Create a Linear issue in a team.",
          {
            teamId: { type: "string" },
            title: { type: "string" },
            description: { type: "string" },
            priority: { type: "number", description: "1 urgent, 2 high, 3 medium, 4 low." },
          },
          ["teamId", "title"],
        ),
        schema(
          "linear_update_issue",
          "Change a Linear issue: title, description, status (its name), priority.",
          {
            id: { type: "string" },
            title: { type: "string" },
            description: { type: "string" },
            status: { type: "string" },
            priority: { type: "number" },
          },
          ["id"],
        ),
        schema(
          "linear_comment_issue",
          "Add a comment to a Linear issue.",
          { issueId: { type: "string" }, body: { type: "string" } },
          ["issueId", "body"],
        ),
      );
    }
    if (this.has("notion")) {
      tools.push(
        schema("notion_search", "Search the Notion pages and databases shared with the assistant.", {
          query: { type: "string" },
          limit: { type: "number" },
        }),
        schema("notion_read_page", "Read a Notion page as text.", { pageId: { type: "string" } }, ["pageId"]),
        schema(
          "notion_create_page",
          "Create a Notion page under an existing page.",
          {
            parentPageId: { type: "string" },
            title: { type: "string" },
            text: { type: "string", description: "Markdown: headings, lists, paragraphs." },
          },
          ["parentPageId", "title"],
        ),
        schema(
          "notion_append",
          "Append text (simple markdown) at the end of a Notion page.",
          { pageId: { type: "string" }, text: { type: "string" } },
          ["pageId", "text"],
        ),
      );
    }
    if (this.has("n8n")) {
      tools.push(
        schema("n8n_list_workflows", "List the workflows of the n8n instance, with whether they are active.", {}),
        schema("n8n_list_executions", "List the last executions of n8n, of one workflow or of all.", {
          workflowId: { type: "string" },
          limit: { type: "number" },
        }),
        schema(
          "n8n_set_active",
          "Start (true) or stop (false) an n8n workflow.",
          { workflowId: { type: "string" }, active: { type: "boolean" } },
          ["workflowId", "active"],
        ),
        schema(
          "n8n_run_webhook",
          "Call a webhook trigger of n8n with a JSON body.",
          { path: { type: "string", description: "The webhook path, as n8n shows it." }, data: { type: "object" } },
          ["path"],
        ),
      );
    }
    if (this.has("composio_gmail")) {
      tools.push(
        schema("composio_gmail_list", "List the latest Gmail messages, or those matching a query.", {
          query: { type: "string" },
          maxResults: { type: "number" },
        }),
        schema("composio_gmail_read", "Read one Gmail message.", { messageId: { type: "string" } }, ["messageId"]),
        schema(
          "composio_send_email",
          "Send an email from the owner's Gmail account. The policy of the owner applies first.",
          { to: { type: "string" }, subject: { type: "string" }, body: { type: "string" } },
          ["to", "subject", "body"],
        ),
      );
    }
    if (this.has("composio_googlecalendar")) {
      tools.push(
        schema(
          "composio_calendar_events",
          "List the events of the owner's Google Calendar between two times.",
          {
            timeMin: { type: "string", description: "ISO time" },
            timeMax: { type: "string", description: "ISO time" },
            maxResults: { type: "number" },
          },
        ),
      );
    }
    if (this.has("composio_googledrive")) {
      tools.push(
        schema("composio_drive_search", "Search the files of the owner's Google Drive.", {
          query: { type: "string" },
          maxResults: { type: "number" },
        }),
      );
    }
    if (this.has("vault")) {
      tools.push(
        schema(
          "vault_list",
          "List the entries of the credential vault (title, site and username only: a secret is never shown).",
          {},
        ),
        schema(
          "vault_fill",
          "Put the secret of a vault entry into a field of the current page of the isolated browser. It works only on the site registered for the entry, and the secret is never returned.",
          { entryId: { type: "string" }, selector: { type: "string", description: "CSS selector of the password field." } },
          ["entryId", "selector"],
        ),
      );
    }
    if (this.browser()) {
      tools.push(
        schema(
          "browser_open",
          "Open a page in the isolated browser: a Chromium of its own, without the logins of the owner. Public sites only.",
          { url: { type: "string" } },
          ["url"],
        ),
        schema("browser_read", "Read the text of the current page of the isolated browser.", { maxChars: { type: "number" } }),
        schema("browser_click", "Click an element of the current page, by its CSS selector.", { selector: { type: "string" } }, ["selector"]),
        schema(
          "browser_type",
          "Type text into a field of the current page, by its CSS selector.",
          { selector: { type: "string" }, text: { type: "string" } },
          ["selector", "text"],
        ),
        schema("browser_screenshot", "Take a screenshot of the isolated browser and give its path.", {}),
        schema("browser_close", "Close the isolated browser and forget its profile.", {}),
      );
    }
    return tools;
  }

  async perform(toolName: string, args: Record<string, unknown>): Promise<ToolOutcome | null> {
    if (!KNOWN_TOOLS.has(toolName)) return null;
    try {
      return await this.run(toolName, args);
    } catch (error) {
      return fail(toolName, reason(error));
    }
  }

  private async run(toolName: string, args: Record<string, unknown>): Promise<ToolOutcome> {
    switch (toolName) {
      // Linear
      case "linear_list_teams": {
        const teams = await need(this.services.linear, "Linear").listTeams();
        return ok(toolName, { count: teams.length, teams }, `${teams.length} team(s)`);
      }
      case "linear_list_issues": {
        const issues = await need(this.services.linear, "Linear").listIssues({
          teamId: opt(args, "teamId", 64),
          limit: num(args, "limit", 1, LIST_LIMIT, LIST_LIMIT),
          includeClosed: args.includeClosed === true,
          assigneeIsMe: args.assigneeIsMe === true,
        });
        return ok(toolName, { count: issues.length, issues: issues.map(briefIssue) }, `${issues.length} issue(s)`);
      }
      case "linear_create_issue": {
        const issue = await need(this.services.linear, "Linear").createIssue({
          teamId: str(args, "teamId", 64),
          title: str(args, "title", 500),
          description: opt(args, "description", 10_000),
          priority: priorityValue(args, "priority"),
        });
        return ok(toolName, { issue: briefIssue(issue) }, `Issue ${issue.identifier} created`);
      }
      case "linear_update_issue": {
        const issue = await need(this.services.linear, "Linear").updateIssue({
          id: str(args, "id", 64),
          title: opt(args, "title", 500),
          description: opt(args, "description", 10_000),
          status: opt(args, "status", 60),
          priority: priorityValue(args, "priority"),
        });
        return ok(toolName, { issue: briefIssue(issue) }, `Issue ${issue.identifier} updated`);
      }
      case "linear_comment_issue": {
        const comment = await need(this.services.linear, "Linear").addComment({
          issueId: str(args, "issueId", 64),
          body: str(args, "body", 10_000),
        });
        return ok(toolName, { comment }, "Comment added");
      }

      // Notion
      case "notion_search": {
        const pages = await need(this.services.notion, "Notion").search({
          query: opt(args, "query", 500),
          limit: num(args, "limit", 1, LIST_LIMIT, 10),
        });
        return ok(toolName, { count: pages.length, pages: pages.map(briefPage) }, `${pages.length} page(s)`);
      }
      case "notion_read_page": {
        const page = await need(this.services.notion, "Notion").readPage(str(args, "pageId", 64));
        return ok(toolName, { page: briefPage(page.page), text: cut(page.text, RESULT_TEXT_CHARS) }, `Read "${clip(page.page.title, 60)}"`);
      }
      case "notion_create_page": {
        const page = await need(this.services.notion, "Notion").createPage({
          parentPageId: str(args, "parentPageId", 64),
          title: str(args, "title", 500),
          text: opt(args, "text", 40_000),
        });
        return ok(toolName, { page: briefPage(page) }, `Page "${clip(page.title, 60)}" created`);
      }
      case "notion_append": {
        const page = await need(this.services.notion, "Notion").appendBlocks({
          pageId: str(args, "pageId", 64),
          text: str(args, "text", 40_000),
        });
        return ok(toolName, { page: briefPage(page) }, `Appended to "${clip(page.title, 60)}"`);
      }

      // n8n
      case "n8n_list_workflows": {
        const workflows = await need(this.services.n8n, "n8n").listWorkflows();
        return ok(toolName, { count: workflows.length, workflows: workflows.slice(0, 100) }, `${workflows.length} workflow(s)`);
      }
      case "n8n_list_executions": {
        const executions = await need(this.services.n8n, "n8n").listExecutions({
          workflowId: opt(args, "workflowId", 64),
          limit: num(args, "limit", 1, LIST_LIMIT, 10),
        });
        return ok(toolName, { count: executions.length, executions }, `${executions.length} execution(s)`);
      }
      case "n8n_set_active": {
        if (typeof args.active !== "boolean") throw new ToolRefusal('"active" is required (true or false)');
        const workflow = await need(this.services.n8n, "n8n").setWorkflowActive(str(args, "workflowId", 64), args.active);
        return ok(toolName, { workflow }, `Workflow "${clip(workflow.name, 60)}" ${workflow.active ? "started" : "stopped"}`);
      }
      case "n8n_run_webhook": {
        const data = args.data;
        if (data !== undefined && (!data || typeof data !== "object" || Array.isArray(data))) {
          throw new ToolRefusal('"data" must be an object');
        }
        const answer = await need(this.services.n8n, "n8n").callWebhook({
          path: str(args, "path", 200),
          data: (data as Record<string, unknown> | undefined) ?? {},
        });
        return ok(toolName, { status: answer.status, body: cut(answer.body, RESULT_TEXT_CHARS) }, `Webhook answered ${answer.status}`);
      }

      // Composio
      case "composio_gmail_list":
      case "composio_gmail_read":
      case "composio_calendar_events":
      case "composio_drive_search":
      case "composio_send_email":
        return this.runComposio(toolName, args);

      // Vault
      case "vault_list": {
        const entries = need(this.services.vault, "The vault").state().entries;
        return ok(toolName, { count: entries.length, entries }, "Vault entries listed");
      }
      case "vault_fill":
        return this.vaultFill(toolName, args);

      // Isolated browser
      case "browser_open": {
        const page = await this.browserOrRefuse().open(str(args, "url", 2000));
        return ok(toolName, page, `Opened "${clip(page.title || page.url, 60)}"`);
      }
      case "browser_read": {
        const page = await this.browserOrRefuse().readText(num(args, "maxChars", 200, RESULT_TEXT_CHARS, 8000));
        return ok(toolName, page, `Read "${clip(page.title, 60)}"`);
      }
      case "browser_click": {
        const clicked = await this.browserOrRefuse().click(str(args, "selector", 300));
        return clicked.ok ? ok(toolName, clicked, "Clicked") : fail(toolName, clicked.message);
      }
      case "browser_type": {
        const typed = await this.browserOrRefuse().type(str(args, "selector", 300), str(args, "text", 5000));
        return typed.ok ? ok(toolName, typed, "Typed") : fail(toolName, typed.message);
      }
      case "browser_screenshot": {
        const shot = await this.browserOrRefuse().screenshot();
        return ok(toolName, shot, `Screenshot ${shot.path}`);
      }
      case "browser_close": {
        await this.browserOrRefuse().close();
        return ok(toolName, { closed: true }, "Isolated browser closed");
      }

      default:
        throw new ToolRefusal(`Unknown tool: ${toolName}`);
    }
  }

  /** One call to Composio: the connected account of the toolkit is found, the arguments go as plain values. */
  private async runComposio(toolName: string, args: Record<string, unknown>): Promise<ToolOutcome> {
    const call = COMPOSIO_CALLS[toolName];
    if (!call) throw new ToolRefusal(`Unknown tool: ${toolName}`);
    if (toolName === "composio_send_email") {
      str(args, "to", 500);
      str(args, "subject", 500);
      str(args, "body", 20_000);
    }
    const accountId = this.ready.get(`account_${call.toolkit}`);
    if (!accountId) throw new ToolRefusal(notConfigured(`Google ${call.toolkit}`));
    const safe: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(args)) {
      if (value === undefined || value === null) continue;
      // A tool takes plain values: anything nested is dropped.
      if (typeof value === "string") safe[key] = value.slice(0, 20_000);
      else if (typeof value === "number" || typeof value === "boolean") safe[key] = value;
    }
    const data = await need(this.services.composio, "Composio").executeTool({
      toolkit: call.toolkit,
      tool: call.tool,
      connectedAccountId: accountId,
      args: safe,
    });
    return ok(toolName, boundedJson(data), "Done");
  }

  /** The secret of an entry goes from the Keychain to a field of the page, and nowhere else. */
  private async vaultFill(toolName: string, args: Record<string, unknown>): Promise<ToolOutcome> {
    const browser = this.browserOrRefuse();
    const vault = need(this.services.vault, "The vault");
    const entryId = str(args, "entryId", 64);
    const selector = str(args, "selector", 300);
    const current = browser.status().currentUrl;
    if (!current) throw new ToolRefusal("Open the page of the site first, with browser_open.");
    const secret = await vault.secretFor(entryId, originOf(current));
    const typed = await browser.type(selector, secret);
    const message = typed.message.split(secret).join("[hidden]");
    return typed.ok ? ok(toolName, { filled: true }, "Secret typed into the field") : fail(toolName, message);
  }

  /** The isolated browser when it can run; the refusal says whether it is off or nothing can run it. */
  private browserOrRefuse(): IsolatedBrowserService {
    const settings = this.services.settings();
    if (!settings.isolatedBrowserEnabled) throw new ToolRefusal(BROWSER_OFF);
    const browser = this.services.browser(settings.isolatedBrowserRunner);
    if (!browser || !browser.status().available) throw new ToolRefusal(notConfigured("The isolated browser"));
    return browser;
  }

  /** The isolated browser when the settings allow it and something can run it; null otherwise. */
  private browser(): IsolatedBrowserService | null {
    const settings = this.services.settings();
    if (!settings.isolatedBrowserEnabled) return null;
    const browser = this.services.browser(settings.isolatedBrowserRunner);
    return browser && browser.status().available ? browser : null;
  }
}
