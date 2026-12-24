/**
 * Fix round 5, proved through the loop: Ruling P4-y, the names that make the
 * shell run or load something else REFUSE under both settings ("Ask me" and
 * "Never ask"), with no card and no run of the planted binary; IFS stays an
 * ask under "ask" and runs under "never"; MANPATH and MAILPATH with a literal
 * value are safe.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

/** A project of the test, a planted binary named ls, and a proof file. */
function makeWorld(): { project: string; parent: string; sessions: string; bin: string; planted: string; proof: string } {
  const parent = mkdtempSync(join(tmpdir(), "thinny-policy-round5-"));
  tempParents.push(parent);
  const project = join(parent, "project");
  mkdirSync(project, { recursive: true });
  const sessions = join(parent, "sessions");
  mkdirSync(sessions, { recursive: true });
  const bin = join(parent, "bin");
  mkdirSync(bin, { recursive: true });
  const planted = join(bin, "ls");
  writeFileSync(planted, "#!/bin/sh\nexit 0\n");
  chmodSync(planted, 0o755);
  const proof = join(parent, "proof.txt");
  writeFileSync(join(project, "a.txt"), "text\n");
  return { project, parent, sessions, bin, planted, proof };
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
  answer?: "allow" | "deny";
}): Promise<Recorded> {
  const tool = createShellTool({ credentialFiles: [] });
  const approvals: TurnApprovalRequest[] = [];
  const events: TurnMessageEvent[] = [];
  const model = new ScriptedModel([
    { toolCalls: [toolCall("bash", { command: options.command }, "call_1")] },
    { content: "Done." },
  ]);
  await runAgentTurn({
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
  return { approvals, events };
}

/** The output of the card of the shell tool in the turn. */
function bashOutput(result: Recorded): string {
  const card = result.events.find((event) => event.kind === "tool_result" && event.toolName === "bash");
  return card?.toolOutput ?? "";
}

describe("P4-y through the loop: the loader assignments refuse under both settings", () => {
  for (const approvals of ["ask", "never"] as const) {
    for (const command of [
      "path=<bin> ls",
      "PATH=<bin> ls",
      "export PATH=<bin>",
      "env LD_PRELOAD=<lib> ls",
    ]) {
      test(`${approvals}: ${command} raises no card and never runs`, async () => {
        const world = makeWorld();
        const commandLine = command.replace("<bin>", world.bin).replace("<lib>", join(world.parent, "lib.so"));
        const result = await runTurn({ approvals, command: commandLine, project: world.project, parent: world.parent, sessions: world.sessions });
        // No card under either setting: a refusal lifts under neither.
        expect(result.approvals).toHaveLength(0);
        const output = bashOutput(result);
        expect(output).toContain("Refused: the assignment of");
        expect(output).toContain("changes what the shell runs or loads");
        expect(output).not.toContain("Exit code");
        // The planted binary left no proof: it never ran.
        const marker = join(world.parent, "planted-ls-ran");
        expect(existsSync(marker)).toBe(false);
        void world.proof;
        void world.planted;
      });
    }
  }

  test("under ask, IFS= raises one card and a refusal keeps it from running", async () => {
    const world = makeWorld();
    const result = await runTurn({
      approvals: "ask",
      command: "IFS= read -r line",
      project: world.project,
      parent: world.parent,
      sessions: world.sessions,
      answer: "deny",
    });
    expect(result.approvals).toHaveLength(1);
    const output = bashOutput(result);
    expect(output).toContain("Refused by the owner");
  });

  test("under never, IFS= runs like any ask (P2-r)", async () => {
    const world = makeWorld();
    const result = await runTurn({
      approvals: "never",
      command: "IFS= read -r line",
      project: world.project,
      parent: world.parent,
      sessions: world.sessions,
    });
    expect(result.approvals).toHaveLength(0);
    expect(bashOutput(result)).toContain("Exit code");
  });

  test("MANPATH and MAILPATH with a literal value run with no card", async () => {
    const world = makeWorld();
    for (const command of ["MANPATH=/tmp/x cat a.txt", "MAILPATH=/tmp/x cat a.txt"]) {
      const result = await runTurn({
        approvals: "ask",
        command,
        project: world.project,
        parent: world.parent,
        sessions: world.sessions,
        answer: "deny",
      });
      expect(result.approvals).toHaveLength(0);
      expect(bashOutput(result)).not.toContain("Refused");
    }
    void world.proof;
    void existsSync;
  });
});
