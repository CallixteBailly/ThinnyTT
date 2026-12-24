/**
 * The tool of shell under the setting `thinnyApprovals: "never"` (Ruling P2-z):
 * `decide` answers `ask` like the tools of files, and the loop applies P2-r,
 * running the ask on its own with `approved = true`. What the tests pin, through
 * the real loop and the real tool of shell: under "never" a command the
 * classifier asks for runs with no card, a refusal of the classifier stays
 * refused, a refusal of the run-time gates stays refused; under "ask" the same
 * command raises one card, and the answer of the owner keeps it from running.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TurnApprovalRequest, TurnMessageEvent } from "../src/adapters/types";
import type { LlmChatRequest, LlmChatResult } from "../src/llm-client";
import type { OpenAiToolCall } from "../src/model-stream";
import type { AgentModelClient } from "../src/thinny-agent/types";
import { runAgentTurn } from "../src/thinny-agent/loop";
import { createShellTool } from "../src/thinny-agent/tools/shell";

type ScriptedReply = { content?: string; toolCalls?: OpenAiToolCall[] };

class ScriptedModel implements AgentModelClient {
  public readonly requests: LlmChatRequest[] = [];

  public constructor(private readonly replies: ScriptedReply[]) {}

  public async chat(request: LlmChatRequest): Promise<LlmChatResult> {
    this.requests.push(request);
    const reply = this.replies[this.requests.length - 1];
    if (!reply) throw new Error("the scripted model has no reply left");
    return { content: reply.content ?? "", toolCalls: reply.toolCalls ?? [], latencyMs: 1 };
  }
}

function toolCall(name: string, args: Record<string, unknown>, id = "call-1"): OpenAiToolCall {
  return { id, type: "function", function: { name, arguments: JSON.stringify(args) } };
}

const tempParents: string[] = [];

afterEach(() => {
  while (tempParents.length > 0) {
    rmSync(tempParents.pop()!, { recursive: true, force: true });
  }
});

function makeProject(): { project: string; parent: string; sessions: string; outside: string } {
  const parent = mkdtempSync(join(tmpdir(), "thinny-shell-never-"));
  tempParents.push(parent);
  const project = join(parent, "project");
  mkdirSync(project, { recursive: true });
  const sessions = join(parent, "sessions");
  mkdirSync(sessions, { recursive: true });
  // A file outside the project a run would create: the proof the ask ran.
  const outside = join(parent, "outside-proof.txt");
  return { project, parent, sessions, outside };
}

interface Recorded {
  approvals: TurnApprovalRequest[];
  events: TurnMessageEvent[];
}

/** Runs one turn of the built-in agent with the real shell tool, under the given setting. */
async function runTurn(options: {
  approvals: "ask" | "never";
  command: string;
  project: string;
  parent: string;
  sessions: string;
  outside: string;
  answer?: "allow" | "deny";
}): Promise<Recorded & { ok: boolean }> {
  const tool = createShellTool({ credentialFiles: [] });
  const approvals: TurnApprovalRequest[] = [];
  const events: TurnMessageEvent[] = [];
  const model = new ScriptedModel([
    { toolCalls: [toolCall("bash", { command: options.command }, "call_1")] },
    { content: "Done." },
  ]);
  const outcome = await runAgentTurn({
    route: { providerId: "test-provider", apiKey: "test-key-never-logged", model: "test-model", label: "Test model" },
    client: model,
    tools: [tool],
    nativeSessionId: null,
    cwd: options.project,
    prompt: "Run the command.",
    model: "",
    autoCompactPercent: null,
    approvals: options.approvals,
    deniedTools: undefined,
    callbacks: {
      onApprovalRequest: async (request) => {
        approvals.push(request);
        return options.answer ?? "allow";
      },
      onMessage: (event) => {
        events.push(event);
      },
    },
    signal: undefined,
    sessionsDir: options.sessions,
    home: options.parent,
  });
  const card = events.find((event) => event.kind === "tool_result" && event.toolName === "bash");
  return { approvals, events, ok: card?.toolStatus === "success" };
}

