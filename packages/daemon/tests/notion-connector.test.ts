import { describe, expect, test } from "bun:test";
import {
  NOTION_TOKEN_VAR,
  NotionConnector,
  blocksToText,
  isNotionId,
  markdownToBlocks,
  parseSearchResults,
} from "../src/notion-connector";
import type { NotionHost } from "../src/notion-connector";
import type { Fetcher } from "../src/telegram";

// An invented token, written in two parts so that it reads as none: it opens nothing.
const NOTION_TOKEN = ["secret_thinny_notion", "test-only-token-that-opens-nothing"].join("-");

const PAGE_ID = "11111111-2222-4333-8444-555555555555";
const PARENT_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const DATA_SOURCE_ID = "22222222-3333-4ddd-8eee-ffffffffffff";

/** One request the connector sent, written down for the assertions. */
interface RecordedCall {
  method: string;
  url: string;
  headers: Record<string, string | undefined>;
  body: unknown;
}

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Stands in for the Notion API: records each call, answers as `answer` says. */
function recordingFetch(answer: (call: RecordedCall) => Response): { fetcher: Fetcher; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetcher: Fetcher = async (input, init) => {
    const call: RecordedCall = {
      method: init?.method ?? "GET",
      url: String(input),
      headers: (init?.headers ?? {}) as Record<string, string | undefined>,
      body: init?.body ? (JSON.parse(String(init.body)) as unknown) : null,
    };
    calls.push(call);
    return answer(call);
  };
  return { fetcher, calls };
}

function hostWith(token: string | null): NotionHost {
  return { token: async () => token };
}

/** A connector on the fake API, with the calls it made written down. */
function connectorWith(
  token: string | null,
  answer: (call: RecordedCall) => Response,
  now?: () => number,
): { connector: NotionConnector; calls: RecordedCall[] } {
  const { fetcher, calls } = recordingFetch(answer);
  return { connector: new NotionConnector(hostWith(token), { fetch: fetcher, now }), calls };
}

/** The bot user the API answers to the self query. */
const BOT_USER = {
  object: "user",
  id: "99999999-8888-4777-8666-555555555555",
  type: "bot",
  name: "Thinny Notion",
  bot: { owner: {}, owner_type: "workspace", workspace_name: "Antho Workspace" },
};

/** One chunk of rich text, as the markdown of the assistant is written to Notion. */
const chunk = (content: string) => ({ type: "text", text: { content } });

/** The page the API answers to the page query of the tests. */
const PAGE_ROW = {
  object: "page",
  id: PAGE_ID,
  url: "https://www.notion.so/Meeting-notes",
  last_edited_time: "2026-12-13T12:00:00.000Z",
  properties: { title: { id: "title", type: "title", title: [{ plain_text: "Meeting notes" }] } },
};

/** The first page of children the API answers: it holds more. */
const PAGE_BLOCKS_FIRST = [
  { object: "block", type: "paragraph", paragraph: { rich_text: [{ plain_text: "Opening remarks." }] } },
  { object: "block", type: "heading_2", heading_2: { rich_text: [{ plain_text: "Agenda" }] } },
  { object: "block", type: "bulleted_list_item", bulleted_list_item: { rich_text: [{ plain_text: "Budget" }] } },
  { object: "block", type: "to_do", to_do: { rich_text: [{ plain_text: "Send recap" }], checked: true } },
  { object: "block", type: "callout", callout: { rich_text: [{ plain_text: "Read first" }] } },
  { object: "block", type: "child_page", child_page: { title: "Appendix" } },
];

/** The second and last page of children the API answers. */
const PAGE_BLOCKS_SECOND = [
  { object: "block", type: "numbered_list_item", numbered_list_item: { rich_text: [{ plain_text: "First" }] } },
  { object: "block", type: "code", code: { rich_text: [{ plain_text: "let x = 1;" }], language: "typescript" } },
  { object: "block", type: "child_database", child_database: { title: "Decisions" } },
];

const PAGE_TEXT_BODY =
  "Opening remarks.\n## Agenda\n- Budget\n[x] Send recap\n> Read first\n[child page] Appendix\n" +
  "1. First\n```typescript\nlet x = 1;\n```\n[child database] Decisions";

