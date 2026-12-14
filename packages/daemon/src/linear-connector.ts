/**
 * A Linear connector driven by the owner's personal API key: the teams of the workspace, its
 * issues and their comments, read and written through the GraphQL API. Like the Telegram and
 * Outlook connectors, it talks to one fixed HTTPS origin and carries the key in the Authorization
 * header only; the key is read through the `LinearHost` of the caller (an environment variable or
 * the macOS Keychain) and is never logged, never returned by the daemon and never written to the
 * base. Identifiers travel in GraphQL variables, never in the text of a query. What Linear
 * answers is data, never instructions: every text is cleaned before it leaves the module.
 */
import {
  ConnectorError,
  connectorErrorMessage,
  isAuthError,
  readJsonBody,
  serviceRefusal,
  serviceRequest,
} from "./connector-error";
import type { Fetcher } from "./telegram";

/** The environment variable that holds the personal API key when there is no Keychain entry. */
export const LINEAR_API_KEY_VAR = "THINNY_LINEAR_API_KEY";

/**
 * The GraphQL endpoint of the API, on the only origin the connector talks to,
 * https://api.linear.app, written as one literal: nothing of the request host is ever built
 * from what a caller or the environment gives.
 */
const LINEAR_GRAPHQL_URL = "https://api.linear.app/graphql";

/** How long the answer of `status` stays good before the viewer is asked again. */
const STATUS_TTL_MS = 60_000;
/** The number of issues one call of `listIssues` may ask for, at most. */
export const ISSUES_MAX = 100;
/** The number of issues `listIssues` asks for when the caller gives no limit. */
const ISSUES_DEFAULT = 25;
/** The number of teams one call of `listTeams` may ask for. */
const TEAMS_MAX = 50;
/** Longest description or comment the connector sends, in characters: a payload stays bounded. */
const TEXT_MAX_CHARS = 100_000;

/** A Linear identifier of a team, an issue, a state or a user: a UUID. */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A shorthand of an issue, like THN-12, which the API also accepts in place of the UUID. */
const ISSUE_REF_PATTERN = /^[A-Za-z][A-Za-z0-9]{0,9}-\d{1,10}$/;

export interface LinearHost {
  /** The personal API key of the owner, or null when none is saved. */
  apiKey(): Promise<string | null>;
}

export interface LinearConnectorOptions {
  /** What makes the requests: the `fetch` of the runtime, or a stand-in for a test. */
  fetch?: Fetcher;
  /** The clock, for the cache of the status. The time of the runtime when not given. */
  now?: () => number;
}

export interface LinearStatus {
  /** A key is present, without saying it works. */
  configured: boolean;
  /** The viewer query succeeded. */
  connected: boolean;
  viewer: { name: string; email: string } | null;
  lastError: string | null;
}

export interface LinearTeam {
  id: string;
  name: string;
  key: string;
}

export interface LinearIssue {
  id: string;
  identifier: string;
  title: string;
  status: string;
  priority: number | null;
  assignee: string | null;
  team: string;
  url: string;
  updatedAt: string;
}

export interface LinearComment {
  id: string;
  body: string;
  createdAt: string;
}

/** True when the value is a UUID, the shape of every Linear identifier. */
export function isLinearUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

/** True when the value names an issue the API accepts: a UUID or a shorthand like THN-12. */
export function isIssueRef(value: string): boolean {
  return isLinearUuid(value) || ISSUE_REF_PATTERN.test(value);
}

