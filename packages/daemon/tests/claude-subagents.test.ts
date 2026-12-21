import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ClaudeAdapter, SIDECHAIN_ID, spawnOf } from "../src/adapters/claude";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "thinny-claude-subagents-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

const SLUG = "-tmp-thinny-claude-test";
const SESSION_ID = "3f2a1b7c-9d4e-4f0a-8b1c-2d3e4f5a6b7c";
const AGENT_ID = "a1b2c3d4e5f";
const CHILD_ID = `${SLUG}/${SESSION_ID}/agent-${AGENT_ID}`;
const CWD = "/tmp/demo-project";

function iso(secondsAgo: number): string {
  return new Date(Date.now() - secondsAgo * 1000).toISOString();
}

/** A line of the transcript of a mother: `isSidechain` is false on her own lines, and the records carry the id of the file. */
function motherUserLine(sessionId: string, text: string, ts: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: "user",
    sessionId,
    cwd: CWD,
    timestamp: ts,
    isSidechain: false,
    message: { content: text },
    ...extra,
  });
}

function motherAssistantLine(sessionId: string, blocks: unknown[], ts: string): string {
  return JSON.stringify({
    type: "assistant",
    sessionId,
    cwd: CWD,
    timestamp: ts,
    isSidechain: false,
    message: { content: blocks },
  });
}

/** The call that launches a subagent, as the assistant of the mother writes it. */
function spawnCall(id: string, name: string, description: string, prompt: string, type: string): Record<string, unknown> {
  return { type: "tool_use", id, name, input: { description, prompt, subagent_type: type } };
}

/** The result line of a spawn call: it names the agent that ran, as today's files keep it. */
function spawnResultLine(id: string, agentId: string, prompt: string, ts: string): string {
  return JSON.stringify({
    type: "user",
    sessionId: SESSION_ID,
    cwd: CWD,
    timestamp: ts,
    isSidechain: false,
    message: {
      content: [
        { type: "tool_result", tool_use_id: id, content: [{ type: "text", text: `Agent ${agentId} termine` }] },
      ],
    },
    toolUseResult: {
      isAsync: true,
      status: "async_launched",
      agentId,
      description: "tache",
      resolvedModel: "claude-test",
      prompt,
      outputFile: "/tmp/out.jsonl",
      canReadOutputFile: true,
    },
  });
}

/** A line of the file of a sidechain: every line is a sidechain line, the first one holds the prompt. */
function sidechainUserLine(agentId: string, text: string, ts: string, motherSessionId: string = SESSION_ID): string {
  return JSON.stringify({
    type: "user",
    parentUuid: null,
    isSidechain: true,
    promptId: null,
    agentId,
    sessionId: motherSessionId,
    cwd: CWD,
    timestamp: ts,
    userType: "external",
    message: { content: text },
    uuid: `u-${agentId}`,
    version: "1.0.0",
    gitBranch: "main",
  });
}

function sidechainAttachmentLine(agentId: string, motherSessionId: string = SESSION_ID): string {
  return JSON.stringify({ type: "attachment", isSidechain: true, agentId, sessionId: motherSessionId });
}

function sidechainAssistantLine(agentId: string, text: string, ts: string, motherSessionId: string = SESSION_ID): string {
  return JSON.stringify({
    type: "assistant",
    isSidechain: true,
    agentId,
    sessionId: motherSessionId,
    cwd: CWD,
    timestamp: ts,
    message: { content: [{ type: "text", text }] },
    uuid: `a-${agentId}`,
    version: "1.0.0",
    gitBranch: "main",
  });
}

function writeMother(root: string, sessionId: string, lines: string[]): void {
  mkdirSync(join(root, SLUG), { recursive: true });
  writeFileSync(join(root, SLUG, `${sessionId}.jsonl`), `${lines.join("\n")}\n`, "utf8");
}

function writeSidechain(root: string, sessionId: string, agentId: string, lines: string[]): void {
  mkdirSync(join(root, SLUG, sessionId, "subagents"), { recursive: true });
  writeFileSync(join(root, SLUG, sessionId, "subagents", `agent-${agentId}.jsonl`), `${lines.join("\n")}\n`, "utf8");
}

