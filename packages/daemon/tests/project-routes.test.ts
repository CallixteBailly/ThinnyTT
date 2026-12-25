import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType, type ProjectRecord } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { AssistantSupervisor } from "../src/assistant";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { SkillBase } from "../src/skill-base";
import { createDaemonServer, type DaemonServerHandle } from "../src/server";

/** An agent that ends each turn at once: nothing real is launched here. */
class QuietAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES };

  public constructor(agentType: AgentType) {
    this.agentType = agentType;
  }

  public async detect(): Promise<AgentAvailability> {
    return { agentType: this.agentType, installed: true, binaryPath: "/mock/agent", acpAvailable: false, version: "1.0.0" };
  }

  public async discoverSessions() {
    return [];
  }

  public startOrContinueTurn(_opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve({ ok: true, nativeSessionId: null, outputText: "Done.", summary: "Done." }),
    };
  }
}

describe("the routes of a project: its skills and its memory", () => {
  const handles: DaemonServerHandle[] = [];
  let orchestrator: ThinnyOrchestrator | null = null;

  afterEach(async () => {
    for (const handle of handles.splice(0)) await handle.stop();
    if (orchestrator) {
      await orchestrator.shutdown();
      orchestrator = null;
    }
  });

  /** A base of two sources with one skill each: enough to see what a project narrows. */
  function twoSkillBase(): string {
    const dir = mkdtempSync(join(tmpdir(), "thinny-project-routes-"));
    const skills = [
      ["alpha", "redis-caching", "Caching patterns with Redis for session storage"],
      ["beta", "react-testing", "Testing React components with a testing library"],
    ] as const;
    for (const [source, name, description] of skills) {
      mkdirSync(join(dir, source, name), { recursive: true });
      writeFileSync(join(dir, source, "SOURCE.json"), JSON.stringify({ id: source, name: source }));
      writeFileSync(
        join(dir, source, name, "SKILL.md"),
        `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`,
      );
    }
    return dir;
  }

  async function startServer(skillBase?: SkillBase) {
    const db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: new QuietAdapter("claude"), hermes: new QuietAdapter("hermes") },
      ...(skillBase ? { skillBase } : {}),
    });
    await orchestrator.init();
    const handle = await createDaemonServer({
      port: 0,
      writeDaemonJson: false,
      uiDir: "",
      orchestrator,
      assistant: new AssistantSupervisor(orchestrator, { memory: true }),
      computerUseSocket: false,
    });
    handles.push(handle);
    const headers = {
      Authorization: `Bearer ${handle.token}`,
      "Content-Type": "application/json",
    };
    const alpha = db.upsertProject({ name: "alpha", path: "/tmp/projects/alpha", defaultAgent: "claude", gitBranch: null });
    const beta = db.upsertProject({ name: "beta", path: "/tmp/projects/beta", defaultAgent: "claude", gitBranch: null });
    return { db, baseUrl: handle.baseUrl, headers, alpha, beta };
  }

  const call = (baseUrl: string, headers: Record<string, string>, method: string, path: string, body?: unknown) =>
    fetch(`${baseUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });

  test("sets what a project works with, cleaned, and the list of the projects carries it", async () => {
    const { baseUrl, headers, alpha } = await startServer();
    const res = await call(baseUrl, headers, "PATCH", `/api/projects/${alpha.id}/skills`, {
      skills: { sources: ["ecc", "ecc", 7], skills: [" tdd-workflow "] },
    });
    expect(res.status).toBe(200);
    const { project } = (await res.json()) as { project: ProjectRecord };
    expect(project.skills).toEqual({ sources: ["ecc"], skills: ["tdd-workflow"] });

    const list = (await (await call(baseUrl, headers, "GET", "/api/projects")).json()) as { projects: ProjectRecord[] };
    expect(list.projects.find((item) => item.id === alpha.id)!.skills).toEqual({ sources: ["ecc"], skills: ["tdd-workflow"] });

    const missing = await call(baseUrl, headers, "PATCH", "/api/projects/no-such-project/skills", { skills: {} });
    expect(missing.status).toBe(404);
  });

  test("keeps, reads and forgets the facts of one project, apart from the user and from the other projects", async () => {
    const { baseUrl, headers, alpha, beta } = await startServer();
    const kept = await call(baseUrl, headers, "POST", `/api/projects/${alpha.id}/memory`, {
      text: "The project tests with Bun.",
    });
    expect(kept.status).toBe(201);
    const { fact } = (await kept.json()) as { fact: { id: string; text: string; projectId: string | null } };
    expect(fact.text).toBe("The project tests with Bun.");
    expect(fact.projectId).toBe(alpha.id);

    const read = (await (
      await call(baseUrl, headers, "GET", `/api/projects/${alpha.id}/memory`)
    ).json()) as { facts: { text: string }[] };
    expect(read.facts.map((item) => item.text)).toEqual(["The project tests with Bun."]);

    // The fact of a project is not forgotten from another project.
    const elsewhere = await call(baseUrl, headers, "DELETE", `/api/projects/${beta.id}/memory/${fact.id}`);
    expect(elsewhere.status).toBe(404);

    // What the assistant knows about the user says nothing of it.
    const memory = (await (await call(baseUrl, headers, "GET", "/api/assistant/memory")).json()) as { facts: unknown[] };
    expect(memory.facts).toEqual([]);

    const all = await call(baseUrl, headers, "DELETE", `/api/projects/${alpha.id}/memory`);
    expect(await all.json()).toEqual({ cleared: 1 });
    const empty = (await (
      await call(baseUrl, headers, "GET", `/api/projects/${alpha.id}/memory`)
    ).json()) as { facts: unknown[] };
    expect(empty.facts).toEqual([]);

    const one = await call(baseUrl, headers, "POST", `/api/projects/${alpha.id}/memory`, { text: "Ships on Fridays." });
    const { fact: second } = (await one.json()) as { fact: { id: string } };
    const gone = await call(baseUrl, headers, "DELETE", `/api/projects/${alpha.id}/memory/${second.id}`);
    expect(await gone.json()).toEqual({ ok: true });
  });

  test("answers the journal of a project, and nothing for a project that is not there", async () => {
    const { baseUrl, headers, alpha } = await startServer();
    const res = await call(baseUrl, headers, "GET", `/api/projects/${alpha.id}/journal`);
    expect(res.status).toBe(200);
    const { journal } = (await res.json()) as {
      journal: {
        projectId: string;
        running: unknown[];
        waiting: unknown[];
        done: unknown[];
        moreDone: number;
        memoryNotes: number;
        git: boolean;
      };
    };
    expect(journal.projectId).toBe(alpha.id);
    expect(journal.running).toEqual([]);
    expect(journal.waiting).toEqual([]);
    expect(journal.done).toEqual([]);
    expect(journal.moreDone).toBe(0);
    expect(journal.memoryNotes).toBe(0);
    // The folder of the project is not on the disk: no repository to read.
    expect(journal.git).toBe(false);
    const missing = await call(baseUrl, headers, "GET", "/api/projects/no-such-project/journal");
    expect(missing.status).toBe(404);
  });

  test("refuses a fact that gives a key away, and answers nothing for a project that is not there", async () => {
    const { baseUrl, headers, alpha } = await startServer();
    const refused = await call(baseUrl, headers, "POST", `/api/projects/${alpha.id}/memory`, {
      text: "The API key is sk-live-0123456789abcdef",
    });
    expect(refused.status).toBe(400);
    const nothing = await call(baseUrl, headers, "POST", "/api/projects/no-such-project/memory", { text: "A note." });
    expect(nothing.status).toBe(404);
    const unreadable = await call(baseUrl, headers, "GET", "/api/projects/no-such-project/memory");
    expect(unreadable.status).toBe(404);
  });

  test("exports what is kept about the projects with the memory, and an import gives it all back", async () => {
    const source = await startServer();
    const sourceOrchestrator = orchestrator!;
    try {
      await call(source.baseUrl, source.headers, "POST", `/api/projects/${source.alpha.id}/memory`, {
        text: "The project tests with Bun.",
      });
      source.db.addAssistantFactItem({
        text: "The user lives in Rennes.",
        source: "user",
        stage: "observed",
        expiresAt: "2027-01-01T23:59:59.000Z",
      });

      const res = await call(source.baseUrl, source.headers, "GET", "/api/assistant/memory/export");
      expect(res.status).toBe(200);
      const md = await res.text();
      expect(md).toContain("## Projets\n\n### alpha\n\n_Dossier : /tmp/projects/alpha_\n\n- The project tests with Bun.\n");
      expect(md).toContain("- The user lives in Rennes. (observed, expire 2027-01-01)");
      // beta keeps nothing: it is not named.
      expect(md).not.toContain("### beta");

      // A base that holds nothing yet, with the same projects: every note goes back where it was,
      // with its stage and its day of expiry.
      const target = await startServer();
      const imported = await call(target.baseUrl, target.headers, "POST", "/api/assistant/memory/import", { text: md });
      expect(imported.status).toBe(200);
      const answer = (await imported.json()) as { added: number; kept: number; projects: unknown };
      expect(answer.added).toBe(2);
      expect(answer.kept).toBe(0);
      expect(answer.projects).toEqual({
        restored: [{ id: target.alpha.id, name: "alpha", added: 1 }],
        unknown: [],
      });
      type Note = {
        id: string;
        text: string;
        stage: string | null;
        expiresAt: string | null;
        mentionCount: number;
        updatedAt: string;
      };
      const notesOf = async (projectId: string) =>
        (
          (await (await call(target.baseUrl, target.headers, "GET", `/api/projects/${projectId}/memory`)).json()) as {
            facts: Note[];
          }
        ).facts;
      const memoryOf = async () =>
        ((await (await call(target.baseUrl, target.headers, "GET", "/api/assistant/memory")).json()) as { facts: Note[] })
          .facts;
      const notes = await notesOf(target.alpha.id);
      expect(notes.map((item) => item.text)).toEqual(["The project tests with Bun."]);
      const memory = await memoryOf();
      expect(memory.map((item) => [item.text, item.stage, item.expiresAt])).toEqual([
        ["The user lives in Rennes.", "observed", "2027-01-01T23:59:59.000Z"],
      ]);

      // The same export into the base it already filled: nothing is written again, nothing is touched.
      const again = await call(target.baseUrl, target.headers, "POST", "/api/assistant/memory/import", { text: md });
      expect((await again.json()) as { added: number; kept: number; projects: unknown }).toMatchObject({
        added: 0,
        kept: 2,
        projects: { restored: [], unknown: [] },
      });
      expect(await notesOf(target.alpha.id)).toEqual(notes);
      expect(await memoryOf()).toEqual(memory);
    } finally {
      await sourceOrchestrator.shutdown();
    }
  });

  test("reads an export of ThinnyTT whole, and keeps the limit of a list for a text pasted from elsewhere", async () => {
    const { baseUrl, headers, alpha } = await startServer();
    const count = async (text: string) => {
      const res = await call(baseUrl, headers, "POST", "/api/assistant/memory/import", { text });
      expect(res.status).toBe(200);
      const answer = (await res.json()) as { added: number; projects: { restored: { added: number }[] } };
      return { added: answer.added, onAlpha: answer.projects.restored[0]?.added ?? 0 };
    };
    const souvenirs = Array.from({ length: 120 }, (_, index) => `- Note number ${index + 1} of the memories.`).join("\n");
    const notes = Array.from({ length: 40 }, (_, index) => `- Note number ${index + 1} of the project.`).join("\n");
    const projects = ["## Projets", "### alpha", "_Dossier : /tmp/projects/alpha_", notes].join("\n");

    // An export of ThinnyTT, known by its first line: everything comes back, the projects included.
    const exported = ["# Mémoire ThinnyTT (2026-12-16)", "", "## Souvenirs", souvenirs, "", projects].join("\n");
    expect(await count(exported)).toEqual({ added: 160, onAlpha: 40 });

    // The same shape without that first line is a list pasted from elsewhere: cut like a list.
    const pastedMemories = Array.from({ length: 120 }, (_, index) => `- Memory number ${index + 1} of a pasted list.`).join("\n");
    const pastedNotes = Array.from({ length: 40 }, (_, index) => `- Memory number ${index + 1} of a pasted project.`).join("\n");
    const pasted = [
      "## À propos",
      pastedMemories,
      "",
      "## Projets",
      "### alpha",
      "_Dossier : /tmp/projects/alpha_",
      pastedNotes,
    ].join("\n");
    expect(await count(pasted)).toEqual({ added: 80, onAlpha: 0 });
  });

  test("an import says which projects it could not find, and keeps their notes away from the user", async () => {
    const { baseUrl, headers, alpha } = await startServer();
    const text = [
      "## Projets",
      "### delta",
      "_Dossier : /tmp/projects/delta_",
      "- The delta project runs on Bun.",
      "### alpha",
      "_Dossier : /an/old/place/alpha_",
      "- Ships on Fridays.",
      "",
      "## À propos",
      "- The user lives in Rennes.",
    ].join("\n");
    const res = await call(baseUrl, headers, "POST", "/api/assistant/memory/import", { text });
    expect(res.status).toBe(200);
    const answer = (await res.json()) as { added: number; kept: number; projects: unknown };
    // alpha is found by its name alone: its folder moved since the export.
    expect(answer.added).toBe(2);
    expect(answer.kept).toBe(0);
    expect(answer.projects).toEqual({
      restored: [{ id: alpha.id, name: "alpha", added: 1 }],
      unknown: [{ name: "delta", path: "/tmp/projects/delta", notes: 1 }],
    });
    const notes = (await (
      await call(baseUrl, headers, "GET", `/api/projects/${alpha.id}/memory`)
    ).json()) as { facts: { text: string }[] };
    expect(notes.facts.map((item) => item.text)).toEqual(["Ships on Fridays."]);
    const memory = (await (await call(baseUrl, headers, "GET", "/api/assistant/memory")).json()) as {
      facts: { text: string }[];
    };
    expect(memory.facts.map((item) => item.text)).toEqual(["The user lives in Rennes."]);
  });

  test("answers, for the composer, with the skills a project will get an order", async () => {
    const dir = twoSkillBase();
    try {
      const { baseUrl, headers, alpha } = await startServer(new SkillBase(dir, () => "/usr/bin:/bin"));
      const order = "configure sentinel failover for the session storage cache";
      const names = async (project?: string) => {
        const scope = project ? `&project=${encodeURIComponent(project)}` : "";
        const res = await call(baseUrl, headers, "GET", `/api/skills/match?q=${encodeURIComponent(order)}${scope}`);
        expect(res.status).toBe(200);
        return ((await res.json()) as { skills: { name: string }[] }).skills.map((skill) => skill.name);
      };
      // With no project chosen: what the order calls for in the whole base, project or not.
      expect(await names()).toEqual(["redis-caching"]);
      expect(await names(alpha.id)).toEqual(["redis-caching"]);

      // The single skill of the project first, then what the order calls for in the ticked source alone.
      const narrowed = await call(baseUrl, headers, "PATCH", `/api/projects/${alpha.id}/skills`, {
        skills: { sources: ["alpha"], skills: ["react-testing"] },
      });
      expect(narrowed.status).toBe(200);
      expect(await names(alpha.id)).toEqual(["react-testing", "redis-caching"]);
      // A session of no project, or a project that is not there, still gets the whole base.
      expect(await names()).toEqual(["redis-caching"]);
      expect(await names("no-such-project")).toEqual(["redis-caching"]);

      // A source that has nothing for this order: the single skill is left, and nothing else.
      const elsewhere = await call(baseUrl, headers, "PATCH", `/api/projects/${alpha.id}/skills`, {
        skills: { sources: ["beta"], skills: [] },
      });
      expect(elsewhere.status).toBe(200);
      expect(await names(alpha.id)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
