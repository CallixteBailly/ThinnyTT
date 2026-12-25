import { describe, expect, test } from "bun:test";
import type { SessionMessage } from "@thinnytt/shared";
import { splitThinkingSections, tokenizeFileLinks } from "../src/components/chat/fileLinks";
import { baseName, describeTool, formatToolInput } from "../src/components/chat/toolPresentation";
import { buildTranscript, errorText, formatDuration, lastHeardAt, turnText, type TranscriptTurn } from "../src/components/chat/transcript";
import { tr } from "../src/i18n";

describe("File path detection in agent text", () => {
  test("links paths that have a folder and an extension", () => {
    expect(tokenizeFileLinks("voir packages/ui/src/App.tsx puis scripts/build-app.sh")).toEqual([
      { type: "text", value: "voir " },
      { type: "file", value: "packages/ui/src/App.tsx" },
      { type: "text", value: " puis " },
      { type: "file", value: "scripts/build-app.sh" },
    ]);
    expect(tokenizeFileLinks("~/Library/Preferences/x.plist")[0]).toEqual({ type: "file", value: "~/Library/Preferences/x.plist" });
    expect(tokenizeFileLinks("macos/ThinnyCUA/main.m")[0]).toEqual({ type: "file", value: "macos/ThinnyCUA/main.m" });
    expect(tokenizeFileLinks("src/index.d.ts")[0]).toEqual({ type: "file", value: "src/index.d.ts" });
  });

  test("leaves bare words, folders and URLs alone", () => {
    expect(tokenizeFileLinks("node.js et v1.2 ne sont pas des chemins")).toEqual([
      { type: "text", value: "node.js et v1.2 ne sont pas des chemins" },
    ]);
    expect(tokenizeFileLinks("dossier packages/ui/src")).toEqual([{ type: "text", value: "dossier packages/ui/src" }]);
    expect(tokenizeFileLinks("voir https://example.com/a/b.ts et example.com/a/b.ts")).toEqual([
      { type: "text", value: "voir https://example.com/a/b.ts et example.com/a/b.ts" },
    ]);
  });

  test("keeps sentence punctuation out of the link", () => {
    expect(tokenizeFileLinks("(voir src/a.ts), puis src/b.tsx.")).toEqual([
      { type: "text", value: "(voir " },
      { type: "file", value: "src/a.ts" },
      { type: "text", value: "), puis " },
      { type: "file", value: "src/b.tsx" },
      { type: "text", value: "." },
    ]);
  });

  test("links absolute paths, as printed by agents and tool outputs", () => {
    expect(
      tokenizeFileLinks("/Users/x/Projects/app/packages/ui/src/components/chat/ChatActions.tsx\n/tmp/b.md")
    ).toEqual([
      { type: "file", value: "/Users/x/Projects/app/packages/ui/src/components/chat/ChatActions.tsx" },
      { type: "text", value: "\n" },
      { type: "file", value: "/tmp/b.md" },
    ]);
    // Hidden folders are paths, a route with a parameter is not a file.
    expect(tokenizeFileLinks("/Users/x/.config/app/settings.json")[0]).toEqual({
      type: "file",
      value: "/Users/x/.config/app/settings.json",
    });
    expect(tokenizeFileLinks("POST /api/sessions/:id/reveal")).toEqual([
      { type: "text", value: "POST /api/sessions/:id/reveal" },
    ]);
  });

  test("splits inlined reasoning from the answer", () => {
    expect(splitThinkingSections("<think>Regardons.</think>Voici **la réponse**.")).toEqual([
      { type: "thinking", text: "Regardons." },
      { type: "text", text: "Voici **la réponse**." },
    ]);
    // Unclosed tag: reasoning is still streaming
    expect(splitThinkingSections("Avant.<thinking>En cours")).toEqual([
      { type: "text", text: "Avant." },
      { type: "thinking", text: "En cours" },
    ]);
    expect(splitThinkingSections("Texte simple.")).toEqual([{ type: "text", text: "Texte simple." }]);
  });
});

