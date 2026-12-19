import { afterEach, describe, expect, test } from "bun:test";
import type { ServerEvent } from "@thinnytt/shared";
import { startQuietServer, type QuietServer } from "./support/quietServer";

describe("the actions of a project in the orchestrator", () => {
  let server: QuietServer | null = null;
  afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test("launches an action in a new session, follows it, then reuses its session", async () => {
    server = await startQuietServer();
    const { record } = server.project("delta");
    const created = server.orchestrator.createAction(record.id, { title: "Add a tab", details: "Two columns", stage: "tests" });
    expect(created).toMatchObject({ ok: true, action: { status: "todo", position: 0 } });
    const action = (created as { action: { id: string } }).action;

    const launched = await server.orchestrator.launchAction(action.id);
    expect(launched).toMatchObject({ ok: true, action: { status: "doing" } });
    const session = (launched as { session: { id: string; projectId: string | null } }).session;
    expect(session.projectId).toBe(record.id);
    // The tag of the stage stays out of what the agent reads; the transcript keeps the order as sent.
    expect(server.adapters.claude?.turns.map((turn) => turn.prompt)).toEqual(["Add a tab\n\nTwo columns"]);
    expect(server.db.listMessages(session.id).find((message) => message.role === "user")?.content).toBe("#tests Add a tab\n\nTwo columns");

    // The quiet agent ended at once, without error: the action is in review at the next read.
    const view = await server.orchestrator.actionsOf(record.id);
    expect(view?.actions.map((item) => [item.id, item.status, item.sessionId])).toEqual([[action.id, "review", session.id]]);

    const again = await server.orchestrator.launchAction(action.id);
    expect(again).toMatchObject({ ok: true, session: { id: session.id } });
    expect(server.adapters.claude?.turns).toHaveLength(2);

    // The second turn ended at once too: the card is in review at the next read, and only a session
    // closed under a card in review makes it done.
    expect((await server.orchestrator.actionsOf(record.id))?.actions[0]).toMatchObject({ status: "review" });

    server.db.updateSession(session.id, { closedAt: new Date().toISOString(), status: "completed" });
    expect((await server.orchestrator.actionsOf(record.id))?.actions[0]).toMatchObject({ status: "done" });
  });

  test("refuses an action without a title, an unknown stage or status, and a launch while the session is at work", async () => {
    server = await startQuietServer();
    const { record } = server.project("epsilon");
    expect(server.orchestrator.createAction(record.id, { title: "  " })).toMatchObject({ ok: false });
    expect(server.orchestrator.createAction(record.id, { title: "x", stage: "nope" as never })).toMatchObject({ ok: false });
    expect(server.orchestrator.createAction("no-such-project", { title: "x" })).toBeNull();

    const action = (server.orchestrator.createAction(record.id, { title: "Write" }) as { action: { id: string; projectId: string } }).action;
    expect(await server.orchestrator.moveAction(action.id, "nope", null)).toMatchObject({ ok: false });
    const moved = await server.orchestrator.moveAction(action.id, "review", null);
    expect(moved).toMatchObject({ ok: true, view: { actions: [{ id: action.id, status: "review" }] } });

    const second = (server.orchestrator.createAction(record.id, { title: "Second" }) as { action: { id: string } }).action;
    const launched = (await server.orchestrator.launchAction(second.id)) as { session: { id: string } };
    server.db.updateSession(launched.session.id, { status: "running" });
    expect(await server.orchestrator.launchAction(second.id)).toMatchObject({ ok: false, status: 409 });
    expect(await server.orchestrator.launchAction("no-such-action")).toMatchObject({ ok: false, status: 404 });
  });

  test("moves by hand with a stamp the alignment respects, and deletes", async () => {
    server = await startQuietServer();
    const { record } = server.project("zeta");
    const action = (server.orchestrator.createAction(record.id, { title: "Thing" }) as { action: { id: string } }).action;
    const launched = (await server.orchestrator.launchAction(action.id)) as { session: { id: string } };
    await server.orchestrator.actionsOf(record.id);

    // Back to En cours by hand: the session is idle since before the move, the card stays where the hand put it.
    await server.orchestrator.moveAction(action.id, "doing", null);
    expect((await server.orchestrator.actionsOf(record.id))?.actions[0]?.status).toBe("doing");
    server.db.updateSession(launched.session.id, { closedAt: new Date().toISOString() });
    expect((await server.orchestrator.actionsOf(record.id))?.actions[0]?.status).toBe("review");

    expect(server.orchestrator.deleteAction(action.id)).toBe(true);
    expect(server.orchestrator.deleteAction(action.id)).toBe(false);
    expect((await server.orchestrator.actionsOf(record.id))?.actions).toEqual([]);
  });

  test("edits an action: an explicit null clears the branch, a key left out keeps it, and the refusals", async () => {
    server = await startQuietServer();
    const { record } = server.project("eta");
    const action = (server.orchestrator.createAction(record.id, { title: "Edit", details: "Before", stage: "tests", branch: "feat/edit" }) as { action: { id: string } }).action;
    expect(server.orchestrator.updateAction(action.id, { branch: null })).toMatchObject({
      ok: true,
      action: { branch: null, stage: "tests", details: "Before", title: "Edit" },
    });
    expect(server.orchestrator.updateAction(action.id, { details: "After" })).toMatchObject({ ok: true, action: { details: "After", branch: null, stage: "tests" } });
    // A stage or a branch that is nothing is written as nothing, never stored as a blank.
    expect(server.orchestrator.createAction(record.id, { title: "Blank stage", stage: "  " as never })).toMatchObject({ ok: true, action: { stage: null } });
    expect(server.orchestrator.updateAction(action.id, { stage: "" as never })).toMatchObject({ ok: true, action: { stage: null } });
    expect(server.orchestrator.updateAction(action.id, { title: "   " })).toMatchObject({ ok: false });
    expect(server.orchestrator.updateAction(action.id, { stage: "nope" as never })).toMatchObject({ ok: false });
    expect(server.orchestrator.updateAction("no-such-action", { title: "x" })).toBeNull();
  });

  test("restores every card when the order does not leave", async () => {
    server = await startQuietServer();
    const { record } = server.project("phi");
    const first = (server.orchestrator.createAction(record.id, { title: "First" }) as { action: { id: string } }).action;
    const second = (server.orchestrator.createAction(record.id, { title: "Second" }) as { action: { id: string } }).action;
    const original = server.orchestrator.sendMessageToSession.bind(server.orchestrator);
    server.orchestrator.sendMessageToSession = (() => {
      throw new Error("boom");
    }) as unknown as typeof original;
    try {
      expect(await server.orchestrator.launchAction(first.id)).toMatchObject({ ok: false, status: 409, error: "boom" });
    } finally {
      server.orchestrator.sendMessageToSession = original;
    }
    expect(server.adapters.claude?.turns).toHaveLength(0);
    // The whole list comes back: the failed move had renumbered Second to 0, the restore puts both
    // cards where they were. A card's link is whatever the snapshot held (null here); the session
    // the launch had opened itself is closed behind the failure, so no empty one stays around.
    const sessions = server.db.listSessions({ projectId: record.id });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.closedAt).not.toBeNull();
    const view = await server.orchestrator.actionsOf(record.id);
    expect(view?.actions.map((item) => [item.id, item.status, item.position, item.sessionId])).toEqual([
      [first.id, "todo", 0, null],
      [second.id, "todo", 1, null],
    ]);
  });

  test("refuses a second launch of the same action while the first is still opening its session", async () => {
    server = await startQuietServer();
    const { record } = server.project("chi");
    const action = (server.orchestrator.createAction(record.id, { title: "Race" }) as { action: { id: string } }).action;
    const [first, second] = await Promise.all([server.orchestrator.launchAction(action.id), server.orchestrator.launchAction(action.id)]);
    // The first call adds the id to the guard before its first await, so the second reads it before
    // anything else: one success, one 409, one order sent.
    expect(first).toMatchObject({ ok: true });
    expect(second).toMatchObject({ ok: false, status: 409, error: "Already launching" });
    expect(server.adapters.claude?.turns).toHaveLength(1);
  });

  test("keeps the last thirty done and counts the older ones apart", async () => {
    server = await startQuietServer();
    const db = server.db;
    const { record } = server.project("psi");
    const ids: string[] = [];
    for (let index = 0; index < 31; index += 1) {
      const created = server.orchestrator.createAction(record.id, { title: `Card ${index}` }) as { action: { id: string } };
      ids.push(created.action.id);
    }
    // Thirty-one cards marked done, each with its own moment: the oldest must be the one left out.
    const base = Date.parse("2026-12-17T09:00:00.000Z");
    db.saveProjectActions(
      ids.map((id, index) => ({
        ...db.getProjectAction(id)!,
        status: "done" as const,
        position: index,
        doneAt: new Date(base + index * 1000).toISOString(),
        updatedAt: new Date(base + index * 1000).toISOString(),
      })),
    );
    const view = await server.orchestrator.actionsOf(record.id);
    expect(view?.doneMore).toBe(1);
    expect(view?.actions).toHaveLength(30);
    expect((view?.actions ?? []).filter((item) => item.status === "done").map((item) => item.id)).toEqual(ids.slice(1).reverse());
  });

  test("tells the console of every write: one event a card, none twice, one of its own for a deletion", async () => {
    server = await startQuietServer();
    const { record } = server.project("iota");
    const events: ServerEvent[] = [];
    server.orchestrator.onEvent((event) => events.push(event));
    const ours = () => events.filter((event) => event.type === "project_action.updated" || event.type === "project_action.deleted");
    const first = (server.orchestrator.createAction(record.id, { title: "First" }) as { action: { id: string } }).action;
    const second = (server.orchestrator.createAction(record.id, { title: "Second" }) as { action: { id: string } }).action;
    expect(ours().map((event) => event.type)).toEqual(["project_action.updated", "project_action.updated"]);
    expect(ours()[0]?.payload).toMatchObject({ id: first.id, projectId: record.id, status: "todo", position: 0 });

    events.length = 0;
    server.orchestrator.updateAction(first.id, { branch: "feat/x" });
    expect(ours()).toMatchObject([{ type: "project_action.updated", payload: { id: first.id, branch: "feat/x" } }]);
    expect(ours()).toHaveLength(1);

    // Three cards in the column, the first one moved to the end: three renumbered cards, three events, none twice.
    const third = (server.orchestrator.createAction(record.id, { title: "Third" }) as { action: { id: string } }).action;
    events.length = 0;
    await server.orchestrator.moveAction(first.id, "todo", 2);
    expect(ours().map((event) => (event.payload as { id: string }).id).sort()).toEqual([first.id, second.id, third.id].sort());

    events.length = 0;
    expect(server.orchestrator.deleteAction(third.id)).toBe(true);
    expect(ours()).toEqual([{ type: "project_action.deleted", payload: { id: third.id, projectId: record.id } }]);
    events.length = 0;
    expect(server.orchestrator.deleteAction(third.id)).toBe(false);
    expect(ours()).toEqual([]);
  });

  test("counts in the journal what the alignment moved, before any read of the board", async () => {
    server = await startQuietServer();
    const { record } = server.project("kappa");
    const action = (server.orchestrator.createAction(record.id, { title: "Thing" }) as { action: { id: string } }).action;
    const orchestrator = server.orchestrator;
    const counts = async () => (await orchestrator.journalOf(record.id))?.actions;
    expect(await counts()).toEqual({ todo: 1, doing: 0, review: 0, done: 0 });
    await server.orchestrator.launchAction(action.id);
    // The quiet agent ended its turn at once, without error: the journal counts the card in En revue.
    expect(await counts()).toEqual({ todo: 0, doing: 0, review: 1, done: 0 });
  });
});
