import { afterEach, describe, expect, test } from "bun:test";
import type { ProjectAction, ProjectActionsView, SessionRecord } from "@thinnytt/shared";
import { startQuietServer, type QuietServer } from "./support/quietServer";

const JOURNAL_PATH = (id: string) => `/api/projects/${id}/journal`;

describe("the routes of the actions", () => {
  let server: QuietServer | null = null;
  afterEach(async () => {
    await server?.stop();
    server = null;
  });

  const make = async (title: string, stage?: "tests"): Promise<{ recordId: string; action: ProjectAction }> => {
    server = await startQuietServer();
    const { record } = server.project("delta");
    // Details go with the stage alone: a stageless action launches with its title as its whole order.
    const res = await server.call("POST", `/api/projects/${record.id}/actions`, { title, details: stage ? "Two columns" : undefined, stage });
    expect(res.status).toBe(200);
    return { recordId: record.id, action: (await res.json()).action };
  };

  test("creates, reads, changes, moves and deletes an action", async () => {
    const { recordId, action } = await make("Add a tab", "tests");
    expect(action).toMatchObject({ status: "todo", position: 0, stage: "tests" });

    const listed = (await (await server!.call("GET", `/api/projects/${recordId}/actions`)).json()) as ProjectActionsView;
    expect(listed.actions.map((item) => item.id)).toEqual([action.id]);
    expect(listed.doneMore).toBe(0);

    const changed = (await (await server!.call("PATCH", `/api/actions/${action.id}`, { title: "Add two tabs" })).json()) as { action: ProjectAction };
    expect(changed.action.title).toBe("Add two tabs");
    expect((await server!.call("PATCH", `/api/actions/${action.id}`, { title: " " })).status).toBe(400);
    expect((await server!.call("PATCH", "/api/actions/no-such-action", { title: "x" })).status).toBe(404);

    const moved = (await (await server!.call("POST", `/api/actions/${action.id}/move`, { status: "review" })).json()) as ProjectActionsView;
    expect(moved.actions[0]?.status).toBe("review");
    expect((await server!.call("POST", `/api/actions/${action.id}/move`, { status: "nope" })).status).toBe(400);

    expect((await server!.call("DELETE", `/api/actions/${action.id}`)).status).toBe(200);
    expect((await server!.call("DELETE", `/api/actions/${action.id}`)).status).toBe(404);
    expect((await server!.call("POST", "/api/projects/no-such-project/actions", { title: "x" })).status).toBe(404);
    expect((await server!.call("POST", `/api/projects/${recordId}/actions`, { title: " " })).status).toBe(400);
  });

  test("clears the stage and the branch with null, and refuses an unknown stage", async () => {
    const { recordId, action } = await make("Tagged", "tests");
    const branched = (await (await server!.call("PATCH", `/api/actions/${action.id}`, { branch: "feat/tab" })).json()) as { action: ProjectAction };
    expect(branched.action.branch).toBe("feat/tab");

    // The console clears a chip by sending null: the field goes, it is not kept.
    const cleared = (await (await server!.call("PATCH", `/api/actions/${action.id}`, { stage: null, branch: null })).json()) as { action: ProjectAction };
    expect(cleared.action.stage).toBeNull();
    expect(cleared.action.branch).toBeNull();
    const listed = (await (await server!.call("GET", `/api/projects/${recordId}/actions`)).json()) as ProjectActionsView;
    expect(listed.actions[0]?.stage).toBeNull();
    expect(listed.actions[0]?.branch).toBeNull();

    expect((await server!.call("POST", `/api/projects/${recordId}/actions`, { title: "x", stage: "nope" })).status).toBe(400);
  });

  test("launches an action in a session of its project", async () => {
    const { action } = await make("Write the doc");
    const res = await server!.call("POST", `/api/actions/${action.id}/launch`);
    expect(res.status).toBe(200);
    const launched = (await res.json()) as { action: ProjectAction; session: SessionRecord };
    expect(launched.action).toMatchObject({ status: "doing", sessionId: launched.session.id });
    // The action carries no stage here: its order is its title.
    expect(server!.adapters.claude?.turns[0]?.prompt).toBe("Write the doc");
    expect((await server!.call("POST", "/api/actions/no-such-action/launch")).status).toBe(404);
  });

  test("carries the 409 of a launch while the session of the action is at work", async () => {
    const { action } = await make("At work");
    const first = (await (await server!.call("POST", `/api/actions/${action.id}/launch`)).json()) as { session: SessionRecord };
    // The quiet turn ends at once: wait until the session is at rest, then make it busy.
    for (let settle = 0; settle < 100; settle += 1) {
      const state = server!.db.getSession(first.session.id)?.status;
      if (state === "completed" || state === "idle") break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    server!.db.updateSession(first.session.id, { status: "running" });
    const again = await server!.call("POST", `/api/actions/${action.id}/launch`);
    expect(again.status).toBe(409);
    expect(((await again.json()) as { error: string }).error).toBeTruthy();
  });

  test("answers the journal with its counts", async () => {
    const { recordId } = await make("Count me");
    const path = JOURNAL_PATH(recordId);
    const { journal } = (await (await server!.call("GET", path)).json()) as { journal: { actions?: { todo: number; doing: number; review: number; done: number } } };
    expect(journal.actions).toEqual({ todo: 1, doing: 0, review: 0, done: 0 });
  });
});
