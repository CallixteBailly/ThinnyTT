import { afterEach, describe, expect, test } from "bun:test";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { createDaemonServer, type DaemonServerHandle } from "../src/server";
import type { SkillCandidate } from "../src/skill-base";
import type { SpecialistDesign } from "../src/specialist-design";
import { SpecialistRegistry } from "../src/specialists";

/** An agent that writes down what it is asked, with which model, and answers what the test decides. */
class RecordingAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  /** Runnable unattended, so the tasks of these tests may run it. */
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES, unattended: true };
  public readonly prompts: string[] = [];
  public readonly models: Array<string | null | undefined> = [];
  public result: TurnResult = { ok: true, nativeSessionId: "native-1", outputText: "Done", summary: "Done" };

  constructor(agentType: AgentType) {
    this.agentType = agentType;
  }

  public async detect(): Promise<AgentAvailability> {
    return {
      agentType: this.agentType,
      installed: true,
      binaryPath: `/mock/${this.agentType}`,
      acpAvailable: false,
      version: "1.0.0",
    };
  }

  public async discoverSessions() {
    return [];
  }

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    this.prompts.push(opts.prompt);
    this.models.push(opts.model);
    const result = this.result;
    return { handle: { cancel: async () => undefined }, resultPromise: Promise.resolve(result) };
  }
}

const ORDER = "draft a reply to the newsletter";
const none: SkillCandidate[] = [];
const mail: SpecialistDesign = {
  name: "Email drafting",
  domain: "Writing and answering email",
  mission: "Draft, reply, shorten.",
  instructions: "Check the thread first",
  triggers: ["email", "draft", "reply", "newsletter"],
  skills: [],
  tier: "balanced",
};

let orchestrator: ThinnyOrchestrator | null = null;
let handle: DaemonServerHandle | null = null;

afterEach(async () => {
  if (handle) {
    await handle.stop();
    handle = null;
  }
  if (orchestrator) {
    await orchestrator.shutdown();
    orchestrator = null;
  }
});

/** An orchestrator on an empty database, its four agents recorded, without a skill base. */
async function build(): Promise<{ db: ThinnyDatabase; orchestrator: ThinnyOrchestrator; claude: RecordingAdapter }> {
  const db = new ThinnyDatabase(":memory:");
  const claude = new RecordingAdapter("claude");
  orchestrator = new ThinnyOrchestrator({
    db,
    autoDiscoverOnInit: false,
    adapters: {
      claude,
      zcode: new RecordingAdapter("zcode"),
      hermes: new RecordingAdapter("hermes"),
      acp: new RecordingAdapter("acp"),
    },
    skillBaseDir: "",
  });
  await orchestrator.init();
  return { db, orchestrator, claude };
}

