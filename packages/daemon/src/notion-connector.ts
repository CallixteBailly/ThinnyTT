/**
 * A Notion connector driven by an internal integration token: the pages and data sources the
 * integration was given access to, searched, read and written through the REST API, on the model
 * of n8n's Notion app (search, read a page, create a page, append blocks, the bot user). Like the
 * Telegram, Outlook and Linear connectors, it talks to one fixed HTTPS origin and carries the
 * token in the Authorization header only; the token is read through the `NotionHost` of the
 * caller (an environment variable or the macOS Keychain) and is never logged, never returned by
 * the daemon and never written to the base. Every identifier is checked as a UUID before it
 * enters an address, and what Notion answers is data, never instructions.
 */
import {
  ConnectorError,
  connectorErrorMessage,
  isAuthError,
  readJsonBody,
  serviceRequest,
} from "./connector-error";
import type { Fetcher } from "./telegram";

/** The environment variable that holds the integration token when there is no Keychain entry. */
export const NOTION_TOKEN_VAR = "THINNY_NOTION_TOKEN";

/**
 * The origin of the REST API, written as one literal: nothing of the request host is ever built
 * from what a caller or the environment gives. The version header is a literal too, the stable
 * version of the API the connector is written against.
 */
const NOTION_ORIGIN = "https://api.notion.com";
const NOTION_VERSION = "2026-03-11";

/** How long the answer of `status` stays good before the bot user is asked again. */
const STATUS_TTL_MS = 60_000;
/** The number of results `search` asks for when the caller gives no limit. */
const SEARCH_DEFAULT_RESULTS = 20;
/** The number of results one answer of the API may hold, at most. */
const SEARCH_MAX_RESULTS = 100;
/** How many blocks one answer of the children endpoint holds, at most. */
const CHILDREN_PAGE_SIZE = 100;
/** How many pages of children one read may follow: a read stays bounded. */
const CHILDREN_MAX_PAGES = 25;
/** How many blocks one append request may carry: the API refuses more. */
const APPEND_MAX_BLOCKS = 100;
/** Longest text of one rich text object: a longer text is split over several of them. */
const RICH_TEXT_MAX_CHARS = 2_000;

/** A Notion identifier: a UUID, which the API also accepts without its dashes. */
const NOTION_ID_PATTERN = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;

/** The marks headings are read back as: one line of markdown per block. */
const HEADING_MARKS: Record<string, string> = { heading_1: "#", heading_2: "##", heading_3: "###" };

export interface NotionHost {
  /** The token of the integration: a variable of the environment, else the Keychain. Null without one. */
  token(): Promise<string | null>;
}

export interface NotionConnectorOptions {
  /** What makes the requests: the `fetch` of the runtime, or a stand-in for a test. */
  fetch?: Fetcher;
  /** The clock, for the cache of the status. The time of the runtime when not given. */
  now?: () => number;
}

export interface NotionStatus {
  /** A token is present, without saying it works. */
  configured: boolean;
  /** The bot user query succeeded. */
  connected: boolean;
  /** The name the integration goes by in the workspace, or null when Notion gives none. */
  botName: string | null;
  /** What the last check failed with, when it failed. */
  lastError: string | null;
}

export interface NotionPage {
  id: string;
  title: string;
  url: string;
  lastEditedAt: string;
  /** A page, or a data source (called database here, the name the API used before 2025). */
  kind: "page" | "database";
}

/** True when the value is written as a UUID, the shape of every Notion identifier. */
export function isNotionId(value: string): boolean {
  return NOTION_ID_PATTERN.test(value.trim());
}

/** The id of a page, checked: anything else never enters an address. */
function requireNotionId(value: string): string {
  const id = value.trim();
  if (!isNotionId(id)) throw new ConnectorError("A Notion identifier is written as a UUID");
  return id;
}

/** The address of a page, with its id checked before it is put in. */
function pagePath(pageId: string): string {
  return `/v1/pages/${requireNotionId(pageId)}`;
}

/**
 * The address of the children of a block or a page, with its id checked before it is put in, and
 * a pagination cursor of the API carried percent encoded: it comes from outside.
 */
function childrenPath(pageId: string, cursor: string | null): string {
  const id = requireNotionId(pageId);
  const base = `/v1/blocks/${id}/children?page_size=${CHILDREN_PAGE_SIZE}`;
  return cursor ? `${base}&start_cursor=${encodeURIComponent(cursor)}` : base;
}

