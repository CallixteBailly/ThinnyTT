import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SpecialistAgent, SpecialistsOverview } from "@thinnytt/shared";
import { startQuietServer, type QuietServer } from "./support/quietServer";

describe("the specialists written by hand", () => {
  let server: QuietServer | null = null;
  afterEach(async () => {
    await server?.stop();
    server = null;
  });
  const created = async (body: Record<string, unknown>) =>
    ((await (await server!.call("POST", "/api/specialists", body)).json()) as { specialist: SpecialistAgent }).specialist;

  test("creates one on standby, with a name and at least one trigger", async () => {
    server = await startQuietServer();
    const first = await created({ name: "Reviewer", domain: "Quality", mission: "Review a pull request", instructions: "Read the diff first.", triggers: ["review", "revue"], skills: [] });
    expect(first).toMatchObject({ name: "Reviewer", domain: "Quality", mission: "Review a pull request", instructions: "Read the diff first.", triggers: ["review", "revue"], state: "standby", tier: "balanced" });

    expect((await server!.call("POST", "/api/specialists", { name: "  ", triggers: ["x"] })).status).toBe(400);
    expect((await server!.call("POST", "/api/specialists", { name: "Lonely", triggers: [] })).status).toBe(400);
    const second = await created({ name: "Reviewer", triggers: ["r"] });
    expect(second.id).not.toBe(first.id);
  });

  test("changes what a specialist is by hand, and says how much a project used each one", async () => {
    server = await startQuietServer();
    const first = await created({ name: "Reviewer", triggers: ["review"] });
    const changed = ((await (await server!.call("PATCH", `/api/specialists/${first.id}`, { mission: "Review two", instructions: "Diff, then tests.", triggers: ["review", "pull request"], domain: "Reviews" })).json()) as { specialist: SpecialistAgent }).specialist;
    expect(changed).toMatchObject({ mission: "Review two", instructions: "Diff, then tests.", triggers: ["review", "pull request"], domain: "Reviews", name: "Reviewer", tier: "balanced" });
    expect((await server!.call("PATCH", `/api/specialists/no-such-one`, { mission: "x" })).status).toBe(404);

    // A skill that is not in the base is refused by name, as it is on creation.
    const unknownSkill = await server!.call("PATCH", `/api/specialists/${first.id}`, { skills: ["no-such-skill-at-all"] });
    expect(unknownSkill.status).toBe(400);
    expect(((await unknownSkill.json()) as { error: string }).error).toBe("Unknown skill: no-such-skill-at-all");

    const { record } = server.project("delta");
    const one = await server.orchestrator.createSession({ projectId: record.id, agentType: "claude", title: "One" });
    server.db.setSessionSpecialistId(one.session.id, first.id);
    await server.orchestrator.createSession({ projectId: record.id, agentType: "claude", title: "Two" });
    const overview = (await (await server!.call("GET", `/api/specialists?project=${record.id}`)).json()) as SpecialistsOverview;
    expect(overview.use).toEqual([{ specialistId: first.id, sessions: 1, lastAt: expect.any(String) }]);
    expect(((await (await server!.call("GET", "/api/specialists")).json()) as SpecialistsOverview).use).toBeUndefined();
  });

  test("a PATCH that empties the triggers is refused; one that carries none leaves them as they are", async () => {
    server = await startQuietServer();
    const one = await created({ name: "Reviewer", triggers: ["review"] });
    const empty = await server!.call("PATCH", `/api/specialists/${one.id}`, { triggers: [] });
    expect(empty.status).toBe(400);
    expect(((await empty.json()) as { error: string }).error).toBe("At least one trigger is needed");
    // Values that are not strings, filtered out, leave an empty list as well.
    expect((await server!.call("PATCH", `/api/specialists/${one.id}`, { triggers: [1, 2] })).status).toBe(400);
    const kept = ((await (await server!.call("PATCH", `/api/specialists/${one.id}`, { mission: "x" })).json()) as { specialist: SpecialistAgent }).specialist;
    expect(kept.triggers).toEqual(["review"]);
  });

  test("an empty line of work means the name, on an edit as on a creation", async () => {
    server = await startQuietServer();
    const one = await created({ name: "Reviewer", domain: "Quality", triggers: ["review"] });
    const emptied = ((await (await server!.call("PATCH", `/api/specialists/${one.id}`, { domain: "   " })).json()) as { specialist: SpecialistAgent }).specialist;
    expect(emptied.domain).toBe("Reviewer");
    const renamed = ((await (await server!.call("PATCH", `/api/specialists/${one.id}`, { domain: "", name: "Second" })).json()) as { specialist: SpecialistAgent }).specialist;
    expect(renamed.name).toBe("Second");
    expect(renamed.domain).toBe("Second");
  });

  test("a trigger or a skill written twice keeps one of each", async () => {
    server = await startQuietServer({ skillBaseDir: twoSkillBase() });
    const one = await created({ name: "Twice", triggers: ["mail", "mail", "  mail  ", "courriel"], skills: ["redis-caching", "redis-caching"] });
    expect(one.triggers).toEqual(["mail", "courriel"]);
    expect(one.skills).toEqual(["redis-caching"]);
    const changed = ((await (await server!.call("PATCH", `/api/specialists/${one.id}`, { triggers: ["review", "review"], skills: ["react-testing", "react-testing"] })).json()) as { specialist: SpecialistAgent }).specialist;
    expect(changed.triggers).toEqual(["review"]);
    expect(changed.skills).toEqual(["react-testing"]);
  });

  test("a failure of the base that is not a taken slug is not told as a name to change", async () => {
    server = await startQuietServer();
    const create = spyOn(server.orchestrator.db, "createSpecialist").mockImplementation(() => {
      throw new Error("no such table: specialists");
    });
    try {
      const answer = await server!.call("POST", "/api/specialists", { name: "Broken", triggers: ["x"] });
      expect(answer.status).toBe(500);
      expect(((await answer.json()) as { error: string }).error).toBe("no such table: specialists");
    } finally {
      create.mockRestore();
    }
  });
});

/** A base of two sources with one skill each, as project-orders.test.ts makes one. */
function twoSkillBase(): string {
  const dir = mkdtempSync(join(tmpdir(), "thinny-specialists-routes-"));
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

describe("the skills offered to a specialist designed on the spot", () => {
  let server: QuietServer | null = null;
  afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test("leave out what the project of the session set aside, and keep the others", async () => {
    server = await startQuietServer({ skillBaseDir: twoSkillBase() });
    const { record } = server.project("delta");
    const { session } = await server.orchestrator.createSession({ projectId: record.id, agentType: "claude", title: "One" });
    server.db.setProjectSkills(record.id, { sources: [], skills: [], excluded: ["redis-caching"] });
    // An order whose words answer both skills, and that names neither in full.
    const order = "caching and testing of components";
    const resolve = spyOn(server.orchestrator.specialists, "resolve").mockImplementation(async () => ({
      specialist: null as unknown as SpecialistAgent,
      created: false,
      designed: false,
    }));
    try {
      // The stub answers no specialist, so the call ends on it: the error must be that one, and only it.
      const thrown = await server.orchestrator.specialistForOrder(session, order).then(
        () => null,
        (error: unknown) => error,
      );
      expect(thrown).toBeInstanceOf(TypeError);
      expect((thrown as TypeError).message).toContain("null");
      // What the test reads is what the call offered to the stub.
      const offered = (resolve.mock.calls[0]?.[1] ?? []).map((entry) => entry.name);
      expect(offered).not.toContain("redis-caching");
      expect(offered).toContain("react-testing");
    } finally {
      resolve.mockRestore();
    }
  });
});
