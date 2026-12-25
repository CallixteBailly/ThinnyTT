import { expect, test } from "bun:test";
import { createWebTools, htmlToText, isPrivateWebHost, parseLiteResults } from "../src/thinny-agent/tools/web";
import type { AgentToolContext } from "../src/thinny-agent/types";

const ctx = (): AgentToolContext => ({
  cwd: "/tmp",
  signal: new AbortController().signal,
  readFiles: new Set<string>(),
  home: "/tmp",
});

const fetchOf = (body: string, status = 200) => async () => ({
  ok: status < 400,
  status,
  text: async () => body,
});

test("the words of a page keep the text and lose the scripts and the tags", () => {
  const page =
    "<html><head><style>p{color:red}</style><script>bad()</script></head>" +
    "<body><h1>Title</h1><p>First &amp; second.</p><script>bad2()</script></body></html>";
  const text = htmlToText(page);
  expect(text).toContain("Title");
  expect(text).toContain("First & second.");
  expect(text).not.toContain("bad()");
  expect(text).not.toContain("<p>");
});

test("a private host is refused, a public one is not", () => {
  expect(isPrivateWebHost("localhost"), "localhost").toBe(true);
  expect(isPrivateWebHost("127.0.1.1"), "127.x").toBe(true);
  expect(isPrivateWebHost("192.168.1.4"), "192.168").toBe(true);
  expect(isPrivateWebHost("10.0.0.2"), "10.x").toBe(true);
  expect(isPrivateWebHost("172.16.0.9"), "172.16").toBe(true);
  expect(isPrivateWebHost("169.254.3.3"), "169.254").toBe(true);
  expect(isPrivateWebHost("[::1]"), "ipv6 loopback").toBe(true);
  expect(isPrivateWebHost("thinnytt.local"), ".local").toBe(true);
  expect(isPrivateWebHost("example.com"), "public domain").toBe(false);
  expect(isPrivateWebHost("8.8.8.8"), "public ip").toBe(false);
});

test("web_fetch reads a page through the given fetcher", async () => {
  const [fetchTool] = createWebTools({ fetchImpl: fetchOf("<html><body><p>Hello page.</p></body></html>") });
  const result = await fetchTool!.run({ url: "https://example.com/guide" }, ctx());
  expect(result.ok).toBe(true);
  expect(result.output).toContain("Hello page.");
  expect(fetchTool!.decide({}, ctx()).decision).toBe("run");
});

test("web_fetch refuses a private address, a bad scheme and a malformed address", async () => {
  const [fetchTool] = createWebTools({ fetchImpl: fetchOf("nope") });
  const local = await fetchTool!.run({ url: "http://localhost:5173/" }, ctx());
  expect(local.ok).toBe(false);
  const scheme = await fetchTool!.run({ url: "file:///etc/passwd" }, ctx());
  expect(scheme.ok).toBe(false);
  const bad = await fetchTool!.run({ url: "not an address" }, ctx());
  expect(bad.ok).toBe(false);
});

test("web_search reads the results of the lite page", async () => {
  const lite =
    '<table><tr><td><a class="result-link" href="https://docs.example.com/a">Docs A</a></td></tr>' +
    '<tr><td class="result-snippet">The first snippet.</td></tr>' +
    '<tr><td><a class="result-link" href="https://docs.example.com/b">Docs B</a></td></tr></table>';
  const tools = createWebTools({ fetchImpl: fetchOf(lite) });
  const search = tools[1]!;
  const result = await search.run({ query: "cloudflare workers docs" }, ctx());
  expect(result.ok).toBe(true);
  expect(result.output).toContain("Docs A");
  expect(result.output).toContain("https://docs.example.com/a");
  expect(result.output).toContain("The first snippet.");
});

test("parseLiteResults keeps nothing when the page says nothing", () => {
  expect(parseLiteResults("<html><body>No results.</body></html>")).toEqual([]);
});