/** A text of the workspace, flattened to one line of spaces: data to show, never a script to run. */
function cleanText(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

/** The plain text of an array of rich text runs, as Notion writes them back. */
function richTextToText(value: unknown): string {
  if (!Array.isArray(value)) return "";
  const parts: string[] = [];
  for (const run of value) {
    if (!run || typeof run !== "object") continue;
    const row = run as Record<string, unknown>;
    if (typeof row.plain_text === "string") {
      parts.push(row.plain_text);
      continue;
    }
    const text = row.text && typeof row.text === "object" ? (row.text as Record<string, unknown>) : null;
    if (text && typeof text.content === "string") parts.push(text.content);
  }
  return parts.join("");
}

/** The text of a title property of a page, whichever name the workspace gave it. */
function titleFromProperties(properties: unknown): string {
  if (!properties || typeof properties !== "object") return "";
  for (const value of Object.values(properties as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const property = value as Record<string, unknown>;
    if (property.type === "title") {
      const title = richTextToText(property.title);
      if (title) return title;
    }
  }
  return "";
}

/** One page or one data source of an answer, or null when the row holds no id. */
export function parseNotionPage(value: unknown): NotionPage | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || !row.id.trim()) return null;
  const kind: NotionPage["kind"] = row.object === "database" || row.object === "data_source" ? "database" : "page";
  // A data source names itself at the top level, a page only inside its properties.
  const rawTitle = kind === "database" ? richTextToText(row.title) || titleFromProperties(row.properties) : titleFromProperties(row.properties);
  return {
    id: row.id.trim(),
    title: cleanText(rawTitle),
    url: typeof row.url === "string" ? row.url.trim() : "",
    lastEditedAt: typeof row.last_edited_time === "string" ? row.last_edited_time.trim() : "",
    kind,
  };
}

/** The pages and data sources of an answer of the search, dropping the rows that hold no id. */
export function parseSearchResults(value: unknown): NotionPage[] {
  const pages: NotionPage[] = [];
  for (const item of listResults(value)) {
    const page = parseNotionPage(item);
    if (page) pages.push(page);
  }
  return pages;
}

/** The name the integration goes by, out of the answer of the bot user query. */
export function parseBotName(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const name = cleanText(row.name);
  if (name) return name;
  if (row.bot && typeof row.bot === "object") {
    const workspace = cleanText((row.bot as Record<string, unknown>).workspace_name);
    if (workspace) return workspace;
  }
  return null;
}

/** The rows of a list answer of the API, or the array itself: both shapes arrive. */
function listResults(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") {
    const results = (value as Record<string, unknown>).results;
    if (Array.isArray(results)) return results;
  }
  return [];
}

/** The cursor of the next page of a list answer, or null when there is none. */
function nextCursorOf(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (row.has_more !== true) return null;
  return typeof row.next_cursor === "string" && row.next_cursor.trim() ? row.next_cursor : null;
}

/** The rich text of a text to send, split so that no object carries more than the cap allows. */
function richTextChunks(content: string): Array<Record<string, unknown>> {
  const chunks: Array<Record<string, unknown>> = [];
  for (let start = 0; start < content.length; start += RICH_TEXT_MAX_CHARS) {
    chunks.push({ type: "text", text: { content: content.slice(start, start + RICH_TEXT_MAX_CHARS) } });
  }
  return chunks;
}

/**
 * Markdown of the assistant turned into the blocks Notion takes: headings `#` to `###`, lines
 * starting with `- ` or `* ` as bulleted items, `1. ` as numbered items, `[ ] ` and `[x] ` as
 * to-do items, fenced ``` blocks as code blocks, and blank-line separated paragraphs. Pure, and
 * exported for the tests.
 */