describe("The registry of specialists", () => {
  test("an order of a line of work met for the first time writes a specialist, named by the words of the order", async () => {
    const db = new ThinnyDatabase(":memory:");
    const registry = new SpecialistRegistry(db);
    const routed = await registry.resolve(ORDER, none);
    expect(routed.created).toBe(true);
    expect(routed.designed).toBe(false);
    expect(routed.specialist).toMatchObject({
      name: "Draft a reply to the newsletter",
      tier: "balanced",
      state: "standby",
      createdFrom: ORDER,
      model: "",
      runtime: null,
    });
    expect(routed.specialist.triggers).toEqual(["draft", "reply", "newsletter"]);
    expect(db.listSpecialists()).toHaveLength(1);
  });

  test("a later order of that line is handed to the same specialist, without asking anyone", async () => {
    const db = new ThinnyDatabase(":memory:");
    const registry = new SpecialistRegistry(db);
    const first = await registry.resolve(ORDER, none);
    let asked = 0;
    registry.designer = async () => {
      asked += 1;
      return mail;
    };
    const again = await registry.resolve("draft a short reply", none);
    expect(again.specialist.id).toBe(first.specialist.id);
    expect(again.created).toBe(false);
    expect(again.designed).toBe(false);
    expect(asked).toBe(0);
    expect(db.listSpecialists()).toHaveLength(1);
  });

  test("a model writes the profile when one is there, with the skills and the tier it chose", async () => {
    const db = new ThinnyDatabase(":memory:");
    const registry = new SpecialistRegistry(db);
    const offered: SkillCandidate[] = [
      { name: "email-drafting", description: "Emails", source: "ecc", dir: "/s", file: "/s/SKILL.md", hasScripts: false, named: false },
    ];
    registry.designer = async (order, candidates) => ({ ...mail, skills: candidates.map((skill) => skill.name), tier: "fast" });
    const routed = await registry.resolve(ORDER, offered);
    expect(routed).toMatchObject({ created: true, designed: true });
    expect(routed.specialist).toMatchObject({
      name: "Email drafting",
      mission: "Draft, reply, shorten.",
      instructions: "Check the thread first",
      skills: ["email-drafting"],
      tier: "fast",
    });
    // The phrases the model named come first, then the words of the name and of the order.
    expect(routed.specialist.triggers.slice(0, 4)).toEqual(["email", "draft", "reply", "newsletter"]);
    expect(db.listSpecialists()[0]?.state).toBe("standby");
  });

  test("a model that fails, answers nothing usable, or answers too late, leaves the words of the order to write", async () => {
    const failing = new SpecialistRegistry(new ThinnyDatabase(":memory:"));
    failing.designer = async () => {
      throw new Error("no key");
    };
    expect(await failing.resolve(ORDER, none)).toMatchObject({ created: true, designed: false });

    const unusable = new SpecialistRegistry(new ThinnyDatabase(":memory:"));
    unusable.designer = async () => null;
    expect(await unusable.resolve(ORDER, none)).toMatchObject({ created: true, designed: false });

    const slow = new SpecialistRegistry(new ThinnyDatabase(":memory:"), { designTimeoutMs: 20 });
    slow.designer = () => new Promise<SpecialistDesign | null>((resolve) => setTimeout(() => resolve(mail), 200));
    const routed = await slow.resolve(ORDER, none);
    expect(routed).toMatchObject({ created: true, designed: false });
    expect(routed.specialist.name).toBe("Draft a reply to the newsletter");
  });

  test("a line of work met again under a name it knows wakes its specialist instead of writing a twin", async () => {
    const db = new ThinnyDatabase(":memory:");
    const registry = new SpecialistRegistry(db);
    registry.designer = async () => mail;
    const first = await registry.resolve(ORDER, none);
    db.updateSpecialist(first.specialist.id, { retiredAt: new Date().toISOString() });
    expect(registry.route("draft a reply to the team")).toBeNull();

    const again = await registry.resolve("draft a reply to the team", none);
    expect(again.specialist.id).toBe(first.specialist.id);
    expect(again.created).toBe(false);
    expect(db.listSpecialists(true)).toHaveLength(1);
    // Invoking it is what wakes it.
    db.recordSpecialistRun(first.specialist.id, new Date().toISOString());
    expect(db.getSpecialist(first.specialist.id)?.state).toBe("standby");
  });

  test("beyond the count kept awake, the specialists invoked least recently are forgotten", async () => {
    const db = new ThinnyDatabase(":memory:");
    const registry = new SpecialistRegistry(db, { liveMax: 2 });
    const a = await registry.resolve("draft a reply to the newsletter", none);
    const b = await registry.resolve("logo for the branding vector", none);
    const at = new Date().toISOString();
    db.recordSpecialistRun(a.specialist.id, at);
    db.recordSpecialistRun(b.specialist.id, at);
    const c = await registry.resolve("write the changelog of the release", none);
    // The one invoked first is forgotten; the one just written, never invoked yet, stays.
    expect(db.listSpecialists().map((specialist) => specialist.id).sort()).toEqual(
      [b.specialist.id, c.specialist.id].sort(),
    );
    expect(db.getSpecialist(a.specialist.id)?.state).toBe("retired");
    expect(db.listSpecialists(true)).toHaveLength(3);
  });
});