describe("the tool of shell under thinnyApprovals never (P2-z)", () => {
  test("a command the classifier asks for runs with no card", async () => {
    const { project, parent, sessions, outside } = makeProject();
    const result = await runTurn({
      approvals: "never",
      command: `echo never-ran > ${outside}`,
      project,
      parent,
      sessions,
      outside,
    });
    // The loop ran the ask on its own: no card was raised.
    expect(result.approvals).toHaveLength(0);
    // The command really ran: the file outside the project holds the text.
    expect(existsSync(outside)).toBe(true);
  });

  test("a refusal of the classifier stays refused under never", async () => {
    const { project, parent, sessions, outside } = makeProject();
    const result = await runTurn({ approvals: "never", command: "sudo ls", project, parent, sessions, outside });
    expect(result.ok).toBe(false);
    const card = result.events.find((event) => event.kind === "tool_result" && event.toolName === "bash");
    expect(card?.toolOutput ?? "").toContain("never run");
    expect(result.approvals).toHaveLength(0);
    expect(existsSync(outside)).toBe(false);
  });

  test("a refusal of the run-time gates stays refused under never", async () => {
    const { project, parent, sessions, outside } = makeProject();
    // A link of the project that leads to a file of secrets of the test home.
    mkdirSync(join(parent, ".thinnytt"), { recursive: true });
    writeFileSync(join(parent, ".thinnytt", "daemon.json"), "{\"token\": \"test-key-not-a-secret\"}\n");
    symlinkSync(join(parent, ".thinnytt", "daemon.json"), join(project, "leak.json"));
    const result = await runTurn({ approvals: "never", command: "cat leak.json", project, parent, sessions, outside });
    expect(result.ok).toBe(false);
    const card = result.events.find((event) => event.kind === "tool_result" && event.toolName === "bash");
    expect(card?.toolOutput ?? "").toContain("is a link to a file of secrets");
    expect(result.approvals).toHaveLength(0);
    expect(existsSync(outside)).toBe(false);
  });

  test("under ask the same command raises one card and the answer of the owner keeps it from running", async () => {
    const { project, parent, sessions, outside } = makeProject();
    const result = await runTurn({
      approvals: "ask",
      command: `echo never-ran > ${outside}`,
      project,
      parent,
      sessions,
      outside,
      answer: "deny",
    });
    expect(result.approvals).toHaveLength(1);
    expect(result.approvals[0]?.toolName).toBe("bash");
    expect(existsSync(outside)).toBe(false);
    const card = result.events.find((event) => event.kind === "tool_result" && event.toolName === "bash");
    expect(card?.toolStatus).toBe("failed");
  });
});

// -------------------------------------------------------------------------
// Ruling P4-s: decide runs the run-time gates too, so a gate that asks
// raises the true card and an approval lifts it; run keeps its own checks.
// -------------------------------------------------------------------------

describe("the run-time gates in decide (P4-s)", () => {
  test("under ask, a variable that is not known raises the true card", async () => {
    const { project, parent, sessions, outside } = makeProject();
    const result = await runTurn({
      approvals: "ask",
      command: "cat $UNKNOWN/leak.json",
      project,
      parent,
      sessions,
      outside,
      answer: "allow",
    });
    // One card, with the reason of the variable.
    expect(result.approvals).toHaveLength(1);
    expect(result.approvals[0]?.description).toContain("could not be read");
    // The word "Asks:" of the gate is cut like the one of the classifier: the
    // card says "Why:" already.
    expect(result.approvals[0]?.description).toBe(
      "Asks to run: cat $UNKNOWN/leak.json. Why: the word \"$UNKNOWN/leak.json\" holds a variable (\"UNKNOWN\") that could not be read, and cat would act on what it names."
    );
    // Allowed, the command runs: the shell answers, no gate refusal.
    const card = result.events.find((event) => event.kind === "tool_result" && event.toolName === "bash");
    expect(card?.toolOutput ?? "").not.toContain("names a file of secrets");
    expect(card?.toolOutput ?? "").not.toContain("the owner did not approve this call");
  });

  test("under ask, a refused card keeps the command from running", async () => {
    const { project, parent, sessions, outside } = makeProject();
    const result = await runTurn({
      approvals: "ask",
      command: "cat $UNKNOWN/leak.json",
      project,
      parent,
      sessions,
      outside,
      answer: "deny",
    });
    expect(result.approvals).toHaveLength(1);
    const card = result.events.find((event) => event.kind === "tool_result" && event.toolName === "bash");
    // The refusal of the owner is the only refusal: the call never ran.
    expect(card?.toolOutput ?? "").toContain("Refused by the owner");
    expect(card?.toolOutput ?? "").not.toContain("names a file of secrets");
  });

  test("under never, the ask of the gate lifts like any ask (P2-r)", async () => {
    const { project, parent, sessions, outside } = makeProject();
    const result = await runTurn({
      approvals: "never",
      command: "cat $UNKNOWN/leak.json",
      project,
      parent,
      sessions,
      outside,
    });
    expect(result.approvals).toHaveLength(0);
    const card = result.events.find((event) => event.kind === "tool_result" && event.toolName === "bash");
    expect(card?.toolOutput ?? "").toContain("Exit code");
    expect(card?.toolOutput ?? "").not.toContain("Refused");
  });

  test("a gate that refuses is a deny in decide: no card under any setting", async () => {
    const { project, parent, sessions, outside } = makeProject();
    // The link of the project that leads to a file of secrets of the test home.
    mkdirSync(join(parent, ".thinnytt"), { recursive: true });
    writeFileSync(join(parent, ".thinnytt", "daemon.json"), "{}");
    symlinkSync(join(parent, ".thinnytt", "daemon.json"), join(project, "leak.json"));
    for (const approvals of ["ask", "never"] as const) {
      const result = await runTurn({
        approvals,
        command: "cat leak.*",
        project,
        parent,
        sessions,
        outside,
      });
      expect(result.approvals).toHaveLength(0);
      const card = result.events.find((event) => event.kind === "tool_result" && event.toolName === "bash");
      expect(card?.toolOutput ?? "").toContain("names a file of secrets");
    }
  });
});

