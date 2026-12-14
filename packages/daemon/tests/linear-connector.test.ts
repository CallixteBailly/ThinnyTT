import { describe, expect, test } from "bun:test";
import {
  ISSUES_MAX,
  LINEAR_API_KEY_VAR,
  LinearConnector,
  isIssueRef,
  isLinearUuid,
  parseComment,
  parseIssue,
  parseIssues,
  parseTeams,
  parseViewer,
  resolveStateId,
  type LinearHost,
} from "../src/linear-connector";
import type { Fetcher } from "../src/telegram";

// An invented key, written in two parts so that it reads as none: it opens nothing.
const API_KEY = ["fake-linear-api", "key-for-tests-only-0000"].join("_");

const TEAM_ID = "22222222-2222-4222-8222-222222222222";
const ASSIGNEE_ID = "33333333-3333-4333-8333-333333333333";

const VIEWER = { id: "u-1", name: "Anthony", email: "anthony@example.com" };

const TEAM_NODE = { id: TEAM_ID, name: "Thinny", key: "THN" };

const STATE_NODES = [
  { id: "st-todo", name: "Todo", type: "unstarted" },
  { id: "st-started", name: "In Progress", type: "started" },
  { id: "st-done", name: "Done", type: "completed" },
];

/** One issue as the API gives it, with every field the connector reads. */
function issueNode(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    identifier: "THN-12",
    title: "Ajouter le connecteur Linear",
    state: { name: "In Progress" },
    priority: 2,
    assignee: { name: "Anthony" },
    team: { name: "Thinny", key: "THN" },
    url: "https://linear.app/thinny/issue/THN-12",
    updatedAt: "2026-12-14T09:00:00.000Z",
    ...overrides,
  };
}

type RecordedCall = {
  url: string;
  auth: string | null;
  query: string;
  variables: Record<string, unknown>;
};

/**
 * Stands in for the Linear API: records each call and answers from `answers`, where the key is a
 * part of the GraphQL document and the value is what the endpoint answers with.
 */
function linearFake(answers: Record<string, (payload: { query: string; variables: Record<string, unknown> }) => unknown> = {}) {
  const calls: RecordedCall[] = [];
  const fetcher: Fetcher = async (input, init) => {
    const payload = JSON.parse(String(init?.body)) as { query: string; variables: Record<string, unknown> };
    const headers = new Headers(init?.headers);
    calls.push({ url: input, auth: headers.get("authorization"), query: payload.query, variables: payload.variables });
    const handler = Object.keys(answers).find((part) => payload.query.includes(part));
    const body = handler ? answers[handler]!(payload) : { data: {} };
    // An answer built by hand, with its own status, goes back as it is.
    if (body instanceof Response) return body;
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  };
  const last = (): RecordedCall => calls[calls.length - 1]!;
  return { calls, fetcher, last };
}

function makeHost(key: string | null): { host: LinearHost; reads: () => number } {
  let count = 0;
  return {
    host: {
      apiKey: async () => {
        count += 1;
        return key;
      },
    },
    reads: () => count,
  };
}

/** A connector with an injected clock, so the cache of the status is tested without waiting. */
function connectorWith(host: LinearHost, fake: { fetcher: Fetcher }, time: { t: number }) {
  return new LinearConnector(host, { fetch: fake.fetcher, now: () => time.t });
}

describe("Linear identifiers", () => {
  test("names the environment variable, and accepts UUIDs and issue shorthands", () => {
    expect(LINEAR_API_KEY_VAR).toBe("THINNY_LINEAR_API_KEY");
    expect(isLinearUuid(TEAM_ID)).toBe(true);
    expect(isLinearUuid(TEAM_ID.toUpperCase())).toBe(true);
    for (const bad of ["", "t-1", "22222222", `${TEAM_ID}/extra`, "not-a-uuid"]) {
      expect(isLinearUuid(bad)).toBe(false);
    }
    expect(isIssueRef("THN-12")).toBe(true);
    expect(isIssueRef("THN12")).toBe(false);
    expect(isIssueRef("12-THN")).toBe(false);
  });
});