describe("The records of specialists", () => {
  test("one is working while a session it was handed to runs, and counted for each of its orders", async () => {
    const db = new ThinnyDatabase(":memory:");
    const specialist = db.createSpecialist({
      slug: "mail",
      name: "Email drafting",
      domain: "Email",
      triggers: ["email"],
      skills: [],
      runtime: null,
      model: "",
      tier: "balanced",
      createdFrom: "an order",
    });
    expect(specialist.state).toBe("standby");
    const session = db.createSession({
      projectId: null,
      projectName: "No project",
      agentType: "claude",
      cwd: "/tmp",
      title: "T",
      status: "running",
    });
    db.setSessionSpecialistId(session.id, specialist.id);
    expect(db.getSession(session.id)?.specialistId).toBe(specialist.id);
    expect(db.listSpecialists()[0]?.state).toBe("working");
    db.updateSession(session.id, { status: "completed" });
    expect(db.listSpecialists()[0]?.state).toBe("standby");

    db.recordSpecialistRun(specialist.id, "2026-12-15T10:00:00.000Z");
    db.recordSpecialistOutcome(specialist.id, false, 0.25, "2026-12-15T10:01:00.000Z");
    db.recordSpecialistOutcome(specialist.id, true, Number.NaN, "2026-12-15T10:02:00.000Z");
    expect(db.getSpecialist(specialist.id)).toMatchObject({ runs: 1, failures: 1, costUsd: 0.25 });
  });

  test("the owner changes the tier, the model, the name, or forgets it; an unknown tier is not kept", () => {
    const db = new ThinnyDatabase(":memory:");
    const specialist = db.createSpecialist({
      slug: "mail",
      name: "Email drafting",
      domain: "Email",
      triggers: [],
      skills: [],
      runtime: null,
      model: "",
      tier: "balanced",
      createdFrom: "",
    });
    const changed = db.updateSpecialist(specialist.id, { tier: "fast", model: "haiku", name: "  Mails  " });
    expect(changed).toMatchObject({ tier: "fast", model: "haiku", name: "Mails" });
    expect(db.updateSpecialist(specialist.id, { tier: "turbo" as never })).toMatchObject({ tier: "fast" });
    expect(db.updateSpecialist(specialist.id, { retiredAt: "2026-12-15T10:00:00.000Z" })?.state).toBe("retired");
    expect(db.updateSpecialist(specialist.id, { model: "opus" })?.state).toBe("retired");
    expect(db.updateSpecialist(specialist.id, { retiredAt: null })?.state).toBe("standby");
    expect(db.updateSpecialist("missing", { model: "opus" })).toBeNull();
  });

  test("the settings of the specialists are kept as booleans, and the port of the remote access as a port", () => {
    const db = new ThinnyDatabase(":memory:");
    expect(db.getSettings()).toMatchObject({
      specialistAgents: true,
      specialistModelChoice: true,
      remoteAccessEnabled: false,
      remoteAccessPort: 47322,
    });
    db.updateSettings({
      specialistAgents: "yes" as never,
      specialistModelChoice: false,
      remoteAccessEnabled: true,
      remoteAccessPort: 80,
    });
    expect(db.getSettings()).toMatchObject({
      specialistAgents: false,
      specialistModelChoice: false,
      remoteAccessEnabled: true,
      remoteAccessPort: 47322,
    });
    db.updateSettings({ remoteAccessPort: 52000 });
    expect(db.getSettings().remoteAccessPort).toBe(52000);
  });
});

