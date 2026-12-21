import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SessionMessage, SessionRecord, SubagentSummary } from "@thinnytt/shared";
import { SessionPage } from "../src/components/SessionPage";
import { SubagentsStrip } from "../src/components/session/SubagentsStrip";
import { LangProvider } from "../src/i18n";

// The page of a session shows its subagents: the strip under the head, the line that says of
// which session it is a subagent, and the link on the card of the call that launched one.
// Rendered once, without a browser: the wires of a click are read in the source, the way the
// motion test reads them.

const uiRoot = new URL("..", import.meta.url).pathname;
const read = (relative: string) => readFileSync(join(uiRoot, relative), "utf8");
const stripSource = read("src/components/session/SubagentsStrip.tsx");
const pageSource = read("src/components/SessionPage.tsx");
const toolCardSource = read("src/components/chat/ToolCard.tsx");

function render(lang: "fr" | "en", element: ReactElement): string {
  return renderToStaticMarkup(createElement(LangProvider, { lang }, element));
}

const noop = () => undefined;

const session: SessionRecord = {
  id: "s1",
  projectId: null,
  projectName: "ThinnyTT",
  agentType: "claude",
  nativeSessionId: null,
  cwd: "/tmp",
  worktreePath: null,
  title: "Piloter la correction",
  titleSource: "owner",
  status: "completed",
  origin: "managed",
  lastSummary: "",
  missionId: null,
  closedAt: null,
  archivedAt: null,
  createdAt: "2026-12-05T09:00:00.000Z",
  updatedAt: "2026-12-05T09:10:00.000Z",
};

function props(overrides: Partial<Parameters<typeof SessionPage>[0]> = {}) {
  return {
    session: session as Parameters<typeof SessionPage>[0]["session"],
    messages: [
      msg("m1", "user", "Corrige le login"),
      msg("m2", "assistant", "Je regarde."),
    ],
    approvals: [],
    diff: "",
    streamingText: "",
    onCancelSession: noop,
    onRetrySession: noop,
    onCloseSession: noop,
    onReopenSession: noop,
    onArchiveSession: noop,
    onResolveApproval: noop,
    ...overrides,
  };
}

function msg(id: string, role: "user" | "assistant", content: string): SessionMessage {
  return { id, sessionId: "s1", role, kind: "text", content, createdAt: "2026-12-05T09:00:10.000Z" };
}

function sub(id: string, overrides: Partial<SubagentSummary> = {}): SubagentSummary {
  return {
    id,
    title: `Chercher les appels ${id}`,
    status: "completed",
    agentType: "claude",
    subagentType: "general-purpose",
    subagentTask: null,
    createdAt: "2026-12-05T09:01:00.000Z",
    updatedAt: "2026-12-05T09:04:00.000Z",
    costUsd: 0.12,
    lastTurnMs: 180000,
    lastSummary: "",
    ...overrides,
  };
}

function call(id: string, childSessionId?: string | null): SessionMessage {
  return {
    id,
    sessionId: "s1",
    role: "assistant",
    kind: "tool_call",
    content: "",
    toolName: "Agent",
    toolInput: '{"description":"Cherche les appels de réseau"}',
    createdAt: "2026-12-05T09:02:00.000Z",
    childSessionId,
  };
}

const pictograph = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;
const EM_DASH = String.fromCharCode(0x2014);
const CURLY_APOSTROPHE = String.fromCharCode(0x2019);