describe("Linear answer parsing", () => {
  test("reads the viewer, the teams, the issues and the comment, and drops broken rows", () => {
    expect(parseViewer({ viewer: { id: "u-1", name: " Anthony ", email: "a@b.co" } })).toEqual({
      name: "Anthony",
      email: "a@b.co",
    });
    expect(parseViewer({ viewer: null })).toBeNull();
    expect(parseViewer("bad")).toBeNull();
    expect(parseViewer({ viewer: {} })).toBeNull();

    expect(parseTeams([TEAM_NODE, { id: "" }, null, "bad"])).toEqual([{ id: TEAM_ID, name: "Thinny", key: "THN" }]);
    expect(parseTeams(undefined)).toEqual([]);

    const issues = parseIssues([issueNode(), issueNode({ id: "", title: "no id" }), null]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toEqual({
      id: "11111111-1111-4111-8111-111111111111",
      identifier: "THN-12",
      title: "Ajouter le connecteur Linear",
      status: "In Progress",
      priority: 2,
      assignee: "Anthony",
      team: "Thinny",
      url: "https://linear.app/thinny/issue/THN-12",
      updatedAt: "2026-12-14T09:00:00.000Z",
    });
    // An issue without a state, an assignee or a priority still comes back, emptied where it must.
    const bare = parseIssue(issueNode({ state: null, assignee: null, priority: null }));
    expect(bare).toMatchObject({ status: "", assignee: null, priority: null });

    expect(parseComment({ id: "c-1", body: "Voila.\nSuite.", createdAt: "2026-12-14T10:00:00.000Z" })).toEqual({
      id: "c-1",
      body: "Voila.\nSuite.",
      createdAt: "2026-12-14T10:00:00.000Z",
    });
    expect(parseComment({ body: "no id" })).toBeNull();
  });

  test("resolves a status by its id first, then by its name, capitals aside", () => {
    expect(resolveStateId(STATE_NODES, "st-done")).toBe("st-done");
    expect(resolveStateId(STATE_NODES, "in progress")).toBe("st-started");
    expect(resolveStateId(STATE_NODES, "  In Progress ")).toBe("st-started");
    expect(resolveStateId(STATE_NODES, "Backlog")).toBeNull();
    expect(resolveStateId([], "Todo")).toBeNull();
    expect(resolveStateId(STATE_NODES, "  ")).toBeNull();
    // A state id is matched without care of the case of the letters either.
    expect(resolveStateId([{ id: "ST-DONE", name: "Done" }], "st-done")).toBe("ST-DONE");
  });
});

describe("LinearConnector", () => {
  test("reports a working key, and keeps the viewer answer for a minute", async () => {
    const fake = linearFake({ "query Viewer": () => ({ data: { viewer: VIEWER } }) });
    const { host } = makeHost(API_KEY);
    const time = { t: 1_000_000 };
    const linear = connectorWith(host, fake, time);

    const first = await linear.status();
    expect(first).toEqual({ configured: true, connected: true, viewer: { name: "Anthony", email: "anthony@example.com" }, lastError: null });
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]!.url).toBe("https://api.linear.app/graphql");
    expect(fake.calls[0]!.auth).toBe(API_KEY);

    // Inside the minute: the same answer, no new request.
    time.t += 30_000;
    expect(await linear.status()).toEqual(first);
    expect(fake.calls).toHaveLength(1);

    // After the minute: the viewer is asked again.
    time.t += 61_000;
    await linear.status();
    expect(fake.calls).toHaveLength(2);
  });

  test("never throws when the key is refused: it writes lastError and stays disconnected", async () => {
    const fake = linearFake({
      "query Viewer": () => new Response(JSON.stringify({ errors: [{ message: "invalid api key" }] }), { status: 401 }),
    });
    const { host } = makeHost(API_KEY);
    const linear = connectorWith(host, fake, { t: 0 });

    const status = await linear.status();
    expect(status.configured).toBe(true);
    expect(status.connected).toBe(false);
    expect(status.viewer).toBeNull();
    expect(status.lastError).toBe("Linear refused the API key");
    expect(fake.calls).toHaveLength(1);
  });

  test("does not request anything without a key, and refuses clearly elsewhere", async () => {
    const fake = linearFake({ "query Viewer": () => ({ data: { viewer: VIEWER } }) });
    const { host } = makeHost(null);
    const linear = connectorWith(host, fake, { t: 0 });

    const status = await linear.status();
    expect(status).toEqual({ configured: false, connected: false, viewer: null, lastError: null });
    expect(fake.calls).toHaveLength(0);

    await expect(linear.listIssues()).rejects.toThrow("Linear is not configured");
    await expect(linear.listTeams()).rejects.toThrow("Linear is not configured");
    await expect(linear.createIssue({ teamId: TEAM_ID, title: "X" })).rejects.toThrow("Linear is not configured");
    expect(fake.calls).toHaveLength(0);
  });

  test("lists the issues with a clamped limit and a filter built from the options", async () => {
    const fake = linearFake({
      "query Issues": () => ({ data: { issues: { nodes: [issueNode(), issueNode({ id: "", title: "broken" })] } } }),
    });
    const { host } = makeHost(API_KEY);
    const linear = connectorWith(host, fake, { t: 0 });

    const issues = await linear.listIssues({ teamId: TEAM_ID, limit: 10 });
    expect(issues).toHaveLength(1);
    expect(issues[0]!.identifier).toBe("THN-12");
    expect(fake.calls[0]!.variables).toEqual({
      first: 10,
      filter: { team: { id: { eq: TEAM_ID } }, state: { type: { nin: ["completed", "canceled"] } } },
    });

    await linear.listIssues({ assigneeIsMe: true, includeClosed: true });
    expect(fake.last()!.variables.filter).toEqual({ assignee: { isMe: true } });

    // The limit is clamped: never below one, never above one hundred.
    await linear.listIssues({ limit: 500 });
    expect(fake.last()!.variables.first).toBe(ISSUES_MAX);
    expect(ISSUES_MAX).toBe(100);
    await linear.listIssues({ limit: 0 });
    expect(fake.last()!.variables.first).toBe(1);
    await linear.listIssues();
    expect(fake.last()!.variables.first).toBe(25);

    // A team id that is not a UUID is refused before any request.
    fake.calls.length = 0;
    await expect(linear.listIssues({ teamId: "not-a-uuid" })).rejects.toThrow("UUID");
    expect(fake.calls).toHaveLength(0);
  });

  test("creates an issue: the mutation goes with variables, and the answer is parsed", async () => {
    const created = issueNode({ identifier: "THN-13", title: "Nouvelle tache", state: { name: "Todo" } });
    const fake = linearFake({ "mutation IssueCreate": () => ({ data: { issueCreate: { success: true, issue: created } } }) });
    const { host } = makeHost(API_KEY);
    const linear = connectorWith(host, fake, { t: 0 });

    const issue = await linear.createIssue({
      teamId: TEAM_ID,
      title: "  Nouvelle tache  ",
      description: "Un mot et une date: 2026-12-14.",
      priority: 3,
      assigneeId: ASSIGNEE_ID,
    });
    expect(issue.identifier).toBe("THN-13");
    expect(issue.title).toBe("Nouvelle tache");
    const payload = fake.last()!.variables.input as Record<string, unknown>;
    expect(payload).toEqual({
      teamId: TEAM_ID,
      title: "Nouvelle tache",
      description: "Un mot et une date: 2026-12-14.",
      priority: 3,
      assigneeId: ASSIGNEE_ID,
    });
    expect(fake.last()!.query).toContain("issueCreate");
    // The identifiers live in the variables, never in the text of the query.
    expect(fake.last()!.query).not.toContain(TEAM_ID);
  });

  test("refuses an issue without a title, a team id that is not a UUID, and a success that says false", async () => {
    const fake = linearFake({
      "mutation IssueCreate": () => ({ data: { issueCreate: { success: false } } }),
    });
    const { host } = makeHost(API_KEY);
    const linear = connectorWith(host, fake, { t: 0 });

    await expect(linear.createIssue({ teamId: TEAM_ID, title: "   " })).rejects.toThrow("needs a title");
    await expect(linear.createIssue({ teamId: "team", title: "X" })).rejects.toThrow("UUID");
    await expect(linear.createIssue({ teamId: TEAM_ID, title: "X", assigneeId: "bob" })).rejects.toThrow("UUID");

    await expect(linear.createIssue({ teamId: TEAM_ID, title: "X" })).rejects.toThrow("did not apply the change");
  });

  test("updates an issue, and resolves a status name through the states of the team", async () => {
    let calls = 0;
    const fake = linearFake({
      "query IssueTeamStates": () => {
        calls += 1;
        return { data: { issue: { team: { id: TEAM_ID, states: { nodes: STATE_NODES } } } } };
      },
      "mutation IssueUpdate": (payload) => {
        const input = payload.variables.input as Record<string, unknown> | undefined;
        const priority = typeof input?.priority === "number" ? input.priority : 2;
        return {
          data: { issueUpdate: { success: true, issue: issueNode({ state: { name: "In Progress" }, priority }) } },
        };
      },
    });
    const { host } = makeHost(API_KEY);
    const linear = connectorWith(host, fake, { t: 0 });

    // A name: one query of the states first, then the mutation with the id of the state.
    const renamed = await linear.updateIssue({ id: "THN-12", title: "Titre neuf", status: "in progress", priority: 1 });
    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[0]!.query).toContain("query IssueTeamStates");
    expect(fake.calls[0]!.variables).toEqual({ id: "THN-12" });
    expect(fake.calls[1]!.query).toContain("issueUpdate");
    expect(fake.calls[1]!.variables.id).toBe("THN-12");
    expect(fake.calls[1]!.variables.input).toEqual({ title: "Titre neuf", priority: 1, stateId: "st-started" });
    expect(renamed.status).toBe("In Progress");
    expect(calls).toBe(1);

    // A state id in UUID form is already the id of a state: no query of the states.
    fake.calls.length = 0;
    const STATE_ID = "44444444-4444-4444-8444-444444444444";
    await linear.updateIssue({ id: "THN-12", status: STATE_ID });
    expect(fake.calls).toHaveLength(1);
    expect(fake.last()!.variables.input).toEqual({ stateId: STATE_ID });

    // A status the team has not: said clearly, and no mutation is sent.
    fake.calls.length = 0;
    await expect(linear.updateIssue({ id: "THN-12", status: "Nulle part" })).rejects.toThrow("no status called");
    expect(fake.calls).toHaveLength(1);

    await expect(linear.updateIssue({ id: "THN-12" })).rejects.toThrow("Nothing to change");
    await expect(linear.updateIssue({ id: "boom", title: "X" })).rejects.toThrow("shorthand");
  });

  test("comments an issue, with the text in the variables and the answer parsed", async () => {
    const fake = linearFake({
      "mutation CommentCreate": () => ({
        data: { commentCreate: { success: true, comment: { id: "c-9", body: "Vu, je m'en occupe.", createdAt: "2026-12-14T10:30:00.000Z" } } },
      }),
    });
    const { host } = makeHost(API_KEY);
    const linear = connectorWith(host, fake, { t: 0 });

    const comment = await linear.addComment({ issueId: "THN-12", body: "  Vu, je m'en occupe.  " });
    expect(comment).toEqual({ id: "c-9", body: "Vu, je m'en occupe.", createdAt: "2026-12-14T10:30:00.000Z" });
    expect(fake.last()!.query).toContain("commentCreate");
    expect(fake.last()!.variables.input).toEqual({ issueId: "THN-12", body: "Vu, je m'en occupe." });

    await expect(linear.addComment({ issueId: "THN-12", body: "  " })).rejects.toThrow("needs a text");
    await expect(linear.addComment({ issueId: "", body: "X" })).rejects.toThrow("shorthand");
  });

  test("lists the teams of the workspace", async () => {
    const fake = linearFake({
      "query Teams": () => ({ data: { teams: { nodes: [TEAM_NODE, { id: "" }, null] } } }),
    });
    const { host } = makeHost(API_KEY);
    const linear = connectorWith(host, fake, { t: 0 });

    const teams = await linear.listTeams();
    expect(teams).toEqual([{ id: TEAM_ID, name: "Thinny", key: "THN" }]);
    expect(fake.last()!.variables.first).toBe(50);
  });

  test("turns a GraphQL errors answer into a ConnectorError, whatever the method", async () => {
    const fake = linearFake({
      "query Viewer": () => ({ data: null, errors: [{ message: "Authentication required" }] }),
      "query Issues": () => ({ data: null, errors: [{ message: "Argument 'first' has invalid value" }] }),
    });
    const { host } = makeHost(API_KEY);
    const linear = connectorWith(host, fake, { t: 0 });

    const status = await linear.status();
    expect(status.connected).toBe(false);
    expect(status.lastError).toBe("Authentication required");

    let caught: unknown = null;
    try {
      await linear.listIssues();
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).name).toBe("ConnectorError");
    expect((caught as Error).message).toContain("Argument 'first' has invalid value");
    expect((caught as Error).message).not.toContain(API_KEY);
  });
});