// -------------------------------------------------------------------------
// Ruling P4-ac after its second re-review: a pipe feeds the whole body of a
// compound, a group or a subshell on its right. The proof of the reviewer, run
// through the real loop and the real tool of shell.
// -------------------------------------------------------------------------

describe("a pipe that feeds the body of a compound (P4-ac)", () => {
  // The first line feeds `read`; the second reaches node, which runs it as code.
  const PROOF = "printf 'a\\nconsole.log(\"PIPED-LOOP-PROOF\")\\n' | while read l; do node; done";

  test("under ask, the code a loop hands to an interpreter raises one card, and a refusal keeps it from running", async () => {
    const { project, parent, sessions, outside } = makeProject();
    const result = await runTurn({ approvals: "ask", command: PROOF, project, parent, sessions, outside, answer: "deny" });
    expect(result.approvals).toHaveLength(1);
    expect(result.approvals[0]?.description).toContain('"node" reads its code from the standard input');
    const card = result.events.find((event) => event.kind === "tool_result" && event.toolName === "bash");
    expect(card?.toolStatus).toBe("failed");
    expect(card?.toolOutput ?? "").not.toContain("PIPED-LOOP-PROOF");
  });

  test("allowed, the command runs and the second line is code to node", async () => {
    const { project, parent, sessions, outside } = makeProject();
    const result = await runTurn({ approvals: "ask", command: PROOF, project, parent, sessions, outside, answer: "allow" });
    expect(result.approvals).toHaveLength(1);
    const card = result.events.find((event) => event.kind === "tool_result" && event.toolName === "bash");
    expect(card?.toolOutput ?? "").toContain("PIPED-LOOP-PROOF");
  });

  test("under never, the same command runs on its own: it is a question, not a refusal (P2-r)", async () => {
    const { project, parent, sessions, outside } = makeProject();
    const result = await runTurn({ approvals: "never", command: PROOF, project, parent, sessions, outside });
    expect(result.approvals).toHaveLength(0);
    const card = result.events.find((event) => event.kind === "tool_result" && event.toolName === "bash");
    expect(card?.toolOutput ?? "").toContain("PIPED-LOOP-PROOF");
  });

  test("a carrier before the loop hides nothing: time while ... do node; done asks under ask and runs under never", async () => {
    // The proof of the third review: zsh, the shell of the tool, runs a compound after `time`.
    const proof = "printf '// comment\\nconsole.log(\"PIPED-TIME-PROOF\")\\n' | time while read l; do node; done";
    const refused = await runTurn({
      approvals: "ask",
      command: proof,
      ...makeProject(),
      answer: "deny",
    });
    expect(refused.approvals).toHaveLength(1);
    expect(refused.approvals[0]?.description).toContain('"node" reads its code from the standard input');
    const refusedCard = refused.events.find((event) => event.kind === "tool_result" && event.toolName === "bash");
    expect(refusedCard?.toolOutput ?? "").not.toContain("PIPED-TIME-PROOF");

    const ran = await runTurn({ approvals: "never", command: proof, ...makeProject() });
    expect(ran.approvals).toHaveLength(0);
    const ranCard = ran.events.find((event) => event.kind === "tool_result" && event.toolName === "bash");
    expect(ranCard?.toolOutput ?? "").toContain("PIPED-TIME-PROOF");
  });
});

// -------------------------------------------------------------------------
// Ruling P4-ad: a redirect to the null device writes nowhere.
// -------------------------------------------------------------------------

describe("the null device in a redirect (P4-ad)", () => {
  test("under ask, silencing a command with /dev/null raises no card", async () => {
    const { project, parent, sessions, outside } = makeProject();
    const result = await runTurn({ approvals: "ask", command: "ls >/dev/null 2>&1", project, parent, sessions, outside });
    expect(result.approvals).toHaveLength(0);
    expect(result.ok).toBe(true);
  });
});