describe("Claude Code subagent discovery", () => {
  test("the type of a spawn is trimmed, and none when nothing is left", () => {
    const spawn = spawnOf("Agent", { description: "Lister", prompt: "p", subagent_type: "  Explore  " });
    expect(spawn?.subagentType).toBe("Explore");
    expect(spawnOf("Agent", { description: "Lister", prompt: "p", subagent_type: "   " })?.subagentType).toBeNull();
  });

  test("a file of sidechain is a subagent of the session of its folder", async () => {
    const root = createTempDir();
    writeMother(root, SESSION_ID, [
      motherUserLine(SESSION_ID, "Fais le tour du dossier", iso(30)),
      motherAssistantLine(SESSION_ID, [{ type: "text", text: "Je regarde." }], iso(20)),
    ]);
    writeSidechain(root, SESSION_ID, AGENT_ID, [
      sidechainUserLine(AGENT_ID, "Recense les dossiers", iso(25)),
      sidechainAttachmentLine(AGENT_ID),
      sidechainAssistantLine(AGENT_ID, "Voici la liste.", iso(10)),
    ]);

    const found = await new ClaudeAdapter({ projectsDir: root }).discoverSessions();
    const byId = new Map(found.map((row) => [row.nativeSessionId, row]));
    expect(found.length).toBe(2);
    const mother = byId.get(SESSION_ID);
    expect(mother).toBeDefined();
    expect(mother?.child).toBeFalsy();
    const child = byId.get(CHILD_ID);
    expect(child?.child).toBe(true);
    expect(child?.parentNativeId).toBe(SESSION_ID);
    expect(SIDECHAIN_ID.test(CHILD_ID)).toBe(true);
  });

  test("the type and the task come from the call of the mother", async () => {
    const root = createTempDir();
    const prompt = "Explore le repertoire lib/";
    writeMother(root, SESSION_ID, [
      motherUserLine(SESSION_ID, "Liste les composants du projet", iso(30)),
      motherAssistantLine(
        SESSION_ID,
        [
          spawnCall("toolu_1", "Agent", "Lister les composants", prompt, "Explore"),
          { type: "text", text: "Je lance une exploration." },
        ],
        iso(20),
      ),
    ]);
    writeSidechain(root, SESSION_ID, AGENT_ID, [
      sidechainUserLine(AGENT_ID, prompt, iso(15)),
      sidechainAssistantLine(AGENT_ID, "Les composants sont la.", iso(10)),
    ]);

    const found = await new ClaudeAdapter({ projectsDir: root }).discoverSessions();
    const child = found.find((row) => row.nativeSessionId === CHILD_ID);
    expect(child?.subagentTask).toBe("Lister les composants");
    expect(child?.subagentType).toBe("Explore");
    expect(child?.title).toBe("Lister les composants");
    expect(child?.titleSource).toBe("agent");
  });

  test("without a call that matches, the result that names the agent is read", async () => {
    const root = createTempDir();
    const prompt = "Une consigne sans rapport";
    writeMother(root, SESSION_ID, [
      motherUserLine(SESSION_ID, "Dresse la liste des tests", iso(30)),
      motherAssistantLine(SESSION_ID, [spawnCall("toolu_9", "Task", "Dresser la liste des tests", prompt, "general-purpose")], iso(20)),
      spawnResultLine("toolu_9", AGENT_ID, prompt, iso(15)),
    ]);
    writeSidechain(root, SESSION_ID, AGENT_ID, [
      sidechainUserLine(AGENT_ID, "Explore les scenarios de charge", iso(14)),
      sidechainAssistantLine(AGENT_ID, "Scenarios notes.", iso(10)),
    ]);

    const found = await new ClaudeAdapter({ projectsDir: root }).discoverSessions();
    const child = found.find((row) => row.nativeSessionId === CHILD_ID);
    expect(child?.subagentTask).toBe("Dresser la liste des tests");
    expect(child?.subagentType).toBe("general-purpose");
    expect(child?.title).toBe("Dresser la liste des tests");
    expect(child?.titleSource).toBe("agent");
  });

  test("a sidechain nobody launched is read with its text alone", async () => {
    const root = createTempDir();
    writeMother(root, SESSION_ID, [motherUserLine(SESSION_ID, "Une session sans appel", iso(30))]);
    writeSidechain(root, SESSION_ID, AGENT_ID, [
      sidechainUserLine(AGENT_ID, "Note les couleurs de marque", iso(20)),
      sidechainAssistantLine(AGENT_ID, "Couleurs notees.", iso(10)),
    ]);

    const found = await new ClaudeAdapter({ projectsDir: root }).discoverSessions();
    const child = found.find((row) => row.nativeSessionId === CHILD_ID);
    expect(child?.subagentType ?? null).toBeNull();
    expect(child?.subagentTask ?? null).toBeNull();
    expect(child?.title).toBe("Note les couleurs de marque");
    expect(child?.titleSource).toBe("placeholder");
    expect(child?.parentNativeId).toBe(SESSION_ID);
  });

  test("the children of the mothers kept are kept too", async () => {
    const root = createTempDir();
    for (let index = 0; index < 120; index += 1) {
      const sessionId = `sess-${String(index).padStart(3, "0")}-aaaa`;
      writeMother(root, sessionId, [motherUserLine(sessionId, `Demande ${index}`, iso(1_000 + index))]);
      writeSidechain(root, sessionId, AGENT_ID, [
        sidechainUserLine(AGENT_ID, `Tache ${index}`, iso(900 + index), sessionId),
      ]);
    }

    const found = await new ClaudeAdapter({ projectsDir: root }).discoverSessions();
    const mothers = found.filter((row) => !row.child);
    const children = found.filter((row) => row.child);
    expect(found.length).toBe(200);
    expect(mothers.length).toBe(100);
    expect(children.length).toBe(100);
    const motherIds = new Set(mothers.map((row) => row.nativeSessionId));
    expect(children.every((row) => row.child && motherIds.has(row.parentNativeId ?? ""))).toBe(true);
  });

  test("a line of sidechain in the file of the mother is left out of its transcript", async () => {
    const root = createTempDir();
    writeMother(root, SESSION_ID, [
      motherUserLine(SESSION_ID, "Liste les dossiers", iso(30)),
      motherUserLine(SESSION_ID, "Echo du sous-agent", iso(25), { isSidechain: true, agentId: AGENT_ID }),
      motherAssistantLine(SESSION_ID, [{ type: "text", text: "Les voici." }], iso(20)),
    ]);

    const messages = await new ClaudeAdapter({ projectsDir: root }).loadDiscoveredMessages(SESSION_ID, CWD);
    expect(messages.some((message) => message.content.includes("Echo du sous-agent"))).toBe(false);
    expect(messages.filter((message) => message.role === "user").length).toBe(1);
  });

  test("the call that launched a subagent carries its id in the transcript of the mother", async () => {
    const root = createTempDir();
    const prompt = "Explore le repertoire lib/";
    writeMother(root, SESSION_ID, [
      motherUserLine(SESSION_ID, "Liste les composants du projet", iso(30)),
      motherAssistantLine(
        SESSION_ID,
        [
          { type: "tool_use", id: "toolu_r", name: "Read", input: { file_path: "README.md" } },
          spawnCall("toolu_1", "Agent", "Lister les composants", prompt, "Explore"),
        ],
        iso(20),
      ),
    ]);
    writeSidechain(root, SESSION_ID, AGENT_ID, [sidechainUserLine(AGENT_ID, prompt, iso(15))]);

    const messages = await new ClaudeAdapter({ projectsDir: root }).loadDiscoveredMessages(SESSION_ID, CWD);
    const spawn = messages.find((message) => message.toolName === "Agent");
    expect(spawn?.childNativeId).toBe(CHILD_ID);
    expect(messages.find((message) => message.toolName === "Read")?.childNativeId ?? null).toBeNull();
  });

  test("the transcript of a subagent is read from its file", async () => {
    const root = createTempDir();
    writeMother(root, SESSION_ID, [motherUserLine(SESSION_ID, "Liste les composants", iso(30))]);
    writeSidechain(root, SESSION_ID, AGENT_ID, [
      sidechainUserLine(AGENT_ID, "Explore le repertoire lib/", iso(15)),
      sidechainAttachmentLine(AGENT_ID),
      sidechainAssistantLine(AGENT_ID, "Voici ce que j ai trouve.", iso(10)),
    ]);

    const messages = await new ClaudeAdapter({ projectsDir: root }).loadDiscoveredMessages(CHILD_ID, CWD);
    expect(messages.length).toBe(2);
    expect(messages[0]?.role).toBe("user");
    expect(messages[0]?.content).toBe("Explore le repertoire lib/");
    expect(messages[1]?.role).toBe("assistant");
    expect(messages[1]?.content).toBe("Voici ce que j ai trouve.");
  });

  test("an id that is not a path of a sidechain is refused", () => {
    expect(SIDECHAIN_ID.test("../etc/passwd")).toBe(false);
    expect(SIDECHAIN_ID.test("a/b/agent-../x")).toBe(false);
    expect(SIDECHAIN_ID.test("a/b/agent-")).toBe(false);
  });

  test("the opening of a sidechain is its first line, with no parent named", async () => {
    const root = createTempDir();
    writeMother(root, SESSION_ID, [motherUserLine(SESSION_ID, "Liste les composants", iso(30))]);
    writeSidechain(root, SESSION_ID, AGENT_ID, [sidechainUserLine(AGENT_ID, "Explore le repertoire lib/", iso(15))]);

    const adapter = new ClaudeAdapter({ projectsDir: root });
    const opening = await adapter.readSessionOpening!(CHILD_ID);
    expect(opening?.text).toBe("Explore le repertoire lib/");
    expect(opening?.parentTitle).toBeNull();
  });

  test("the status of a sidechain follows its last line", async () => {
    const root = createTempDir();
    writeMother(root, SESSION_ID, [motherUserLine(SESSION_ID, "Deux taches", iso(30))]);
    writeSidechain(root, SESSION_ID, AGENT_ID, [
      sidechainUserLine(AGENT_ID, "Tache finie", iso(20)),
      sidechainAttachmentLine(AGENT_ID),
      sidechainAssistantLine(AGENT_ID, "Cela est fait.", iso(10)),
    ]);
    writeSidechain(root, SESSION_ID, "c0ffee123456", [sidechainUserLine("c0ffee123456", "Tache en attente", iso(20))]);

    const found = await new ClaudeAdapter({ projectsDir: root }).discoverSessions();
    const byId = new Map(found.map((row) => [row.nativeSessionId, row]));
    expect(byId.get(CHILD_ID)?.status).toBe("completed");
    expect(byId.get(`${SLUG}/${SESSION_ID}/agent-c0ffee123456`)?.status).toBe("idle");
  });
});
