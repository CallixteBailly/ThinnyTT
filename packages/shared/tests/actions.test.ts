import { describe, expect, test } from "bun:test";
import { STAGE_TAGS, actionOrder, alignActions, countActions, nextActionStatus, nextPosition, placeAction, type ProjectAction, type SessionForAction } from "../src/index";

const action = (id: string, status: ProjectAction["status"], extra: Partial<ProjectAction> = {}): ProjectAction => ({
  id, projectId: "p", title: id, details: "", status, stage: null, branch: null, sessionId: null, position: 0,
  createdAt: "2026-12-16T10:00:00.000Z", updatedAt: "2026-12-16T10:00:00.000Z", doneAt: null, ...extra,
});
const session = (id: string, status: string, extra: Partial<SessionForAction> = {}): SessionForAction => ({
  id, status, closedAt: null, archivedAt: null, statusSince: "2026-12-16T10:05:00.000Z", ...extra,
});

describe("an action follows its session", () => {
  test("passes to review when its session ended a turn since the launch, without error", () => {
    expect(nextActionStatus(action("a", "doing"), session("s", "idle"))).toBe("review");
    expect(nextActionStatus(action("a", "doing"), session("s", "completed"))).toBe("review");
    expect(nextActionStatus(action("a", "doing"), session("s", "running"))).toBeNull();
    expect(nextActionStatus(action("a", "doing"), session("s", "waiting_approval"))).toBeNull();
    expect(nextActionStatus(action("a", "doing"), session("s", "error"))).toBeNull();
  });

  test("stays while its session was idle before the launch, and passes to done once its session is closed or archived", () => {
    const launched = action("a", "doing", { updatedAt: "2026-12-16T11:00:00.000Z" });
    expect(nextActionStatus(launched, session("s", "idle", { statusSince: "2026-12-16T10:30:00.000Z" }))).toBeNull();
    expect(nextActionStatus(launched, session("s", "idle", { statusSince: null }))).toBeNull();
    expect(nextActionStatus(action("a", "review"), session("s", "idle"))).toBeNull();
    expect(nextActionStatus(action("a", "review"), session("s", "idle", { closedAt: "2026-12-16T12:00:00.000Z" }))).toBe("done");
    expect(nextActionStatus(action("a", "review"), session("s", "archived", { archivedAt: "2026-12-16T12:00:00.000Z" }))).toBe("done");
    expect(nextActionStatus(action("a", "todo"), session("s", "idle"))).toBeNull();
    expect(nextActionStatus(action("a", "done"), session("s", "idle"))).toBeNull();
  });

  test("aligns a list at once, and clears the link to a session that is gone", () => {
    const changed = alignActions(
      [action("a", "doing", { sessionId: "s1" }), action("b", "doing", { sessionId: "gone" }), action("c", "todo"), action("d", "review", { sessionId: "s2" })],
      [session("s1", "idle"), session("s2", "idle", { closedAt: "2026-12-16T10:06:00.000Z" })],
      "2026-12-16T10:07:00.000Z",
    );
    expect(changed.map((item) => [item.id, item.status, item.sessionId])).toEqual([["a", "review", "s1"], ["b", "doing", null], ["d", "done", "s2"]]);
    expect(changed[2]?.doneAt).toBe("2026-12-16T10:07:00.000Z");
  });
});

describe("the order of a launch", () => {
  test("is the title with the tag of its stage, then its details", () => {
    expect(actionOrder(action("a", "todo", { title: "Add a tab", details: "Two columns.", stage: "tests" }))).toBe(`${STAGE_TAGS.tests} Add a tab\n\nTwo columns.`);
    expect(actionOrder(action("a", "todo", { title: "Add a tab", details: "  " }))).toBe("Add a tab");
  });
});

describe("the counts and the place of a card", () => {
  const board = [action("a", "todo", { position: 0 }), action("b", "todo", { position: 1 }), action("c", "todo", { position: 2 }), action("d", "doing", { position: 0 })];
  const now = "2026-12-16T10:07:00.000Z";

  test("counts by column", () => {
    expect(countActions([action("a", "todo"), action("b", "todo"), action("c", "doing"), action("d", "done")])).toEqual({ todo: 2, doing: 1, review: 0, done: 1 });
  });

  test("puts a new card after the last one of its column", () => {
    expect(nextPosition([...board, action("e", "done", { position: 4 })], "todo")).toBe(3);
    expect(nextPosition(board, "review")).toBe(0);
  });

  test("places a card in a column at a place, and numbers both columns again", () => {
    expect(placeAction(board, "c", "todo", 0, now).map((item) => [item.id, item.position])).toEqual([["c", 0], ["a", 1], ["b", 2]]);
    expect(placeAction(board, "b", "doing", null, now).map((item) => [item.id, item.status, item.position])).toEqual([["b", "doing", 1], ["c", "todo", 1]]);
    expect(placeAction(board, "nope", "done", 0, now)).toEqual([]);
    expect(placeAction(board, "a", "done", 99, now)[0]).toMatchObject({ id: "a", status: "done", position: 0, doneAt: now });
    expect(placeAction(board, "d", "review", 0, now)[0]).toMatchObject({ id: "d", status: "review", doneAt: null });
  });

  test("gives each card once when one moves inside its column", () => {
    expect(placeAction(board, "a", "todo", 2, now).map((item) => [item.id, item.position])).toEqual([["b", 0], ["c", 1], ["a", 2]]);
    expect(placeAction(board, "c", "todo", 0, now).map((item) => [item.id, item.position])).toEqual([["c", 0], ["a", 1], ["b", 2]]);
  });

  test("keeps the place of the cards after the one moved inside its column", () => {
    expect(placeAction(board, "a", "todo", 1, now).map((item) => [item.id, item.position])).toEqual([["b", 0], ["a", 1]]);
    expect(placeAction(board, "b", "todo", 2, now).map((item) => [item.id, item.position])).toEqual([["c", 1], ["b", 2]]);
  });
});
