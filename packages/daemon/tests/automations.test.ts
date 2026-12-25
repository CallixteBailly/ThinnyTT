import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveCommand } from "@thinnytt/shared";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { hookDraft, commandDraft } from "../src/automations";
import { matches, runHookCommand, type HookContext } from "../src/hooks";
import { AssistantSupervisor } from "../src/assistant";
import { isRemotePathAllowed } from "../src/remote-access";
import { QuietAdapter } from "./support/quietServer";

let owner: ThinnyOrchestrator | undefined;
const original = process.env.HOME;
let dir = "";
let clock = Date.now();

function start() {
  if (!dir) dir = mkdtempSync(join(tmpdir(), "automations-"));
  process.env.HOME = dir;
  const db = new ThinnyDatabase(join(dir, "test.sqlite"));
  const claude = new QuietAdapter("claude");
  const orch = new ThinnyOrchestrator({ db, now: () => clock, autoDiscoverOnInit: false,
    adapters: { thinny: new QuietAdapter("thinny"), claude, zcode: new QuietAdapter("zcode"),
      hermes: new QuietAdapter("hermes"), acp: new QuietAdapter("acp") } });
  owner = orch;
  db.updateSettings({ specialistAgents: false, defaultAgent: "claude" });
  return { db, store: db.automations, orch, claude, hooks: orch.hooks };
}

afterEach(async () => {
  await owner?.shutdown();
  owner = undefined;
  if (original === undefined) delete process.env.HOME;
  else process.env.HOME = original;
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = "";
});

const note = { name: "Remember", event: "session.completed", action: { kind: "note", text: "One entry" } };
const event = (key: string): HookContext => ({
  agentType: "claude", session: null, projectId: null, key, summary: "Résumé checked",
});

test("conditions fold accents and invalid filters never broaden a rule", () => {
  const { db, orch } = start();
  const agents = orch.unattendedAgents();
  const hook = hookDraft(db, { ...note, conditions: { agentType: "claude", summaryContains: "resume" } }, "by hand", undefined, agents);
  expect(matches(hook, event("test"))).toBe(true);
  expect(matches(hook, { ...event("test"), agentType: "hermes" })).toBe(false);
  for (const action of [{ kind: "merge" }, { kind: "order", order: "test" }, { kind: "command", command: "git push" },
    { kind: "command", command: "date\npwd" }, { kind: "note", text: "" }]) {
    expect(() => hookDraft(db, { ...note, action }, "test", undefined, agents)).toThrow();
  }
  expect(() => hookDraft(db, { ...note, conditions: { agentType: "unknown" } }, "test", undefined, agents)).toThrow();
});

test("the three shapes of an automation accept the built-in agent, and refuse a name the daemon does not hold", () => {
  const { db, orch } = start();
  const agents = orch.unattendedAgents();
  // A hook condition on the built-in agent.
  const condition = hookDraft(db, { ...note, conditions: { agentType: "thinny" } }, "test", undefined, agents);
  expect(condition.conditions.agentType).toBe("thinny");
  // A hook order that opens a new session in the built-in agent.
  const order = hookDraft(db, {
    ...note, action: { kind: "order", target: "new", order: "Check the console", agentType: "thinny" },
  }, "test", undefined, agents);
  expect(order.action).toMatchObject({ kind: "order", target: "new", agentType: "thinny" });
  // A command pinned to the built-in agent.
  const command = commandDraft(db, { name: "review-thinny", template: "Check {args}", agentType: "thinny" }, "test", undefined, agents);
  expect(command.agentType).toBe("thinny");
  // An unknown name is still refused, with the same message.
  expect(() => commandDraft(db, { name: "pinned", template: "Check", agentType: "unknown" }, "test", undefined, agents))
    .toThrow("Unknown agent type");
});

test("the agents an automation may name come from the daemon, never from a list written by hand", () => {
  const { db, orch } = start();
  // The walk of the orchestrator: every agent it holds whose adapter can run unattended. The
  // quiet daemon of the tests holds the built-in agent beside the four tools.
  const unattended = orch.unattendedAgents();
  expect(unattended).toContain("thinny");
  expect(unattended).toContain("claude");
  expect(unattended).toEqual([...orch.agentTypes()].filter((type) => orch.adapter(type).capabilities.unattended));
  for (const agentType of unattended) {
    expect(hookDraft(db, { ...note, conditions: { agentType } }, "test", undefined, unattended).conditions.agentType).toBe(agentType);
    const command = commandDraft(db, { name: "pin-" + agentType, template: "Check {args}", agentType }, "test", undefined, unattended);
    expect(command.agentType).toBe(agentType);
  }
});

