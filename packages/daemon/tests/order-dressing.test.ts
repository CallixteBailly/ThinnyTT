import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionRecord } from "@thinnytt/shared";
import { buildRecoveryOrder, type FailureKind } from "../src/turn-recovery";
import { startQuietServer, type QuietServer } from "./support/quietServer";

let server: QuietServer | null = null;
const dirs: string[] = [];

afterEach(async () => {
  await server?.stop();
  server = null;
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

/**
 * A base of three skills: one the words of a recovery header alone would name, one the word
 * "revue" alone would name, and one an order about a cache would name. Nothing else is in the
 * base, so what the chooser read is what comes out.
 */
function skillBaseDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "thinny-order-dressing-"));
  dirs.push(dir);
  const write = (source: string, name: string, description: string) => {
    mkdirSync(join(dir, source, name), { recursive: true });
    writeFileSync(join(dir, source, "SOURCE.json"), JSON.stringify({ id: source, name: source }));
    writeFileSync(join(dir, source, name, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`);
  };
  write("alpha", "network-retry", "Retry a job when the network failed and the connection stopped");
  write("alpha", "pr-review", "Review a pull request, revue de code");
  write("beta", "redis-caching", "Caching patterns with Redis for session storage");
  return dir;
}

/** An order of no skill: none of its words is in the base, in French against an English catalogue. */
const ORDER = "Lis le diff de la branche et dis-moi ce qui change.";

/** The order dressed as the daemon dressed a recovered one before this plan: the line why it comes back, then the order. */
function former(order: string, kind: FailureKind): string {
  return buildRecoveryOrder(order, kind);
}

/** Sends an order again after a failure, waits for its turn, and answers what the agent received. */
async function sendRecovered(session: SessionRecord, order: string, kind: FailureKind): Promise<string> {
  const before = server!.adapters.claude!.turns.length;
  const turn = await server!.orchestrator.sendMessageToSession(session.id, order, { recovery: kind });
  await turn.turnPromise;
  await server!.orchestrator.projectMemory.idle();
  return server!.adapters.claude!.turns.slice(before).at(-1)!.prompt;
}

describe("the dressing of an order on the real path", () => {
  test("a recovered order without a tag is dressed as before, and its skills are chosen on the bare order", async () => {
    server = await startQuietServer({ skillBaseDir: skillBaseDir() });
    server.db.updateSettings({ specialistAgents: false });
    const { record } = server.project("alpha");
    const { session } = await server.orchestrator.createSession({ projectId: record.id, agentType: "claude" });
    const prompt = await sendRecovered(session, ORDER, "network");
    expect(prompt).toBe(former(ORDER, "network"));
    // The words of the recovery header name no skill: the chooser read the order as it was given.
    expect(prompt).not.toContain("network-retry");
  });

  test("a recovered order with a tag loses the tag in the prompt, and the transcript keeps it", async () => {
    server = await startQuietServer({ skillBaseDir: skillBaseDir() });
    server.db.updateSettings({ specialistAgents: false });
    const { record } = server.project("alpha");
    const { session } = await server.orchestrator.createSession({ projectId: record.id, agentType: "claude" });
    const typed = "#revue Lis le diff de la branche";
    const prompt = await sendRecovered(session, typed, "network");
    expect(prompt).not.toContain("#revue");
    expect(prompt.endsWith("\n\nLis le diff de la branche")).toBe(true);
    const user = server.db.listMessages(session.id).find((message) => message.role === "user");
    expect(user?.content).toBe(typed);
  });

  test("on the main path the tag names no specialist and no skill", async () => {
    server = await startQuietServer({ skillBaseDir: skillBaseDir() });
    const made = server.orchestrator.createSpecialistByHand({ name: "Revue", triggers: ["revue"] });
    if (!made.ok) throw new Error(made.error);
    const { record } = server.project("alpha");
    const { session } = await server.orchestrator.createSession({ projectId: record.id, agentType: "claude" });
    const ready = await server.orchestrator.prepareOrder(session, "#revue Lis le diff de la branche");
    // The specialist of the revue is not handed the order because its tag says revue.
    expect(ready.specialist?.id).not.toBe(made.specialist.id);
    // The profile written for the order is written on the order, not on the tag.
    expect(ready.specialist?.name).not.toContain("revue");
    expect(ready.specialist?.name).not.toContain("Revue");
    // A skill only the tag word would name stays out.
    expect(ready.skills.map((skill) => skill.name)).not.toContain("pr-review");
  });
});