describe("Tool call presentation", () => {
  test("classifies common agent tools and picks a subject", () => {
    expect(describeTool("Read", '{"file_path":"/abs/src/config.ts"}')).toMatchObject({
      category: "read",
      subject: "config.ts",
      files: [],
    });
    expect(describeTool("Edit", '{"file_path":"src/app.tsx","old_string":"a","new_string":"b"}', ["src/app.tsx"])).toMatchObject({
      category: "edit",
      subject: "app.tsx",
      files: ["src/app.tsx"],
    });
    expect(describeTool("Bash", '{"command":"npm test","description":"Run tests"}')).toMatchObject({
      category: "shell",
      subject: "npm test",
    });
    expect(describeTool("Grep", '{"pattern":"TODO","path":"src"}')).toMatchObject({ category: "search", subject: "TODO" });
    expect(describeTool("WebFetch", '{"url":"https://example.com"}')).toMatchObject({ category: "web", subject: "https://example.com" });
    expect(describeTool("Task", '{"subagent_type":"Explore","description":"review the auth flow"}')).toMatchObject({
      category: "agent",
      subject: "Explore",
      agentName: "Explore",
    });
    expect(describeTool("mcp__github__create_issue", '{"title":"Bug"}').name).toBe("mcp:github/create_issue");
    // Hermes style: one tool, the verb decides between read and write
    expect(describeTool("str_replace_editor", '{"command":"view","path":"lib/a.py"}').category).toBe("read");
    expect(describeTool("str_replace_editor", '{"command":"create","path":"lib/a.py"}').category).toBe("write");
    expect(describeTool("Skill", '{"skill":"humanizer"}').subject).toBe("humanizer");
    // The call is announced before its arguments stream in: no raw tool name for an agent.
    expect(describeTool("Agent", null)).toMatchObject({ category: "agent", subject: "", agentName: null });
    expect(describeTool("Agent", '{"subagent_type":"Explore","description":"Lister fichiers composants chat","prompt":"..."}')).toMatchObject({
      category: "agent",
      subject: "Explore",
      agentName: "Explore",
    });
  });

  test("shows the Computer Use tools of the agents as computer cards", () => {
    // The MCP server of the daemon names them mcp__thinnytt__computer_*; the assistant uses the bare names.
    expect(describeTool("mcp__thinnytt__computer_click_element", '{"app":"Outlook","query":"Send"}')).toMatchObject({
      category: "computer",
      name: "mcp:thinnytt/computer_click_element",
      subject: "Send",
    });
    expect(describeTool("mcp__thinnytt__computer_click", '{"x":120,"y":340}')).toMatchObject({
      category: "computer",
      subject: "120, 340",
    });
    expect(describeTool("mcp__thinnytt__computer_type", '{"text":"Rennes"}').subject).toBe("Rennes");
    // Opening a page is a web action, whoever calls it.
    expect(describeTool("mcp__thinnytt__computer_open_url", '{"url":"https://example.com"}')).toMatchObject({
      category: "web",
      subject: "https://example.com",
    });
    for (const tool of ["status", "list_apps", "list_windows", "read_ui", "screenshot", "open_app", "key", "scroll", "batch"]) {
      expect(describeTool(`mcp__thinnytt__computer_${tool}`, "{}").category).toBe("computer");
    }
  });

  test("classifies a call that arrives without a tool name from the shape of its arguments", () => {
    // ZCode over ACP reports "tool" with rawInput only.
    expect(describeTool("tool", '{"file_path":"/abs/project/package.json"}')).toMatchObject({
      category: "read",
      subject: "package.json",
    });
    expect(describeTool("tool", '{"command":"ls -la src 2>&1","description":"Check the folder"}')).toMatchObject({
      category: "shell",
      subject: "ls -la src 2>&1",
    });
    expect(describeTool("tool", '{"path":"a.ts","content":"x"}').category).toBe("write");
    expect(describeTool("tool", '{"file_path":"a.ts","old_string":"a","new_string":"b"}').category).toBe("edit");
    expect(describeTool("tool", '{"pattern":"x","path":"."}').category).toBe("search");
    expect(describeTool("tool", '{"url":"https://example.com"}').category).toBe("web");
    expect(describeTool("tool", '{"subagent_type":"Explore","prompt":"go"}').category).toBe("agent");
    expect(describeTool("tool", null)).toMatchObject({ category: "other", subject: "" });
    // A known tool name always wins over the shape of its arguments.
    expect(describeTool("TodoWrite", '{"command":"x"}').category).toBe("todo");
  });

  test("falls back gracefully on missing or unparsable input", () => {
    expect(describeTool(null, null)).toMatchObject({ category: "other", subject: "", files: [] });
    expect(describeTool("Read", "not json")).toMatchObject({ category: "read", subject: "Read" });
    expect(baseName("/a/b/c.ts")).toBe("c.ts");
    expect(formatToolInput({ a: 1 }, null)).toBe('{\n  "a": 1\n}');
    expect(formatToolInput(null, "  raw text ")).toBe("raw text");
    expect(formatToolInput(null, "   ")).toBeNull();
  });
});