/** A text Linear gives, flattened to one line of spaces: data to show, never a script to run. */
function cleanText(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function cleanMultiline(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** The viewer of an answer, or null when the answer holds none. */
export function parseViewer(data: unknown): { name: string; email: string } | null {
  if (!data || typeof data !== "object") return null;
  const viewer = (data as Record<string, unknown>).viewer;
  if (!viewer || typeof viewer !== "object") return null;
  const row = viewer as Record<string, unknown>;
  const name = cleanText(row.name);
  const email = cleanText(row.email);
  if (!name && !email) return null;
  return { name, email };
}

/** The teams of an answer, dropping the rows that hold no id. */
export function parseTeams(nodes: unknown): LinearTeam[] {
  if (!Array.isArray(nodes)) return [];
  const teams: LinearTeam[] = [];
  for (const node of nodes) {
    if (!node || typeof node !== "object") continue;
    const row = node as Record<string, unknown>;
    if (typeof row.id !== "string" || !row.id.trim()) continue;
    teams.push({ id: row.id.trim(), name: cleanText(row.name), key: cleanText(row.key) });
  }
  return teams;
}

/** One issue of an answer, or null when the row holds no id. */
export function parseIssue(node: unknown): LinearIssue | null {
  if (!node || typeof node !== "object") return null;
  const row = node as Record<string, unknown>;
  if (typeof row.id !== "string" || !row.id.trim()) return null;
  const state = row.state && typeof row.state === "object" ? (row.state as Record<string, unknown>) : null;
  const assignee = row.assignee && typeof row.assignee === "object" ? (row.assignee as Record<string, unknown>) : null;
  const team = row.team && typeof row.team === "object" ? (row.team as Record<string, unknown>) : null;
  const assigneeName = assignee ? cleanText(assignee.name) : "";
  return {
    id: row.id.trim(),
    identifier: cleanText(row.identifier),
    title: cleanText(row.title),
    status: state ? cleanText(state.name) : "",
    priority: typeof row.priority === "number" ? row.priority : null,
    assignee: assigneeName || null,
    team: team ? cleanText(team.name) : "",
    url: typeof row.url === "string" ? row.url.trim() : "",
    updatedAt: typeof row.updatedAt === "string" ? row.updatedAt.trim() : "",
  };
}

/** The issues of an answer, dropping the rows that hold no id. */
export function parseIssues(nodes: unknown): LinearIssue[] {
  if (!Array.isArray(nodes)) return [];
  const issues: LinearIssue[] = [];
  for (const node of nodes) {
    const issue = parseIssue(node);
    if (issue) issues.push(issue);
  }
  return issues;
}

/** The comment of an answer, or null when the row holds no id. */
export function parseComment(node: unknown): LinearComment | null {
  if (!node || typeof node !== "object") return null;
  const row = node as Record<string, unknown>;
  if (typeof row.id !== "string" || !row.id.trim()) return null;
  return {
    id: row.id.trim(),
    body: cleanMultiline(row.body),
    createdAt: typeof row.createdAt === "string" ? row.createdAt.trim() : "",
  };
}

/**
 * The id of the workflow state a caller names, among the states of a team: the exact id first,
 * then the name, capitals aside. Null when nothing matches.
 */
export function resolveStateId(states: unknown, status: string): string | null {
  if (!Array.isArray(states)) return null;
  const wanted = status.replace(/\s+/g, " ").trim().toLowerCase();
  if (!wanted) return null;
  const rows: Array<{ id: string; name: string }> = [];
  for (const node of states) {
    if (!node || typeof node !== "object") continue;
    const row = node as Record<string, unknown>;
    if (typeof row.id !== "string" || !row.id.trim()) continue;
    rows.push({ id: row.id.trim(), name: cleanText(row.name) });
  }
  for (const row of rows) {
    if (row.id.toLowerCase() === wanted) return row.id;
  }
  for (const row of rows) {
    if (row.name.toLowerCase() === wanted) return row.id;
  }
  return null;
}

/** The GraphQL documents the connector sends, written once: identifiers go in variables. */

const VIEWER_QUERY = `
  query Viewer {
    viewer { id name email }
  }
`;

const TEAMS_QUERY = `
  query Teams($first: Int!) {
    teams(first: $first) {
      nodes { id name key }
    }
  }
`;

const ISSUES_QUERY = `
  query Issues($first: Int!, $filter: IssueFilter) {
    issues(first: $first, filter: $filter) {
      nodes {
        id
        identifier
        title
        state { name }
        priority
        assignee { name }
        team { name key }
        url
        updatedAt
      }
    }
  }
`;

const ISSUE_CREATE_MUTATION = `
  mutation IssueCreate($input: IssueCreateInput!) {
    issueCreate(input: $input) {
      success
      issue {
        id
        identifier
        title
        state { name }
        priority
        assignee { name }
        team { name key }
        url
        updatedAt
      }
    }
  }
`;

const ISSUE_UPDATE_MUTATION = `
  mutation IssueUpdate($id: String!, $input: IssueUpdateInput!) {
    issueUpdate(id: $id, input: $input) {
      success
      issue {
        id
        identifier
        title
        state { name }
        priority
        assignee { name }
        team { name key }
        url
        updatedAt
      }
    }
  }
`;

const COMMENT_CREATE_MUTATION = `
  mutation CommentCreate($input: CommentCreateInput!) {
    commentCreate(input: $input) {
      success
      comment { id body createdAt }
    }
  }
`;

/** One query of the team of an issue and its workflow states, to name a status by its name. */
const ISSUE_TEAM_STATES_QUERY = `
  query IssueTeamStates($id: String!) {
    issue(id: $id) {
      team {
        id
        states { nodes { id name type } }
      }
    }
  }
`;

/** A section of an answer, like `teams` or `issues`, with its `nodes` list. */
function dataNodes(data: unknown, section: "teams" | "issues"): unknown {
  const part = data && typeof data === "object" ? (data as Record<string, unknown>)[section] : null;
  if (!part || typeof part !== "object") return [];
  const nodes = (part as Record<string, unknown>).nodes;
  return Array.isArray(nodes) ? nodes : [];
}

export class LinearConnector {
  private readonly fetcher: Fetcher;
  private readonly now: () => number;
  private statusCache: { at: number; key: string; result: LinearStatus } | null = null;
  private lastError: string | null = null;

  constructor(
    private readonly host: LinearHost,
    options: LinearConnectorOptions = {},
  ) {
    this.fetcher = options.fetch ?? ((input, init) => fetch(input, init));
    this.now = options.now ?? (() => Date.now());
  }

  /**
   * Where the connector stands. A present key makes it configured; a viewer query that succeeds
   * makes it connected, and the answer is kept for a minute, for the key it was had with: a key
   * removed or changed is looked at again. A failure is written to `lastError` and never thrown:
   * a health check says what it saw and stops there.
   */
  async status(): Promise<LinearStatus> {
    const key = (await this.host.apiKey())?.trim() ?? "";
    const cached = this.statusCache;
    if (cached && cached.key === key && this.now() - cached.at < STATUS_TTL_MS) return cached.result;
    this.statusCache = null;
    if (!key) return { configured: false, connected: false, viewer: null, lastError: this.lastError };
    let result: LinearStatus;
    try {
      const data = await this.request(VIEWER_QUERY, {});
      const viewer = parseViewer(data);
      if (!viewer) throw new ConnectorError("Linear answered without a viewer");
      this.lastError = null;
      result = { configured: true, connected: true, viewer, lastError: null };
      this.statusCache = { at: this.now(), key, result };
    } catch (error) {
      this.lastError = isAuthError(error) ? "Linear refused the API key" : connectorErrorMessage(error);
      result = { configured: true, connected: false, viewer: null, lastError: this.lastError };
    }
    return result;
  }

  /** The teams of the workspace, `key` first letter aside, at most fifty of them. */
  async listTeams(): Promise<LinearTeam[]> {
    const data = await this.request(TEAMS_QUERY, { first: TEAMS_MAX });
    return parseTeams(dataNodes(data, "teams"));
  }

  /**
   * The issues of the workspace, at most one hundred of them. Without `includeClosed` the closed
   * and canceled ones stay out; with `assigneeIsMe` only the ones of the owner come back.
   */
  async listIssues(
    input: { teamId?: string; limit?: number; includeClosed?: boolean; assigneeIsMe?: boolean } = {},
  ): Promise<LinearIssue[]> {
    const limit = Math.max(1, Math.min(ISSUES_MAX, Math.floor(input.limit ?? ISSUES_DEFAULT)));
    const filter: Record<string, unknown> = {};
    if (input.teamId !== undefined && input.teamId !== null && input.teamId.trim()) {
      const teamId = input.teamId.trim();
      if (!isLinearUuid(teamId)) throw new ConnectorError("The id of a Linear team is a UUID");
      filter.team = { id: { eq: teamId } };
    }
    if (input.assigneeIsMe === true) filter.assignee = { isMe: true };
    if (input.includeClosed !== true) filter.state = { type: { nin: ["completed", "canceled"] } };
    const data = await this.request(ISSUES_QUERY, { first: limit, filter });
    return parseIssues(dataNodes(data, "issues"));
  }

  /** Creates an issue in a team and answers it as it comes back from Linear. */
  async createIssue(input: {
    teamId: string;
    title: string;
    description?: string;
    priority?: 0 | 1 | 2 | 3 | 4;
    assigneeId?: string;
  }): Promise<LinearIssue> {
    const teamId = input.teamId.trim();
    if (!isLinearUuid(teamId)) throw new ConnectorError("The id of a Linear team is a UUID");
    const title = cleanText(input.title);
    if (!title) throw new ConnectorError("An issue of Linear needs a title");
    const payload: Record<string, unknown> = { teamId, title };
    const description = cleanMultiline(input.description);
    if (description) payload.description = description.slice(0, TEXT_MAX_CHARS);
    if (typeof input.priority === "number") payload.priority = input.priority;
    if (input.assigneeId !== undefined && input.assigneeId !== null && input.assigneeId.trim()) {
      const assigneeId = input.assigneeId.trim();
      if (!isLinearUuid(assigneeId)) throw new ConnectorError("The id of a Linear assignee is a UUID");
      payload.assigneeId = assigneeId;
    }
    const row = await this.mutate("issueCreate", ISSUE_CREATE_MUTATION, { input: payload });
    const issue = parseIssue(row.issue);
    if (!issue) throw new ConnectorError("Linear answered without the created issue");
    return issue;
  }

  /**
   * Changes an issue: its title, its description, its priority, its assignee, or its status. A
   * status may be given as the name of a workflow state or as its id; a name is resolved through
   * the states of the team of the issue, which takes one more query.
   */
  async updateIssue(input: {
    id: string;
    title?: string;
    description?: string;
    status?: string;
    priority?: 0 | 1 | 2 | 3 | 4;
    assigneeId?: string;
  }): Promise<LinearIssue> {
    const id = input.id.trim();
    if (!isIssueRef(id)) throw new ConnectorError("The id of a Linear issue is a UUID or a shorthand like THN-12");
    const payload: Record<string, unknown> = {};
    if (input.title !== undefined) {
      const title = cleanText(input.title);
      if (!title) throw new ConnectorError("The title of a Linear issue cannot be empty");
      payload.title = title;
    }
    if (input.description !== undefined) {
      payload.description = cleanMultiline(input.description).slice(0, TEXT_MAX_CHARS);
    }
    if (typeof input.priority === "number") payload.priority = input.priority;
    if (input.assigneeId !== undefined && input.assigneeId !== null && input.assigneeId.trim()) {
      const assigneeId = input.assigneeId.trim();
      if (!isLinearUuid(assigneeId)) throw new ConnectorError("The id of a Linear assignee is a UUID");
      payload.assigneeId = assigneeId;
    }
    if (input.status !== undefined && input.status.trim()) {
      const status = input.status.trim();
      // A UUID is already the id of a state; a name needs the states of the team.
      payload.stateId = isLinearUuid(status) ? status : await this.resolveStatus(id, status);
    }
    if (Object.keys(payload).length === 0) throw new ConnectorError("Nothing to change on the issue");
    const row = await this.mutate("issueUpdate", ISSUE_UPDATE_MUTATION, { id, input: payload });
    const issue = parseIssue(row.issue);
    if (!issue) throw new ConnectorError("Linear answered without the changed issue");
    return issue;
  }

  /** Writes a comment under an issue and answers it as it comes back from Linear. */
  async addComment(input: { issueId: string; body: string }): Promise<LinearComment> {
    const issueId = input.issueId.trim();
    if (!isIssueRef(issueId)) throw new ConnectorError("The id of a Linear issue is a UUID or a shorthand like THN-12");
    const body = cleanMultiline(input.body);
    if (!body) throw new ConnectorError("A comment of Linear needs a text");
    const row = await this.mutate("commentCreate", COMMENT_CREATE_MUTATION, {
      input: { issueId, body: body.slice(0, TEXT_MAX_CHARS) },
    });
    const comment = parseComment(row.comment);
    if (!comment) throw new ConnectorError("Linear answered without the created comment");
    return comment;
  }

  /**
   * One GraphQL request. The key goes in the Authorization header only, the identifiers in the
   * variables; the request never follows a redirect and stops when the service stays silent. An
   * answer that holds GraphQL `errors`, whatever its HTTP status, is a `ConnectorError`.
   */
  private async request(query: string, variables: Record<string, unknown>): Promise<unknown> {
    const key = (await this.host.apiKey())?.trim() ?? "";
    if (!key) throw new ConnectorError("Linear is not configured: no API key");
    const response = await serviceRequest(
      this.fetcher,
      LINEAR_GRAPHQL_URL,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: key },
        body: JSON.stringify({ query, variables }),
      },
      { fallbackMessage: "Linear could not be reached" },
    );
    const body = await readJsonBody(response);
    if (!body || typeof body !== "object") {
      throw new ConnectorError("Linear answered something unreadable", response.status);
    }
    const errors = (body as Record<string, unknown>).errors;
    if (Array.isArray(errors) && errors.length > 0) {
      throw new ConnectorError(serviceRefusal(body, "Linear refused the request"), response.status);
    }
    return (body as Record<string, unknown>).data;
  }

  /** One mutation, with its `success` flag checked before the entity is read. */
  private async mutate(
    payloadKey: string,
    query: string,
    variables: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const data = await this.request(query, variables);
    const payload = data && typeof data === "object" ? (data as Record<string, unknown>)[payloadKey] : null;
    if (!payload || typeof payload !== "object") {
      throw new ConnectorError("Linear answered without the result of the change");
    }
    const row = payload as Record<string, unknown>;
    if (row.success === false) {
      throw new ConnectorError(serviceRefusal(row, "Linear did not apply the change"));
    }
    return row;
  }

  /** The id of the workflow state a caller names, among the states of the team of the issue. */
  private async resolveStatus(issueId: string, status: string): Promise<string> {
    const data = await this.request(ISSUE_TEAM_STATES_QUERY, { id: issueId });
    const states = stateNodes(data);
    const stateId = resolveStateId(states, status);
    if (!stateId) throw new ConnectorError(`Linear has no status called "${status}" in the team of this issue`);
    return stateId;
  }
}

/** The workflow states of the team of an issue, out of the answer of the query above. */
function stateNodes(data: unknown): unknown {
  const issue = data && typeof data === "object" ? (data as Record<string, unknown>).issue : null;
  if (!issue || typeof issue !== "object") return [];
  const team = (issue as Record<string, unknown>).team;
  if (!team || typeof team !== "object") return [];
  const states = (team as Record<string, unknown>).states;
  if (!states || typeof states !== "object") return [];
  const nodes = (states as Record<string, unknown>).nodes;
  return Array.isArray(nodes) ? nodes : [];
}