test("an occurrence is reserved once across restarts, including concurrent deliveries and rolling limits", async () => {
  const first = start();
  const hook = first.store.saveHook(hookDraft(first.db, note, "by hand", undefined, first.orch.unattendedAgents()));
  for (let i = 0; i < 3; i++) first.hooks.trigger(hook.event, event("duplicate"));
  await first.hooks.settle();
  expect(first.store.fires(hook.id)).toHaveLength(1);
  await first.orch.shutdown();
  const { store, hooks, db } = start();
  hooks.trigger(hook.event, event("duplicate"));
  expect(store.fires(hook.id)).toHaveLength(1);
  for (let hour = 0; hour < 4; hour++) {
    for (let i = 0; i < 8; i++) hooks.trigger(hook.event, event(hour + "-" + i));
    await hooks.settle();
    expect(store.fires(hook.id)).toHaveLength(Math.min(20, (hour + 1) * 6));
    clock += 3_600_001;
  }
  clock += 86_400_000;
  db.updateSettings({ hooksEnabled: false });
  hooks.trigger(hook.event, event("off"));
  expect(store.hook(hook.id)?.firedCount).toBe(20);
  db.updateSettings({ hooksEnabled: true });
  hooks.trigger(hook.event, event("on"));
  await hooks.settle();
  expect(store.hook(hook.id)?.firedCount).toBe(21);
  expect(store.fires(hook.id)[0]?.outcome).toMatchObject({ ok: true, kind: "note" });
  store.deleteHook(hook.id);
  expect(store.fires(hook.id)).toEqual([]);
});

test("a recursive order ends at depth two on both same and new sessions", async () => {
  const { db, store, hooks, orch, claude } = start();
  const project = db.upsertProject({ id: "p", name: "Test", path: dir, defaultAgent: "claude", gitBranch: null });
  for (const target of ["new", "same"]) {
    const before = claude.turns.length;
    const hook = store.saveHook(hookDraft(db, { ...note, action: { kind: "order", target, order: "Review" } }, "by hand", undefined, orch.unattendedAgents()));
    const { turnPromise } = await orch.createSession({ projectId: project.id, agentType: "claude", prompt: "Start" });
    await turnPromise;
    for (let i = 0; i < 5; i++) {
      await hooks.settle();
      await Bun.sleep(5);
    }
    const fires = store.fires(hook.id);
    expect(fires.map(fire => fire.outcome.ok)).toEqual([true, true]);
    expect(claude.turns.length - before).toBe(3);
    expect(db.getSession(fires[0]!.outcome.sessionId!)?.hookDepth).toBe(2);
    store.deleteHook(hook.id);
  }
});

test("a timeout retains bounded diagnostics and never starts another order", async () => {
  const { claude } = start();
  const result = await runHookCommand("printf '%3000d' 1; sleep 6", dir, undefined, 120);
  expect(result).toMatchObject({ kind: "command", ok: false, exitCode: null, detail: "Command timed out" });
  expect(result.output?.length).toBe(2000);
  expect(claude.turns).toEqual([]);
});

test("goal continuation preserves hook depth until an explicit manual order", async () => {
  const { db, orch } = start();
  const { session } = await orch.createSession({ cwd: dir, agentType: "claude" });
  db.automations.setDepth(session.id, 2);
  await orch.sendMessageToSession(session.id, "Continue", { goalTurn: true }).turnPromise;
  expect(db.getSession(session.id)?.hookDepth).toBe(2);
  await orch.sendMessageToSession(session.id, "An independent order").turnPromise;
  expect(db.getSession(session.id)?.hookDepth).toBe(0);
});