function msg(id: string, role: SessionMessage["role"], content: string, extra: Partial<SessionMessage> = {}): SessionMessage {
  return { id, sessionId: "s1", role, content, createdAt: `2026-12-02T10:00:${id.padStart(2, "0")}Z`, ...extra };
}

/** Shape of a turn, without ids: "user", or "agent" with its part types and call counts. */
function shape(turn: TranscriptTurn): string {
  if (turn.type !== "agent") return turn.type;
  return `agent[${turn.parts.map((part) => (part.type === "tools" ? `toolsx${part.calls.length}` : part.type)).join(",")}]`;
}

describe("Transcript turns", () => {
  test("groups a session into user turns and agent turns that keep the agent's order", () => {
    const turns = buildTranscript([
      msg("1", "user", "Corrige le test"),
      msg("2", "assistant", "Je regarde le fichier", { kind: "thinking", durationMs: 3200 }),
      msg("3", "assistant", "", { kind: "tool_call", toolName: "Read", toolStatus: "success", toolCallId: "t1", durationMs: 120 }),
      msg("4", "assistant", "", { kind: "tool_call", toolName: "Edit", toolStatus: "success", toolCallId: "t2" }),
      msg("5", "assistant", "Deuxième reflexion", { kind: "thinking" }),
      msg("6", "assistant", "", { kind: "tool_call", toolName: "Bash", toolStatus: "failed", toolCallId: "t3" }),
      msg("7", "assistant", "Voici la réponse"),
      msg("8", "user", "Merci"),
      msg("9", "assistant", "Rien à signaler."),
    ]);
    expect(turns.map(shape)).toEqual([
      "user",
      "agent[reasoning,toolsx2,reasoning,toolsx1,text]",
      "user",
      "agent[text]",
    ]);
    const reasoning = (turns[1] as Extract<TranscriptTurn, { type: "agent" }>).parts[0];
    expect(reasoning).toMatchObject({ type: "reasoning", durationMs: 3200 });
    // A reasoning block without a measured length is still a reasoning block.
    expect((turns[1] as Extract<TranscriptTurn, { type: "agent" }>).parts[2]).toMatchObject({ type: "reasoning", durationMs: null });
    expect(turnText(turns[1] as Extract<TranscriptTurn, { type: "agent" }>)).toBe("Voici la réponse");
  });

  test("keeps a failure inside the turn it ended and notes where they happened", () => {
    const turns = buildTranscript([
      msg("1", "system", "Session créée"),
      msg("2", "user", "Lance les tests"),
      msg("3", "assistant", "", { kind: "tool_call", toolName: "Bash", toolStatus: "failed", toolCallId: "t1" }),
      msg("4", "assistant", "npm exited with code 1", { kind: "error" }),
      msg("5", "user", "Réessaie"),
      msg("6", "system", "Error: Claude exited with code 1"),
      msg("7", "user", "Bonjour"),
      // The daemon stores a failed turn as a system row carrying the error kind.
      msg("8", "system", "ACP agent command is not configured", { kind: "error" }),
    ]);
    expect(turns.map(shape)).toEqual(["note", "user", "agent[toolsx1,error]", "user", "agent[error]", "user", "agent[error]"]);
    const last = turns[4] as Extract<TranscriptTurn, { type: "agent" }>;
    // The legacy prefix does not show twice next to the error styling.
    expect(last.parts[0]).toMatchObject({ type: "error", text: "Claude exited with code 1" });
    const typed = turns[6] as Extract<TranscriptTurn, { type: "agent" }>;
    expect(typed.parts[0]).toMatchObject({ type: "error", text: "ACP agent command is not configured" });
    const first = turns[0] as Extract<TranscriptTurn, { type: "note" }>;
    expect(first.text).toBe("Session créée");
  });

  test("keeps an error whole unless it starts with the plain legacy prefix", () => {
    expect(errorText("Error: Claude exited with code 1")).toBe("Claude exited with code 1");
    expect(errorText("Unexpected error: no socket")).toBe("no socket");
    // A sentence that begins with these words is a message, not a prefix: it was cut in two.
    expect(errorText("Turn timed out after 10 min and was cancelled. Use Retry to run it again.")).toBe(
      "Turn timed out after 10 min and was cancelled. Use Retry to run it again.",
    );
    expect(errorText("errors found in the configuration file")).toBe("errors found in the configuration file");
  });

  test("appends what the running turn is streaming after the stored messages", () => {
    const stored = [msg("1", "user", "Résume"), msg("2", "assistant", "Partie un.")];
    let turns = buildTranscript(stored, { thinking: "Je cherche." });
    expect(turns.map(shape)).toEqual(["user", "agent[text,reasoning]"]);
    expect((turns[1] as Extract<TranscriptTurn, { type: "agent" }>).parts[1]).toMatchObject({ live: true, text: "Je cherche." });

    // Nothing stored yet for the new turn: the stream opens it.
    turns = buildTranscript([msg("1", "user", "Résume")], { thinking: "Je cherche.\n", text: "D'abord" });
    expect(turns.map(shape)).toEqual(["user", "agent[reasoning,text]"]);
    const parts = (turns[1] as Extract<TranscriptTurn, { type: "agent" }>).parts;
    expect(parts[0]).toMatchObject({ type: "reasoning", text: "Je cherche." });
    expect(parts[1]).toMatchObject({ type: "text", text: "D'abord", streaming: true });

    // Whitespace only is not content.
    expect(buildTranscript(stored, { text: "  " }).map(shape)).toEqual(["user", "agent[text]"]);
    // While the agent runs, its turn exists before the first content so the thread can show it is working.
    expect(buildTranscript([msg("1", "user", "Résume")], { running: true }).map(shape)).toEqual(["user", "agent[]"]);
    expect(buildTranscript(stored, { running: true }).map(shape)).toEqual(["user", "agent[text]"]);
  });

  test("dates the last thing written before a turn, even before the empty turn of an agent at work", () => {
    const stored = [msg("1", "user", "Résume"), msg("2", "assistant", "Partie un."), msg("3", "user", "Continue")];
    // The turn a running session opens before its first content carries no date of its own: the count
    // starts from the last entry before it, here the order.
    const working = buildTranscript(stored, { running: true });
    expect(working.map(shape)).toEqual(["user", "agent[text]", "user", "agent[]"]);
    expect(lastHeardAt(working, 3)).toBe("2026-12-02T10:00:03Z");
    // A stored turn still open when the session runs keeps the time of its last entry: the stream of
    // the running turn carries no date and must not erase it.
    const open = buildTranscript([msg("1", "user", "Résume"), msg("2", "assistant", "Partie un.")], { running: true });
    expect(open.map(shape)).toEqual(["user", "agent[text]"]);
    expect(lastHeardAt(open, 1)).toBe("2026-12-02T10:00:02Z");
    // A stored turn is heard from at its own last entry.
    expect(lastHeardAt(buildTranscript(stored), 1)).toBe("2026-12-02T10:00:02Z");
    // A session that begins counts from its order.
    expect(lastHeardAt(buildTranscript([msg("1", "user", "Résume")], { running: true }), 1)).toBe("2026-12-02T10:00:01Z");
    // Nothing written yet: nothing to count from.
    expect(lastHeardAt(buildTranscript([], { running: true }), 0)).toBeNull();
  });

  test("formats a measured duration in both languages", () => {
    expect(formatDuration(0, "fr", tr.bind(null, "fr"))).toBe("<1 s");
    // Under ten seconds a tenth shows, above it only whole seconds.
    expect(formatDuration(4200, "fr", tr.bind(null, "fr"))).toBe("4,2 s");
    expect(formatDuration(4200, "en", tr.bind(null, "en"))).toBe("4.2s");
    expect(formatDuration(14_200, "fr", tr.bind(null, "fr"))).toBe("14 s");
    expect(formatDuration(1234, "fr", tr.bind(null, "fr"))).toBe("1,2 s");
    expect(formatDuration(1234, "en", tr.bind(null, "en"))).toBe("1.2s");
    expect(formatDuration(125_000, "fr", tr.bind(null, "fr"))).toBe("2 min 05");
    expect(formatDuration(125_000, "en", tr.bind(null, "en"))).toBe("2m 05s");
    expect(formatDuration(3_780_000, "en", tr.bind(null, "en"))).toBe("1h 03m");
  });
});