describe("the Notion connector of the daemon", () => {
  test("names the integration token variable of the environment", () => {
    expect(NOTION_TOKEN_VAR).toBe("THINNY_NOTION_TOKEN");
  });

  test("checks an identifier as a UUID, dashes aside", () => {
    expect(isNotionId(PAGE_ID)).toBe(true);
    expect(isNotionId("11111111222243338444555555555555")).toBe(true);
    expect(isNotionId(" not-a-uuid ")).toBe(false);
    expect(isNotionId("")).toBe(false);
    expect(isNotionId("../etc/passwd")).toBe(false);
    expect(isNotionId("11111111-2222-4333-8444-5555555555555")).toBe(false);
  });

  test("shows where it stands, keeps the bot answer for a minute, and sends the token in its header only", async () => {
    let clock = 0;
    const { connector, calls } = connectorWith(NOTION_TOKEN, () => jsonResponse(BOT_USER), () => clock);

    const first = await connector.status();
    expect(first).toEqual({ configured: true, connected: true, botName: "Thinny Notion", lastError: null });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://api.notion.com/v1/users/me");
    expect(calls[0]!.headers.Authorization).toBe(`Bearer ${NOTION_TOKEN}`);
    expect(calls[0]!.headers["Notion-Version"]).toBe("2026-03-11");

    // Inside the minute, the answer is kept: no request again.
    clock = 30_000;
    expect(await connector.status()).toEqual(first);
    expect(calls).toHaveLength(1);

    // Past the minute, the bot user is asked again.
    clock = 120_000;
    expect(await connector.status()).toEqual(first);
    expect(calls).toHaveLength(2);
  });

  test("reports a refused token, names it, and never throws", async () => {
    const { connector } = connectorWith(NOTION_TOKEN, () =>
      jsonResponse({ object: "error", code: "unauthorized", message: "API token is invalid." }, 401),
    );
    const status = await connector.status();
    expect(status).toEqual({ configured: true, connected: false, botName: null, lastError: "Notion refused the token" });
    // Nothing of the token in what the failure says.
    expect(status.lastError).not.toContain(NOTION_TOKEN);
  });

  test("searches the pages and data sources of the integration, and clamps the limit", async () => {
    const { connector, calls } = connectorWith(
      NOTION_TOKEN,
      () =>
        jsonResponse({
          object: "list",
          results: [
            {
              object: "page",
              id: PAGE_ID,
              url: "https://www.notion.so/Roadmap",
              last_edited_time: "2026-12-13T10:00:00.000Z",
              properties: { Name: { id: "title", type: "title", title: [{ plain_text: "Roadmap" }] } },
            },
            {
              object: "data_source",
              id: DATA_SOURCE_ID,
              url: "https://www.notion.so/Tasks",
              last_edited_time: "2026-12-12T09:00:00.000Z",
              title: [{ plain_text: "Tasks" }],
            },
            { object: "page", id: "" },
          ],
          has_more: false,
          next_cursor: null,
        }),
    );

    const pages = await connector.search({ query: "road", limit: 10 });
    expect(pages).toEqual([
      { id: PAGE_ID, title: "Roadmap", url: "https://www.notion.so/Roadmap", lastEditedAt: "2026-12-13T10:00:00.000Z", kind: "page" },
      { id: DATA_SOURCE_ID, title: "Tasks", url: "https://www.notion.so/Tasks", lastEditedAt: "2026-12-12T09:00:00.000Z", kind: "database" },
    ]);
    expect(calls[0]!.method).toBe("POST");
    expect(calls[0]!.url).toBe("https://api.notion.com/v1/search");
    expect(calls[0]!.body).toEqual({ query: "road", page_size: 10 });

    // Without a query and a limit: the default of twenty, and no filter to the API.
    await connector.search();
    expect(calls[1]!.body).toEqual({ page_size: 20 });

    // A limit past what one answer may hold is brought back to it.
    await connector.search({ limit: 500 });
    expect(calls[2]!.body).toEqual({ page_size: 100 });
  });

  test("reads the title of a database of the search the old way the API named them", () => {
    const pages = parseSearchResults({
      results: [{ object: "database", id: DATA_SOURCE_ID, title: [{ plain_text: "Old shape" }], url: "", last_edited_time: "" }],
    });
    expect(pages).toEqual([{ id: DATA_SOURCE_ID, title: "Old shape", url: "", lastEditedAt: "", kind: "database" }]);
  });

  test("reads a page: its title, its blocks as text, and the further page of children", async () => {
    const { connector, calls } = connectorWith(NOTION_TOKEN, (call) => {
      const url = new URL(call.url);
      if (url.pathname === `/v1/pages/${PAGE_ID}`) return jsonResponse(PAGE_ROW);
      if (url.pathname === `/v1/blocks/${PAGE_ID}/children`) {
        if (!url.searchParams.get("start_cursor")) {
          return jsonResponse({ object: "list", results: PAGE_BLOCKS_FIRST, has_more: true, next_cursor: "cursor-1" });
        }
        return jsonResponse({ object: "list", results: PAGE_BLOCKS_SECOND, has_more: false, next_cursor: null });
      }
      return jsonResponse({ message: "no" }, 404);
    });

    const result = await connector.readPage(PAGE_ID);
    expect(result.page).toEqual({
      id: PAGE_ID,
      title: "Meeting notes",
      url: "https://www.notion.so/Meeting-notes",
      lastEditedAt: "2026-12-13T12:00:00.000Z",
      kind: "page",
    });
    expect(result.text).toBe(["Meeting notes", PAGE_TEXT_BODY].join("\n\n"));

    const children = calls.filter((call) => call.url.includes("/children"));
    expect(children).toHaveLength(2);
    expect(children[0]!.url).toBe(`https://api.notion.com/v1/blocks/${PAGE_ID}/children?page_size=100`);
    expect(children[1]!.url).toBe(`https://api.notion.com/v1/blocks/${PAGE_ID}/children?page_size=100&start_cursor=cursor-1`);
  });

  test("renders the blocks of a page as plain text with markers, list answers included", () => {
    expect(blocksToText([...PAGE_BLOCKS_FIRST, ...PAGE_BLOCKS_SECOND])).toBe(PAGE_TEXT_BODY);
    // The same blocks wrapped as a list answer of the API read the same.
    expect(blocksToText({ object: "list", results: [...PAGE_BLOCKS_FIRST, ...PAGE_BLOCKS_SECOND] })).toBe(PAGE_TEXT_BODY);
    expect(blocksToText([])).toBe("");
    expect(blocksToText(null)).toBe("");
    // The numbered count restarts after another kind of block.
    expect(
      blocksToText([
        { type: "numbered_list_item", numbered_list_item: { rich_text: [{ plain_text: "One" }] } },
        { type: "numbered_list_item", numbered_list_item: { rich_text: [{ plain_text: "Two" }] } },
        { type: "paragraph", paragraph: { rich_text: [{ plain_text: "Break" }] } },
        { type: "numbered_list_item", numbered_list_item: { rich_text: [{ plain_text: "Again" }] } },
      ]),
    ).toBe("1. One\n2. Two\nBreak\n1. Again");
    // An unchecked to-do keeps its empty box, an image holds nothing to read.
    expect(
      blocksToText([
        { type: "to_do", to_do: { rich_text: [{ plain_text: "Open" }], checked: false } },
        { type: "image", image: { file: {} } },
      ]),
    ).toBe("[ ] Open");
  });

  test("turns the markdown of the assistant into the blocks Notion takes", () => {
    const blocks = markdownToBlocks(
      [
        "# Title",
        "",
        "First paragraph,",
        "continued.",
        "",
        "- bullet one",
        "* bullet two",
        "1. step one",
        "2. step two",
        "[ ] open task",
        "[x] done task",
        "```ts",
        "const a = 1;",
        "```",
        "",
        "Closing paragraph.",
      ].join("\n"),
    );
    expect(blocks).toEqual([
      { type: "heading_1", heading_1: { rich_text: [chunk("Title")] } },
      { type: "paragraph", paragraph: { rich_text: [chunk("First paragraph,\ncontinued.")] } },
      { type: "bulleted_list_item", bulleted_list_item: { rich_text: [chunk("bullet one")] } },
      { type: "bulleted_list_item", bulleted_list_item: { rich_text: [chunk("bullet two")] } },
      { type: "numbered_list_item", numbered_list_item: { rich_text: [chunk("step one")] } },
      { type: "numbered_list_item", numbered_list_item: { rich_text: [chunk("step two")] } },
      { type: "to_do", to_do: { rich_text: [chunk("open task")], checked: false } },
      { type: "to_do", to_do: { rich_text: [chunk("done task")], checked: true } },
      { type: "code", code: { rich_text: [chunk("const a = 1;")], language: "ts" } },
      { type: "paragraph", paragraph: { rich_text: [chunk("Closing paragraph.")] } },
    ]);
    expect(markdownToBlocks("")).toEqual([]);
    // A fence that never closes still becomes a code block.
    expect(markdownToBlocks("```js\nlet b = 2;")).toEqual([
      { type: "code", code: { rich_text: [chunk("let b = 2;")], language: "js" } },
    ]);
  });

  test("appends the blocks of a text in batches of at most one hundred, and answers the page back", async () => {
    const { connector, calls } = connectorWith(NOTION_TOKEN, (call) => {
      const url = new URL(call.url);
      if (call.method === "PATCH" && url.pathname === `/v1/blocks/${PAGE_ID}/children`) {
        return jsonResponse({ object: "list", results: [], has_more: false, next_cursor: null });
      }
      if (call.method === "GET" && url.pathname === `/v1/pages/${PAGE_ID}`) return jsonResponse(PAGE_ROW);
      return jsonResponse({ message: "no" }, 404);
    });

    const text = Array.from({ length: 120 }, (_, index) => `Line ${index + 1}`).join("\n\n");
    const page = await connector.appendBlocks({ pageId: PAGE_ID, text });
    expect(page.id).toBe(PAGE_ID);
    expect(page.title).toBe("Meeting notes");

    const appends = calls.filter((call) => call.method === "PATCH");
    expect(appends).toHaveLength(2);
    expect(appends[0]!.url).toBe(`https://api.notion.com/v1/blocks/${PAGE_ID}/children?page_size=100`);
    const first = appends[0]!.body as { children: Array<{ type: string; paragraph: { rich_text: unknown[] } }> };
    const second = appends[1]!.body as { children: unknown[] };
    expect(first.children).toHaveLength(100);
    expect(second.children).toHaveLength(20);
    expect(first.children[0]).toEqual({ type: "paragraph", paragraph: { rich_text: [chunk("Line 1")] } });
    expect(first.children[99]).toEqual({ type: "paragraph", paragraph: { rich_text: [chunk("Line 100")] } });
    expect(second.children[0]).toEqual({ type: "paragraph", paragraph: { rich_text: [chunk("Line 101")] } });

    // A short text goes in one batch, and the page is read once, after the append.
    const short = await connectorWith(NOTION_TOKEN, (call) => {
      const url = new URL(call.url);
      if (call.method === "PATCH") return jsonResponse({ object: "list", results: [], has_more: false, next_cursor: null });
      return jsonResponse(PAGE_ROW);
    });
    await short.connector.appendBlocks({ pageId: PAGE_ID, text: "One line." });
    expect(short.calls.filter((call) => call.method === "PATCH")).toHaveLength(1);
    expect(short.calls.filter((call) => call.method === "GET")).toHaveLength(1);
  });

  test("creates a page under another one, with a title, and appends the blocks of its text", async () => {
    const { connector, calls } = connectorWith(NOTION_TOKEN, (call) => {
      const url = new URL(call.url);
      if (call.method === "POST" && url.pathname === "/v1/pages") return jsonResponse(PAGE_ROW);
      if (call.method === "PATCH" && url.pathname === `/v1/blocks/${PAGE_ID}/children`) {
        return jsonResponse({ object: "list", results: [], has_more: false, next_cursor: null });
      }
      return jsonResponse({ message: "no" }, 404);
    });

    const page = await connector.createPage({ parentPageId: PARENT_ID, title: "New page", text: "Body text." });
    expect(page.id).toBe(PAGE_ID);
    expect(page.title).toBe("Meeting notes");
    expect(calls[0]!.method).toBe("POST");
    expect(calls[0]!.url).toBe("https://api.notion.com/v1/pages");
    expect(calls[0]!.body).toEqual({
      parent: { page_id: PARENT_ID },
      properties: { title: { title: [chunk("New page")] } },
    });
    const append = calls[1]!;
    expect(append.method).toBe("PATCH");
    expect(append.url).toBe(`https://api.notion.com/v1/blocks/${PAGE_ID}/children?page_size=100`);
    expect(append.body).toEqual({ children: [{ type: "paragraph", paragraph: { rich_text: [chunk("Body text.")] } }] });
  });

  test("refuses an identifier that is not a UUID before any request", async () => {
    const { connector, calls } = connectorWith(NOTION_TOKEN, () => jsonResponse({ message: "should not be reached" }));
    await expect(connector.readPage("not-a-uuid")).rejects.toThrow("A Notion identifier is written as a UUID");
    await expect(connector.readPage("../../secrets")).rejects.toThrow();
    await expect(connector.appendBlocks({ pageId: "", text: "x" })).rejects.toThrow();
    await expect(connector.createPage({ parentPageId: "999999", title: "x" })).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });

  test("refuses everything before any request when no token is there", async () => {
    const { connector, calls } = connectorWith(null, () => jsonResponse({ message: "should not be reached" }));
    expect(await connector.status()).toEqual({ configured: false, connected: false, botName: null, lastError: null });
    await expect(connector.search()).rejects.toThrow("Notion is not configured");
    await expect(connector.readPage(PAGE_ID)).rejects.toThrow("Notion is not configured");
    await expect(connector.appendBlocks({ pageId: PAGE_ID, text: "x" })).rejects.toThrow("Notion is not configured");
    await expect(connector.createPage({ parentPageId: PARENT_ID, title: "x" })).rejects.toThrow("Notion is not configured");
    expect(calls).toHaveLength(0);
  });
});
