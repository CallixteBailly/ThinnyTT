/**
 * The two tools of the web for the built-in agent: read a page, search the
 * web. Read-only by construction: `decide` says run alone, nothing is
 * written, no shell, no file. The fetcher is given at the factory so the
 * tests never touch the network, and the reads never take a private
 * address.
 */
import type { AgentTool, AgentToolContext, AgentToolDecision, AgentToolResult } from "../types";

/** What a fetch returns, as far as the tools read it: status and text. */
export type WebFetchImpl = (
  url: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;

/** The most characters of a page that reach the model. */
const PAGE_MAX_CHARS = 20_000;
/** A page takes no longer than this to answer. */
const FETCH_TIMEOUT_MS = 15_000;
/** The most results a search gives back. */
const SEARCH_MAX_RESULTS = 8;
/** The words of a search query: no longer than this. */
const QUERY_MAX_CHARS = 400;
/** The header the reads carry: a program of ThinnyTT, not a browser. */
const USER_AGENT = "ThinnyTT-Agent/1.0 (built-in coding agent)";

/** True when the host of a URL is this machine or a private network: the agent reads no such address. */
export function isPrivateWebHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) return true;
  if (host.startsWith("[") && host.endsWith("]")) {
    const inside = host.slice(1, -1);
    return inside.startsWith("::1") || inside.startsWith("fe80") || inside.startsWith("fc") || inside.startsWith("fd");
  }
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!v4) return false;
  const [a, b] = [Number(v4[1]), Number(v4[2])];
  if (a === 127 || a === 10 || a === 0) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 169 && b === 254) return true;
  return false;
}

/** The words of a page, as the model reads them: no script, no tag, no doubled space. */
export function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** One result of a search, as the tool gives it to the model. */
export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
}

/** Reads the results out of the page of DuckDuckGo Lite. Best effort: an unreadable page gives []. */
export function parseLiteResults(html: string): WebSearchResult[] {
  const results: WebSearchResult[] = [];
  const links = html.matchAll(/<a[^>]*class="result-link"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g);
  for (const link of links) {
    const url = link[1] ?? "";
    const title = htmlToText(link[2] ?? "");
    results.push({ title, url, snippet: "" });
    if (results.length >= SEARCH_MAX_RESULTS) break;
  }
  const snippets = [...html.matchAll(/<td[^>]*class="result-snippet"[^>]*>([\s\S]*?)<\/td>/g)].map((m) => htmlToText(m[1] ?? ""));
  results.forEach((result, i) => {
    result.snippet = snippets[i] ?? "";
  });
  return results.filter((result) => result.title && result.url);
}

/** The options of the factory: the fetcher, so the tests give a double. */
export interface WebToolsOptions {
  fetchImpl?: WebFetchImpl;
}

function runFetch(fetchImpl: WebFetchImpl, url: string, ctx: AgentToolContext): Promise<string> {
  const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  const signal = "any" in AbortSignal ? AbortSignal.any([ctx.signal, timeout]) : timeout;
  return fetchImpl(url, { headers: { "user-agent": USER_AGENT }, signal }).then(async (reply) => {
    const body = await reply.text();
    if (reply.status >= 400) {
      throw new Error("the page answered " + reply.status);
    }
    return body.length > 2 * PAGE_MAX_CHARS ? body.slice(0, 2 * PAGE_MAX_CHARS) : body;
  });
}

/** The two tools of the web, on the same factory so one fetcher serves the tests. */
export function createWebTools(options: WebToolsOptions = {}): AgentTool[] {
  const fetchImpl = options.fetchImpl ?? (globalThis.fetch as unknown as WebFetchImpl);
  const readPage: AgentTool = {
    name: "web_fetch",
    description:
      "Read a public web page as text (no script, no tag). The address must be http or https and " +
      "public: this machine and the private networks are refused.",
    parameters: {
      type: "object",
      properties: { url: { type: "string", description: "The page to read, as an http or https address." } },
      required: ["url"],
    },
    decide: (): AgentToolDecision => ({ decision: "run", reason: "A read of the web: nothing is written." }),
    run: async (args: Record<string, unknown>, ctx: AgentToolContext): Promise<AgentToolResult> => {
      const raw = typeof args.url === "string" ? args.url.trim() : "";
      if (!raw) return { ok: false, output: "Give the address of the page to read.", summary: "No address given." };
      let url: URL;
      try {
        url = new URL(raw);
      } catch {
        return { ok: false, output: "That is not an address the tool can read.", summary: "Bad address." };
      }
      if (url.protocol !== "http:" && url.protocol !== "https:") {
        return { ok: false, output: "Only http and https addresses are read.", summary: "Bad scheme." };
      }
      if (isPrivateWebHost(url.hostname)) {
        return { ok: false, output: "That address is this machine or a private network: the tool refuses it.", summary: "Private address refused." };
      }
      try {
        const body = await runFetch(fetchImpl, url.toString(), ctx);
        const looksHtml = /<\/?(html|body|div|p)\b/i.test(body.slice(0, 2000));
        const text = looksHtml ? htmlToText(body) : body;
        const kept = Array.from(text).slice(0, PAGE_MAX_CHARS).join("");
        return { ok: true, output: kept, summary: "Read " + url.host + " (" + kept.length + " chars)" };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { ok: false, output: "The page was not read: " + message, summary: "The read failed." };
      }
    },
  };
  const search: AgentTool = {
    name: "web_search",
    description:
      "Search the public web for words, best effort, and get the titles, addresses and snippets of " +
      "the first results. Read the pages that matter with web_fetch.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "The words to search for." },
        max_results: { type: "number", description: "At most " + SEARCH_MAX_RESULTS + ", 5 by default." },
      },
      required: ["query"],
    },
    decide: (): AgentToolDecision => ({ decision: "run", reason: "A search of the web: nothing is written." }),
    run: async (args: Record<string, unknown>, ctx: AgentToolContext): Promise<AgentToolResult> => {
      const query = typeof args.query === "string" ? args.query.trim().slice(0, QUERY_MAX_CHARS) : "";
      if (!query) return { ok: false, output: "Give the words to search for.", summary: "No query given." };
      const wanted = typeof args.max_results === "number" && args.max_results >= 1 ? Math.min(Math.round(args.max_results), SEARCH_MAX_RESULTS) : 5;
      const target = "https://lite.duckduckgo.com/lite/?q=" + encodeURIComponent(query);
      try {
        const body = await runFetch(fetchImpl, target, ctx);
        const results = parseLiteResults(body).slice(0, wanted);
        if (results.length === 0) {
          return { ok: true, output: "No result came back for those words.", summary: "No result." };
        }
        const lines = results.map((r, i) => (i + 1) + ". " + r.title + "\n   " + r.url + (r.snippet ? "\n   " + r.snippet : ""));
        return { ok: true, output: lines.join("\n"), summary: results.length + " results for the search." };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { ok: false, output: "The search failed: " + message, summary: "The search failed." };
      }
    },
  };
  return [readPage, search];
}
