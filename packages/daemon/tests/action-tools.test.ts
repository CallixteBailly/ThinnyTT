import { afterEach, describe, expect, test } from "bun:test";
import { startQuietServer, type QuietServer } from "./support/quietServer";

describe("the tools of the actions", () => {
  let server: QuietServer | null = null;
  afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test("creates an action without launching anything, then lists the actions of its project", async () => {
    server = await startQuietServer();
    server.project("delta");
    server.project("omega");
    const created = await server.assistant.executeTool("create_action", { project: "Delta", title: "Add a tab", details: "Two columns", stage: "tests" });
    expect(created.ok).toBe(true);
    expect(server.adapters.claude?.turns).toHaveLength(0);

    const listed = await server.assistant.executeTool("list_actions", { project: "delta" });
    expect(listed.ok).toBe(true);
    const result = listed.result as {
      counts: { todo: number };
      doneMore?: number;
      actions: Array<{ id?: string; title: string; status: string; stage: string | null; branch?: string | null; session?: string | null }>;
    };
    expect(result.counts.todo).toBe(1);
    expect(result.doneMore).toBe(0);
    expect(result.actions).toEqual([{ id: expect.any(String), title: "Add a tab", status: "todo", stage: "tests", branch: null, session: null }]);
  });

  test("refuses what it cannot do, in words", async () => {
    server = await startQuietServer();
    server.project("delta");
    const untitled = await server.assistant.executeTool("create_action", { project: "delta", title: "  " });
    expect(untitled.ok).toBe(false);
    expect(untitled.action.summary).toContain("Title required");
    const unknown = await server.assistant.executeTool("create_action", { project: "nowhere", title: "x" });
    expect(unknown.ok).toBe(false);
    expect(unknown.action.summary).toContain("Unknown project");
    const noProject = await server.assistant.executeTool("list_actions", {});
    expect(noProject.ok).toBe(false);
    expect(noProject.action.summary).toContain("Project required");
    const noAction = await server.assistant.executeTool("move_action", { id: "nope", status: "done" });
    expect(noAction.ok).toBe(false);
    expect(noAction.action.summary).toContain("Action not found");
  });

  test("moves an action to another column", async () => {
    server = await startQuietServer();
    const { record } = server.project("delta");
    const action = server.db.createProjectAction({ projectId: record.id, title: "Thing" });
    const moved = await server.assistant.executeTool("move_action", { id: action.id, status: "doing" });
    expect(moved.ok).toBe(true);
    expect(server.db.getProjectAction(action.id)?.status).toBe("doing");
  });
});
