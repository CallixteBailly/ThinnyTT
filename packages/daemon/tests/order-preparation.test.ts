import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startQuietServer, type QuietServer } from "./support/quietServer";
import { CLOSING_NOTE, ROUTINE_NOTE } from "../src/task-recap";

let server: QuietServer;
const dirs: string[] = [];

afterEach(async () => {
  await server?.stop();
  server = undefined as unknown as QuietServer;
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

/** A base of two skills, one by source, built as project-orders.test.ts builds one. */
function twoSkillBase(): string {
  const dir = mkdtempSync(join(tmpdir(), "thinny-order-preparation-"));
  dirs.push(dir);
  const skills = [
    ["alpha", "redis-caching", "Caching patterns with Redis for session storage"],
    ["beta", "react-testing", "Testing React components with a testing library"],
  ] as const;
  for (const [source, name, description] of skills) {
    mkdirSync(join(dir, source, name), { recursive: true });
    writeFileSync(join(dir, source, "SOURCE.json"), JSON.stringify({ id: source, name: source }));
    writeFileSync(join(dir, source, name, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`);
  }
  return dir;
}

/** A quiet daemon whose orders go to no specialist and whose reading of a turn adds nothing. */
async function start(): Promise<QuietServer> {
  server = await startQuietServer({ skillBaseDir: twoSkillBase() });
  // The orders here are about the project alone: no specialist comes between.
  server.db.updateSettings({ specialistAgents: false });
  server.orchestrator.projectMemory.ask = async () => JSON.stringify({ add: [], seen: [], forget: [] });
  return server;
}

/** An order that a skill of the base answers with its words, and that names none of them. */
const ORDER = "configure sentinel failover for the session storage cache";

/** Sends an order through the turn, waits for it and its reading, and answers what the agent got. */
const sent = async (order: Promise<{ turnPromise: Promise<unknown> }>): Promise<string> => {
  const turn = await order;
  await turn.turnPromise;
  await server.orchestrator.projectMemory.idle();
  return server.adapters.claude!.turns.at(-1)!.prompt;
};

describe("one preparation of the order", () => {
  test("the prompt the agent receives is the brief the preview returns for the same session and text", async () => {
    const quiet = await start();
    const { record: project } = quiet.project("plain");
    const { session } = await quiet.orchestrator.createSession({ projectId: project.id, agentType: "claude" });
    const preview = quiet.orchestrator.previewOrder(project.id, { order: ORDER, sessionId: session.id })!;
    const prompt = await sent(quiet.orchestrator.dispatchOrder(session.id, ORDER));
    expect(prompt).toBe(preview.prompt);
  });

  test("an order of a scheduled task ends with the recap note, in the preview as in the prompt sent", async () => {
    const quiet = await start();
    const { record: project } = quiet.project("nightly");
    const schedule = quiet.orchestrator.schedules.create({
      title: "Nightly check",
      prompt: ORDER,
      agentType: "claude",
      projectId: project.id,
      target: "new",
      timing: { kind: "once", at: "2099-01-01T08:00:00Z" },
    });
    const run = await quiet.orchestrator.schedules.runNow(schedule.id);
    const sessionId = run?.sessionId;
    expect(sessionId).toBeTruthy();
    await quiet.orchestrator.projectMemory.idle();
    const scheduledRun = quiet.adapters.claude!.turns.at(-1)!.prompt;
    const runPreview = quiet.orchestrator.previewOrder(project.id, { order: ORDER, sessionId: sessionId! })!;
    expect(runPreview.prompt).toBe(scheduledRun);
    // The order of a scheduled task closes with the note of a report, then with the note of a routine.
    expect(scheduledRun.endsWith(CLOSING_NOTE + ROUTINE_NOTE)).toBe(true);
    expect(runPreview.prompt.endsWith(CLOSING_NOTE + ROUTINE_NOTE)).toBe(true);

    // A typed follow-up on the session of the task keeps its direct answer: the recap is on for
    // the order the task launched, never for a conversation.
    const FOLLOW_UP = "and compare the replica lag";
    const followSent = await sent(quiet.orchestrator.dispatchOrder(sessionId!, FOLLOW_UP));
    expect(followSent.startsWith(FOLLOW_UP)).toBe(true);
    expect(followSent.includes(CLOSING_NOTE)).toBe(false);
  });

  test("an order briefed with skills and project notes carries them in the preview as in the prompt sent", async () => {
    const quiet = await start();
    const { record: project } = quiet.project("stocked");
    quiet.db.setProjectSkills(project.id, { sources: ["alpha"], skills: [] });
    quiet.db.addAssistantFactItem({ text: "The queue holds three records.", projectId: project.id });
    const { session } = await quiet.orchestrator.createSession({ projectId: project.id, agentType: "claude" });
    const preview = quiet.orchestrator.previewOrder(project.id, { order: ORDER, sessionId: session.id })!;
    const prompt = await sent(quiet.orchestrator.dispatchOrder(session.id, ORDER));
    expect(prompt).toBe(preview.prompt);
    expect(prompt).toContain("redis-caching:");
    expect(prompt).toContain("[ThinnyTT project memory]");
    expect(prompt).toContain("- The queue holds three records.");
    expect(prompt).not.toContain("react-testing:");
  });

  test("an order without a scheduled context carries no recap note, in the preview as in the prompt sent", async () => {
    const quiet = await start();
    const { record: project } = quiet.project("typed");
    const { session } = await quiet.orchestrator.createSession({ projectId: project.id, agentType: "claude" });
    const preview = quiet.orchestrator.previewOrder(project.id, { order: ORDER, sessionId: session.id })!;
    const prompt = await sent(quiet.orchestrator.dispatchOrder(session.id, ORDER));
    expect(prompt).toBe(preview.prompt);
    expect(prompt.includes(CLOSING_NOTE)).toBe(false);
    expect(preview.prompt.includes(CLOSING_NOTE)).toBe(false);
  });
});