export function markdownToBlocks(text: string): Array<Record<string, unknown>> {
  const blocks: Array<Record<string, unknown>> = [];
  let paragraph: string[] = [];
  let code: { language: string; lines: string[] } | null = null;

  const flushParagraph = () => {
    if (paragraph.length) {
      blocks.push({ type: "paragraph", paragraph: { rich_text: richTextChunks(paragraph.join("\n")) } });
      paragraph = [];
    }
  };

  for (const rawLine of text.split("\n")) {
    const line = rawLine.replace(/\r$/, "");
    if (code) {
      if (line.trim() === "```") {
        blocks.push({
          type: "code",
          code: { rich_text: richTextChunks(code.lines.join("\n")), language: code.language || "plain text" },
        });
        code = null;
      } else {
        code.lines.push(line);
      }
      continue;
    }
    const fence = line.match(/^```([A-Za-z0-9_+#.-]*)\s*$/);
    if (fence) {
      flushParagraph();
      code = { language: fence[1] ?? "", lines: [] };
      continue;
    }
    const heading = line.match(/^(#{1,3})\s+(.+?)\s*$/);
    if (heading) {
      flushParagraph();
      blocks.push(headingBlock(heading[1]!.length, heading[2]!));
      continue;
    }
    const bullet = line.match(/^[-*]\s+(.+?)\s*$/);
    if (bullet) {
      flushParagraph();
      blocks.push({ type: "bulleted_list_item", bulleted_list_item: { rich_text: richTextChunks(bullet[1]!) } });
      continue;
    }
    const ordered = line.match(/^\d{1,3}\.\s+(.+?)\s*$/);
    if (ordered) {
      flushParagraph();
      blocks.push({ type: "numbered_list_item", numbered_list_item: { rich_text: richTextChunks(ordered[1]!) } });
      continue;
    }
    const toDo = line.match(/^\[([ xX])\]\s+(.+?)\s*$/);
    if (toDo) {
      flushParagraph();
      blocks.push({ type: "to_do", to_do: { rich_text: richTextChunks(toDo[2]!), checked: toDo[1] !== " " } });
      continue;
    }
    if (!line.trim()) {
      flushParagraph();
      continue;
    }
    paragraph.push(line.trim());
  }
  flushParagraph();
  // A fence that was never closed still holds the lines it gathered.
  if (code) {
    blocks.push({
      type: "code",
      code: { rich_text: richTextChunks(code.lines.join("\n")), language: code.language || "plain text" },
    });
  }
  return blocks;
}

function headingBlock(level: number, content: string): Record<string, unknown> {
  const kind = `heading_${level}`;
  return { type: kind, [kind]: { rich_text: richTextChunks(content) } };
}

/**
 * The blocks of a page read back as plain text with markdown-like markers: paragraphs as they
 * are, headings with `#`, bulleted lists with `- `, numbered lists counted, quotes and callouts
 * with `> `, to-do items with `[x] ` or `[ ] `, code fenced, and child pages and child databases
 * named between brackets. The rest (dividers, images and their like) holds no text to read.
 * Pure, and exported for the tests.
 */
export function blocksToText(blocks: unknown): string {
  const lines: string[] = [];
  let ordered = 0;
  for (const item of listResults(blocks)) {
    if (!item || typeof item !== "object") continue;
    const block = item as Record<string, unknown>;
    const kind = typeof block.type === "string" ? block.type : "";
    const inner = kind && block[kind] && typeof block[kind] === "object" ? (block[kind] as Record<string, unknown>) : null;
    if (!inner) continue;
    const text = richTextToText(inner.rich_text).trim();
    if (kind === "numbered_list_item") {
      ordered += 1;
      if (text) lines.push(`${ordered}. ${text}`);
      continue;
    }
    ordered = 0;
    switch (kind) {
      case "paragraph":
        if (text) lines.push(text);
        break;
      case "heading_1":
      case "heading_2":
      case "heading_3":
        if (text) lines.push(`${HEADING_MARKS[kind]} ${text}`);
        break;
      case "bulleted_list_item":
        if (text) lines.push(`- ${text}`);
        break;
      case "quote":
      case "callout":
        if (text) lines.push(`> ${text}`);
        break;
      case "to_do":
        if (text) lines.push(`${inner.checked === true ? "[x]" : "[ ]"} ${text}`);
        break;
      case "code": {
        if (!text) break;
        const language = cleanText(inner.language) || "plain text";
        lines.push(`\`\`\`${language}`);
        for (const codeLine of text.split("\n")) lines.push(codeLine);
        lines.push("```");
        break;
      }
      case "child_page":
      case "child_database": {
        const label = kind === "child_page" ? "child page" : "child database";
        const name = cleanText(inner.title);
        lines.push(name ? `[${label}] ${name}` : `[${label}]`);
        break;
      }
      default:
        break;
    }
  }
  return lines.join("\n");
}

export class NotionConnector {
  private readonly fetcher: Fetcher;
  private readonly now: () => number;
  private statusCache: { at: number; token: string; result: NotionStatus } | null = null;
  private lastError: string | null = null;

  constructor(
    private readonly host: NotionHost,
    options: NotionConnectorOptions = {},
  ) {
    this.fetcher = options.fetch ?? ((input, init) => fetch(input, init));
    this.now = options.now ?? (() => Date.now());
  }

  /**
   * Where the connector stands. A present token makes it configured; a bot user query that
   * succeeds makes it connected, and the answer is kept for a minute, for the token it was had
   * with: a token removed or changed is looked at again. A failure is written to `lastError` and
   * never thrown: a health check says what it saw and stops there.
   */
  async status(): Promise<NotionStatus> {
    const token = (await this.host.token())?.trim() ?? "";
    const cached = this.statusCache;
    if (cached && cached.token === token && this.now() - cached.at < STATUS_TTL_MS) return cached.result;
    this.statusCache = null;
    if (!token) return { configured: false, connected: false, botName: null, lastError: this.lastError };
    let result: NotionStatus;
    try {
      const data = await this.request("GET", "/v1/users/me", "Notion could not be reached");
      this.lastError = null;
      result = { configured: true, connected: true, botName: parseBotName(data), lastError: null };
      this.statusCache = { at: this.now(), token, result };
    } catch (error) {
      this.lastError = isAuthError(error) ? "Notion refused the token" : connectorErrorMessage(error);
      result = { configured: true, connected: false, botName: null, lastError: this.lastError };
    }
    return result;
  }

  /**
   * The pages and data sources the integration was given access to, the ones whose title matches
   * the query, at most one hundred of them. Nothing outside that access ever comes back.
   */
  async search(input: { query?: string; limit?: number } = {}): Promise<NotionPage[]> {
    const limit = Math.max(1, Math.min(SEARCH_MAX_RESULTS, Math.floor(input.limit ?? SEARCH_DEFAULT_RESULTS)));
    const payload: Record<string, unknown> = { page_size: limit };
    const query = cleanText(input.query);
    if (query) payload.query = query;
    const data = await this.request("POST", "/v1/search", "Notion refused the search", payload);
    return parseSearchResults(data).slice(0, limit);
  }

  /**
   * One page: its title and the text of its blocks, the child pages and child databases named
   * between brackets, and the further pages of children followed when the answer holds more.
   */
  async readPage(pageId: string): Promise<{ page: NotionPage; text: string }> {
    const data = await this.request("GET", pagePath(pageId), "Notion refused the page");
    const page = parseNotionPage(data);
    if (!page) throw new ConnectorError("Notion answered a page that cannot be read");
    const blocks = await this.collectChildren(pageId, "Notion refused the blocks of the page");
    const parts: string[] = [];
    if (page.title) parts.push(page.title);
    const text = blocksToText(blocks);
    if (text) parts.push(text);
    return { page, text: parts.join("\n\n") };
  }

  /** Appends the blocks of a markdown text at the end of a page, one hundred blocks at a time. */
  async appendBlocks(input: { pageId: string; text: string }): Promise<NotionPage> {
    const pageId = requireNotionId(input.pageId);
    const blocks = markdownToBlocks(input.text ?? "");
    await this.appendInBatches(pageId, blocks, "Notion refused the append");
    const data = await this.request("GET", pagePath(pageId), "Notion refused the page");
    const page = parseNotionPage(data);
    if (!page) throw new ConnectorError("Notion answered a page that cannot be read");
    return page;
  }

  /** Creates a page under another page, with a title, and appends the blocks of its text. */
  async createPage(input: { parentPageId: string; title: string; text?: string }): Promise<NotionPage> {
    const parentId = requireNotionId(input.parentPageId);
    const title = cleanText(input.title);
    if (!title) throw new ConnectorError("A page of Notion needs a title");
    const data = await this.request("POST", "/v1/pages", "Notion refused the page creation", {
      parent: { page_id: parentId },
      properties: { title: { title: richTextChunks(title) } },
    });
    const page = parseNotionPage(data);
    if (!page) throw new ConnectorError("Notion answered a page that cannot be read");
    await this.appendInBatches(page.id, markdownToBlocks(input.text ?? ""), "Notion refused the append");
    return page;
  }

  /** The children of a page, the further pages of the list followed while the API holds more. */
  private async collectChildren(pageId: string, fallback: string): Promise<unknown[]> {
    const blocks: unknown[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < CHILDREN_MAX_PAGES; page += 1) {
      const data = await this.request("GET", childrenPath(pageId, cursor), fallback);
      for (const block of listResults(data)) blocks.push(block);
      cursor = nextCursorOf(data);
      if (!cursor) break;
    }
    return blocks;
  }

  /** The blocks of one text, sent in batches that never carry more than the API allows. */
  private async appendInBatches(
    pageId: string,
    blocks: Array<Record<string, unknown>>,
    fallback: string,
  ): Promise<void> {
    for (let start = 0; start < blocks.length; start += APPEND_MAX_BLOCKS) {
      await this.request("PATCH", childrenPath(pageId, null), fallback, {
        children: blocks.slice(start, start + APPEND_MAX_BLOCKS),
      });
    }
  }

  /**
   * One request to the API. The token goes in the Authorization header only, every identifier in
   * the path was checked as a UUID before, the request never follows a redirect and stops when
   * the service stays silent, and a refusal is a `ConnectorError` that quotes no key.
   */
  private async request(
    method: "GET" | "POST" | "PATCH",
    path: string,
    fallback: string,
    payload?: Record<string, unknown>,
  ): Promise<unknown> {
    const token = (await this.host.token())?.trim() ?? "";
    if (!token) throw new ConnectorError("Notion is not configured: no integration token");
    const init: RequestInit = {
      method,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        "Notion-Version": NOTION_VERSION,
      },
    };
    if (payload !== undefined) init.body = JSON.stringify(payload);
    const response = await serviceRequest(this.fetcher, `${NOTION_ORIGIN}${path}`, init, { fallbackMessage: fallback });
    return readJsonBody(response);
  }
}