describe("An order sent by the orchestrator", () => {
  test("goes to a specialist written for it, briefed before the order, with the model of its tier", async () => {
    const { db, orchestrator: orch, claude } = await build();
    const { session } = await orch.createSession({ agentType: "claude", title: "Mail" });
    const first = await orch.dispatchOrder(session.id, ORDER);
    await first.turnPromise;

    const specialist = first.specialist!;
    expect(specialist.createdFrom).toBe(ORDER);
    expect(db.getSession(session.id)?.specialistId).toBe(specialist.id);
    expect(claude.prompts[0]?.startsWith("[ThinnyTT specialist]\n")).toBe(true);
    expect(claude.prompts[0]).toContain('invoked as "Draft a reply to the newsletter", the specialist of:');
    expect(claude.prompts[0]?.trim().endsWith(ORDER)).toBe(true);
    const notes = db.listMessages(session.id).map((message) => message.content);
    expect(notes.filter((note) => note.startsWith("Specialist written for this line of work and invoked: "))).toEqual([
      "Specialist written for this line of work and invoked: Draft a reply to the newsletter (draft a reply to the newsletter)",
    ]);
    expect(claude.models[0]).toBe("sonnet");
    expect(db.getSpecialist(specialist.id)).toMatchObject({ runs: 1, failures: 0, state: "standby" });
  });

  test("a later order in the session keeps the specialist, said once in the transcript, and counts its failures", async () => {
    const { db, orchestrator: orch, claude } = await build();
    const { session } = await orch.createSession({ agentType: "claude", title: "Mail" });
    const first = await orch.dispatchOrder(session.id, ORDER);
    await first.turnPromise;

    const second = await orch.dispatchOrder(session.id, "draft a short reply");
    await second.turnPromise;
    expect(second.specialist?.id).toBe(first.specialist?.id);
    expect(claude.prompts[1]).toContain("[ThinnyTT specialist]");
    const said = db
      .listMessages(session.id)
      .map((message) => message.content)
      .filter((note) => note.startsWith("Specialist"));
    expect(said).toHaveLength(1);
    expect(db.getSpecialist(first.specialist!.id)?.runs).toBe(2);

    claude.result = { ok: false, nativeSessionId: "native-1", outputText: "", summary: "Boom", error: "Boom" };
    const third = await orch.dispatchOrder(session.id, "draft a last reply");
    await third.turnPromise;
    expect(db.getSpecialist(first.specialist!.id)).toMatchObject({ runs: 3, failures: 1 });
  });

  test("says in the transcript when an order hands a session over to a specialist it did not have", async () => {
    const { db, orchestrator: orch } = await build();
    db.createSpecialist({
      slug: "brand",
      name: "Branding",
      domain: "Logos and visual identity",
      triggers: ["logo", "branding", "vector"],
      skills: [],
      runtime: null,
      model: "",
      tier: "balanced",
      createdFrom: "an older order",
    });
    const { session } = await orch.createSession({ agentType: "claude", title: "Brand" });
    const routed = await orch.dispatchOrder(session.id, "draft a logo for the branding");
    await routed.turnPromise;
    expect(routed.specialist?.name).toBe("Branding");
    expect(db.listSpecialists()).toHaveLength(1);
    expect(db.listMessages(session.id).map((message) => message.content)).toContain(
      "Specialist invoked: Branding (Logos and visual identity)",
    );
  });

  test("an order sent on its own (a retry, a round of an objective) is briefed with the specialist the session keeps", async () => {
    const { db, orchestrator: orch, claude } = await build();
    const { session } = await orch.createSession({ agentType: "claude", title: "Mail" });
    const first = await orch.dispatchOrder(session.id, ORDER);
    await first.turnPromise;
    claude.result = { ok: false, nativeSessionId: "native-1", outputText: "", summary: "Boom", error: "Boom" };
    const failed = await orch.dispatchOrder(session.id, "draft a short reply");
    await failed.turnPromise;
    expect(db.getSession(session.id)?.status).toBe("error");

    const retried = orch.retrySession(session.id, "draft it again");
    expect(retried?.turnPromise).toBeDefined();
    await retried?.turnPromise;
    expect(claude.prompts.at(-1)).toContain('invoked as "Draft a reply to the newsletter"');
  });

  test("a session created with an order goes through the same dispatch", async () => {
    const { db, orchestrator: orch, claude } = await build();
    const { session, turnPromise } = await orch.createSession({ agentType: "claude", title: "Mail", prompt: ORDER });
    await turnPromise;
    expect(db.getSession(session.id)?.specialistId).toBe(db.listSpecialists()[0]?.id);
    expect(claude.prompts[0]).toContain("[ThinnyTT specialist]");
  });

  test("a scheduled task too, chosen before its session is marked", async () => {
    const { db, orchestrator: orch, claude } = await build();
    const task = orch.schedules.create({
      title: "Newsletter",
      prompt: ORDER,
      agentType: "claude",
      timing: { kind: "once", at: "2099-01-01T08:00:00Z" },
    });
    const run = await orch.schedules.runNow(task.id);
    expect(run?.status).toBe("completed");
    const session = db.getSession(run?.sessionId ?? "");
    expect(session?.specialistId).toBe(db.listSpecialists()[0]?.id);
    expect(claude.prompts[0]).toContain("[ThinnyTT specialist]");
  });

  test("and an order sent by the interface", async () => {
    const { db, orchestrator: orch } = await build();
    handle = await createDaemonServer({ port: 0, writeDaemonJson: false, orchestrator: orch });
    const { session } = await orch.createSession({ agentType: "claude", title: "Mail" });
    const response = await fetch(`http://127.0.0.1:${handle.port}/api/sessions/${session.id}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${handle.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: ORDER }),
    });
    expect(response.status).toBe(202);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(db.getSession(session.id)?.specialistId).toBe(db.listSpecialists()[0]?.id);
  });
});

describe("The model a specialist starts with", () => {
  test("yields to the model the settings give the tool, and to the one the session was given", async () => {
    const { db, orchestrator: orch, claude } = await build();
    db.updateSettings({ agentModels: { claude: "glm-5.4", zcode: "", hermes: "", acp: "", codex: "", thinny: "" } });
    const { session } = await orch.createSession({ agentType: "claude", title: "Mail" });
    const toolChoice = await orch.dispatchOrder(session.id, ORDER);
    await toolChoice.turnPromise;
    expect(claude.models.at(-1)).toBe("glm-5.4");

    db.updateSettings({ agentModels: { claude: "", zcode: "", hermes: "", acp: "", codex: "", thinny: "" } });
    const chosen = await orch.createSession({ agentType: "claude", model: "glm-4.7", title: "Chosen", prompt: "deploy the doc and the changelog" });
    await chosen.turnPromise;
    expect(claude.models.at(-1)).toBe("glm-4.7");
  });

  test("follows the tier while the owner left the choice open, and stops when the setting says so", async () => {
    const { db, orchestrator: orch, claude } = await build();
    db.createSpecialist({
      slug: "brand",
      name: "Branding",
      domain: "Logos",
      triggers: ["logo", "branding", "vector"],
      skills: [],
      runtime: null,
      model: "",
      tier: "fast",
      createdFrom: "",
    });
    const { session } = await orch.createSession({ agentType: "claude", title: "Brand" });
    const fast = await orch.dispatchOrder(session.id, "draft a logo for the branding");
    await fast.turnPromise;
    expect(claude.models.at(-1)).toBe("haiku");

    // The model chosen by hand for the specialist stands over its tier.
    db.updateSpecialist(fast.specialist!.id, { model: "opus" });
    const byHand = await orch.dispatchOrder(session.id, "draw a logo and a vector");
    await byHand.turnPromise;
    expect(claude.models.at(-1)).toBe("opus");

    db.updateSettings({ specialistModelChoice: false });
    const closed = await orch.dispatchOrder(session.id, "draw another logo, more branding");
    await closed.turnPromise;
    expect(claude.models.at(-1)).toBeNull();
  });
});

describe("Orders kept from going to a specialist", () => {
  test("no specialist is written or invoked, not even the one a session keeps", async () => {
    const { db, orchestrator: orch, claude } = await build();
    const { session } = await orch.createSession({ agentType: "claude", title: "Mail" });
    const first = await orch.dispatchOrder(session.id, ORDER);
    await first.turnPromise;
    expect(db.listSpecialists()).toHaveLength(1);

    db.updateSettings({ specialistAgents: false });
    const kept = await orch.dispatchOrder(session.id, "draft a short reply");
    await kept.turnPromise;
    expect(kept.specialist).toBeNull();
    expect(claude.prompts.at(-1)).toBe("draft a short reply");

    const { session: other } = await orch.createSession({ agentType: "claude", title: "Other" });
    const fresh = await orch.dispatchOrder(other.id, "book a table for two");
    await fresh.turnPromise;
    expect(fresh.specialist).toBeNull();
    expect(db.listSpecialists()).toHaveLength(1);
    expect(db.getSession(other.id)?.specialistId).toBeNull();
  });
});

describe("The routes of the specialists", () => {
  test("the list with what each tool can start with, then the changes of the owner", async () => {
    const { db, orchestrator: orch } = await build();
    const { session } = await orch.createSession({ agentType: "claude", title: "Mail" });
    const first = await orch.dispatchOrder(session.id, ORDER);
    await first.turnPromise;
    handle = await createDaemonServer({ port: 0, writeDaemonJson: false, orchestrator: orch });
    const base = `http://127.0.0.1:${handle.port}`;
    const headers = { Authorization: `Bearer ${handle.token}`, "Content-Type": "application/json" };

    const list = await (await fetch(`${base}/api/specialists`, { headers })).json();
    expect(list.enabled).toBe(true);
    expect(list.modelChoice).toBe(true);
    expect(list.models.claude.slice(0, 3)).toEqual(["haiku", "sonnet", "opus"]);
    expect(list.models.zcode).toContain("glm-5.4");
    expect(list.specialists).toHaveLength(1);

    const id = first.specialist!.id;
    const patched = await (
      await fetch(`${base}/api/specialists/${id}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ tier: "fast", model: "glm-4.7", tierTypo: "turbo" }),
      })
    ).json();
    expect(patched.specialist).toMatchObject({ tier: "fast", model: "glm-4.7" });

    const forgotten = await (await fetch(`${base}/api/specialists/${id}`, { method: "DELETE", headers })).json();
    expect(forgotten.specialist.state).toBe("retired");
    const woken = await (
      await fetch(`${base}/api/specialists/${id}`, { method: "PATCH", headers, body: JSON.stringify({ retired: false }) })
    ).json();
    expect(woken.specialist.state).toBe("standby");

    expect((await fetch(`${base}/api/specialists/missing`, { method: "DELETE", headers })).status).toBe(404);
    expect((await fetch(`${base}/api/specialists`)).status).toBe(401);
  });
});