test("failed hooks retain a bounded masked reason", async () => {
  const { db, orch, store, hooks } = start();
  const { session } = await orch.createSession({ cwd: dir, agentType: "claude" });
  const hook = store.saveHook(hookDraft(db, { ...note, action: { kind: "order", target: "same", order: "Continue" } }, "test", undefined, orch.unattendedAgents()));
  const missing = { ...session, id: "gone", projectId: "missing" };
  hooks.trigger(hook.event, { ...event("failure"), session: missing, projectId: "missing" });
  await hooks.settle();
  expect(store.fires(hook.id)[0]?.outcome).toMatchObject({ ok: false, detail: "Project missing" });
  const notification = store.saveHook(hookDraft(db, { ...note, action: { kind: "notify", text: "Check" } }, "test", undefined, orch.unattendedAgents()));
  hooks.notify = async () => { throw new Error("diagnostic ".repeat(100) + "token=syntheticsecret123456789 failure"); };
  hooks.trigger(notification.event, event("notification-failure"));
  await hooks.settle();
  const outcome = store.fires(notification.id)[0]!.outcome;
  expect(outcome.ok).toBe(false);
  expect(outcome.detail?.length).toBe(500);
  expect(outcome.detail).toContain("token=********");
  expect(outcome.detail).not.toContain("syntheticsecret123456789");
});

test("templates are data, preserve raw arguments, and cannot shadow any built-in or alias", async () => {
  const { db, store, orch, claude } = start();
  expect(resolveCommand("{2}\n{1} {9} {args} {0}", "$1  {2}")).toBe("{2}\n$1  $1  {2} {0}");
  for (const name of ["goal", "loop", "skill", "pause", "resume", "stop", "retry", "close", "archive", "help"]) {
    expect(() => commandDraft(db, { name, template: "a" }, "test", undefined, orch.unattendedAgents())).toThrow("Reserved");
  }
  const commands = join(dir, ".claude", "commands");
  mkdirSync(commands, { recursive: true });
  const path = join(commands, "review.md");
  writeFileSync(path, "---\nname: re check\ndescription: Check again\n---\nCheck $ARGUMENTS\nStart with {1}");
  expect(orch.importCommand(join(dir, "test.sqlite"))).toBeNull();
  const item = orch.importCommand(path)!;
  expect(item).toMatchObject({ name: "re-check", template: "Check {args}\nStart with {1}" });
  expect(() => orch.importCommand(path)).toThrow("already exists");
  const { session } = await orch.createSession({ cwd: dir, agentType: "claude" });
  const result = await orch.runSessionCommand(session.id, "/RE-check $(date)  input");
  expect(result?.ok).toBe(true);
  expect(claude.turns[0]?.prompt).toContain("Check $(date)  input\nStart with $(date)");
  store.saveCommand(commandDraft(db, { enabled: false }, "test", item, orch.unattendedAgents()));
  expect(await orch.runSessionCommand(session.id, "/re-check abc")).toBeNull();
  for (const path of ["/api/hooks", "/api/commands/import"]) {
    expect(isRemotePathAllowed("GET", path)).toBe(true);
    for (const method of ["POST", "PATCH", "DELETE"]) expect(isRemotePathAllowed(method, path)).toBe(false);
  }
});

test("voice proposals display the command, require subsequent approval and cannot be replayed", async () => {
  const { db, orch, store } = start();
  const assistant = new AssistantSupervisor(orch, { now: () => clock });
  const approve = async (id: string) => {
    const args = { id, accepted: true };
    expect((await assistant.executeTool("confirm_action", args)).ok).toBe(false);
    clock += 1000;
    db.addAssistantMessage({ role: "user", source: "text", language: "en", text: "Yes", speechText: null });
    expect((await assistant.executeTool("confirm_action", args)).ok).toBe(true);
    expect((await assistant.executeTool("confirm_action", args)).ok).toBe(false);
  };
  expect((await assistant.executeTool("create_hook", note)).ok).toBe(true);
  expect(store.hooks()[0]?.createdFrom).toBe("voice");
  const proposal = await assistant.executeTool("create_hook", { ...note, name: "Test", action: { kind: "command", command: "pwd" } });
  expect(proposal.result).toMatchObject({ waiting: true });
  expect(assistant.getPendingProposal()?.detail).toContain("pwd");
  expect(store.hooks()).toHaveLength(1);
  await approve((proposal.result as { id: string }).id);
  expect(store.hooks()).toHaveLength(2);
  for (const [name, input] of [
    ["create_command", { name: "review", template: "Review {args}" }],
    ["delete_hook", { hook: "Test" }],
    ["delete_command", { command: "review" }],
  ] as const) {
    const result = await assistant.executeTool(name, input);
    expect(result.result).toMatchObject({ waiting: true });
    await approve((result.result as { id: string }).id);
  }
  expect(store.hooks()).toHaveLength(1);
  expect(store.commands()).toHaveLength(0);
});