describe("the strip of the subagents of a session", () => {
  test("a mother lists its subagents from the oldest to the newest, each with its type and its state", () => {
    const subs = [
      sub("a"),
      sub("b", { title: "Lire les journaux", subagentType: null, createdAt: "2026-12-05T09:02:00.000Z" }),
      sub("t", { title: "  ", subagentType: "Explore" }),
    ];
    const html = render("fr", createElement(SubagentsStrip, { subagents: subs, onOpen: noop }));
    expect(html).toContain("Sous-agents · 3");
    // One row per subagent, in the order the daemon answers (the oldest first).
    expect(html.indexOf("Chercher les appels a")).toBeGreaterThan(-1);
    expect(html.indexOf("Chercher les appels a")).toBeLessThan(html.indexOf("Lire les journaux"));
    expect(html).toContain(">Chercher les appels a</button>");
    // The type rides in the mono chip, named for what it holds; a row without one has none.
    expect(html).toContain('title="Définition">general-purpose</code>');
    expect(html.match(/<code class="is-code"/g)).toHaveLength(2);
    // The state word and its mark, as the journal paints them.
    expect(html.match(/class="dot dot-completed"/g)).toHaveLength(3);
    expect(html).toMatch(/t-completed">Terminé<\/span>/);
    // A subagent without a title keeps a plain word.
    expect(html).toContain(">Sous-agent</button>");
    // The time of the row is its start through the clock of the console, then its duration.
    expect(html).toMatch(/class="subagent-time">\d{2}:\d{2} · 3 min 00<\/span>/);
    // The title of a row opens the session it names.
    expect(stripSource).toMatch(/className="subagent-title" onClick=\{\(\) => onOpen\(sub\.id\)\}/);
  });

  test("the line counts those at work and those in failure", () => {
    const subs = [sub("r", { status: "running" }), sub("f", { status: "error" })];
    const html = render("fr", createElement(SubagentsStrip, { subagents: subs, onOpen: noop }));
    expect(html).toContain("Sous-agents · 2");
    expect(html).toContain("1 en cours");
    expect(html).toContain("1 en échec");
    expect(html).toMatch(/class="dot dot-running"/);
    expect(html).toMatch(/class="dot dot-error"/);
    const en = render("en", createElement(SubagentsStrip, { subagents: subs, onOpen: noop }));
    expect(en).toContain("Subagents · 2");
    expect(en).toContain("1 running");
    expect(en).toContain("1 failed");
    // No one at work or in failure: no count beside the total.
    const quiet = render("fr", createElement(SubagentsStrip, { subagents: [sub("a")], onOpen: noop }));
    expect(quiet).toContain("Sous-agents · 1");
    expect(quiet).not.toContain("en cours");
  });

  test("a session without subagent shows no strip", () => {
    const html = render("fr", createElement(SessionPage, props({ subagents: [] })));
    expect(html).not.toContain('class="subagents"');
    expect(html).not.toContain("subagent-row");
  });

  test("the page of a subagent says whose it is and opens its mother", () => {
    const html = render(
      "fr",
      createElement(SessionPage, props({ parent: { id: "m", title: "Fix the login" }, onOpenSession: noop }))
    );
    expect(html).toContain('class="session-parent">Sous-agent de <button');
    expect(html).toContain(">Fix the login</button>");
    expect(pageSource).toMatch(/onClick=\{\(\) => onOpenSession\(parent\.id\)\}/);
    // No mother, no line.
    const alone = render("fr", createElement(SessionPage, props()));
    expect(alone).not.toContain("session-parent");
  });

  test("the card of the call that launched a subagent offers to open it, and keeps the card folded", () => {
    const messages = [msg("m1", "user", "Corrige le login"), call("t1", "c1")];
    const html = render("fr", createElement(SessionPage, props({ messages, onOpenSession: noop })));
    expect(html).toContain('class="btn btn-sm tool-child"');
    expect(html).toContain(">Ouvrir</button>");
    expect(html.indexOf("tool-row-end")).toBeLessThan(html.indexOf("tool-child"));
    // The button swallows the click before the summary sees it, then opens the child session.
    expect(toolCardSource).toMatch(
      /onClick=\{\(event\) => \{\s*event\.preventDefault\(\);\s*event\.stopPropagation\(\);\s*onOpenSession\(childSessionId\);\s*\}\}/
    );
  });

  test("a card without a known child has no button", () => {
    const messages = [msg("m1", "user", "Corrige le login"), call("t1")];
    const html = render("fr", createElement(SessionPage, props({ messages, onOpenSession: noop })));
    expect(html).not.toContain("tool-child");
  });

  test("the same words in English", () => {
    const subs = [sub("r", { status: "running" }), sub("f", { status: "error" })];
    const strip = render("en", createElement(SubagentsStrip, { subagents: subs, onOpen: noop }));
    expect(strip).toContain("Subagents · 2");
    expect(strip).toContain("1 running");
    expect(strip).toContain("1 failed");
    const untitled = render("en", createElement(SubagentsStrip, { subagents: [sub("t", { title: "" })], onOpen: noop }));
    expect(untitled).toContain(">Subagent</button>");
    const messages = [msg("m1", "user", "Corrige le login"), call("t1", "c1")];
    const page = render(
      "en",
      createElement(SessionPage, props({ messages, parent: { id: "m", title: "Fix the login" }, onOpenSession: noop }))
    );
    expect(page).toContain('class="session-parent">Subagent of <button');
    expect(page).toContain(">Fix the login</button>");
    expect(page).toContain(">Open</button>");
  });

  test("the strip keeps the words plain: no pictograph, no em dash, no curly apostrophe", () => {
    const messages = [msg("m1", "user", "Corrige le login"), call("t1", "c1")];
    for (const lang of ["fr", "en"] as const) {
      const html = render(
        lang,
        createElement(
          SessionPage,
          props({
            messages,
            subagents: [sub("a"), sub("r", { status: "running" })],
            parent: { id: "m", title: "Fix the login" },
            onOpenSession: noop,
          })
        )
      );
      expect(html).not.toMatch(pictograph);
      expect(html).not.toContain(EM_DASH);
      expect(html).not.toContain(CURLY_APOSTROPHE);
    }
  });
});
