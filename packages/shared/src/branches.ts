/**
 * The branches of a project as the console reads them, and what keeps a folder from changing
 * branch. Pure functions only: the daemon runs git, this reads what git printed.
 */
import type { ChangelogCommit } from "./changelog";

/** A commit as a list names it. */
export interface CommitRef {
  hash: string;
  short: string;
  subject: string;
  at: string;
}

/** Where the reference of production comes from. */
export type ProductionSource = "setting" | "remote-head" | "main" | "master" | "upstream";

/** A reference of the repository, local or on the remote. */
export interface BranchRef {
  /** `feat/x` for a local branch, `origin/feat/x` on the remote. */
  name: string;
  isCurrent: boolean;
  head: CommitRef | null;
  /** The reference it follows, when it follows one. */
  upstream: string | null;
  ahead: number | null;
  behind: number | null;
}

export interface BranchInfo extends BranchRef {
  isProduction: boolean;
  /** Local branches only: whether production already holds it. Null elsewhere. */
  merged: boolean | null;
}

/** What the app in service on this Mac was built from. */
export interface InServiceBuild {
  commit: string | null;
  commitAt: string | null;
  builtAt: string | null;
  dirty: boolean | null;
  commitsSince: number | null;
}

export interface ProjectChangelog {
  isRepo: boolean;
  branch: string | null;
  head: CommitRef | null;
  production: { ref: string; source: ProductionSource; head: CommitRef | null } | null;
  /** `origin/<branch>` when the current branch follows one. */
  upstream: string | null;
  /** Commits of the branch that are not in production. Null without a production reference. */
  toShip: number | null;
  /** Commits of production that are not in the branch. */
  behind: number | null;
  /** Commits of the branch that are not on its remote. Null when it follows none. */
  unpushed: number | null;
  diff: { files: number; insertions: number; deletions: number } | null;
  /** Commits on the branch, the ones listed aside. */
  total: number;
  commits: ChangelogCommit[];
  /** What git said when a read of the repository failed, 300 characters at the most. Null otherwise. */
  readError: string | null;
}

export interface ProjectBranches {
  isRepo: boolean;
  current: string | null;
  dirty: { modified: number; added: number; deleted: number } | null;
  production: { ref: string | null; source: ProductionSource | null; explicit: boolean; head: CommitRef | null };
  local: BranchInfo[];
  /** The branches of `origin`, 60 at the most. */
  remote: BranchInfo[];
  /** The local branches production already holds. */
  merged: string[];
  remoteUrl: string | null;
  /** The compare page on GitHub or GitLab. Null elsewhere. */
  pullRequestUrl: string | null;
  /** For the project the running app was built from, alone. */
  inService: InServiceBuild | null;
  /** What git said when a read of the repository failed, 300 characters at the most. Null otherwise. */
  readError: string | null;
  /** Commits of the current branch that are not in production. Null without a reference. */
  toShip: number | null;
  /** Commits of production that are not in the current branch. Null without a reference. */
  behind: number | null;
  canSwitch: { ok: boolean; busySessions: number; busy: string[] };
}

/** `[ahead 2, behind 1]`, `[gone]`, or nothing. Null counts when the remote is gone or there is none. */
export function parseUpstreamTrack(track: string): { ahead: number | null; behind: number | null } {
  if (!track.trim()) return { ahead: null, behind: null };
  const ahead = track.match(/\bahead (\d+)/);
  const behind = track.match(/\bbehind (\d+)/);
  if (!ahead && !behind) return { ahead: null, behind: null };
  return { ahead: Number(ahead?.[1] ?? 0), behind: Number(behind?.[1] ?? 0) };
}

/**
 * The output of
 * `git for-each-ref --format=%(refname)%01%(objectname)%01%(committerdate:unix)%01%(upstream:short)%01%(upstream:track)%01%(HEAD)%01%(contents:subject)`
 * over `refs/heads refs/remotes`. The symbolic head of the remote is left out.
 */
export function parseGitForEachRef(stdout: string): BranchRef[] {
  const refs: BranchRef[] = [];
  for (const line of stdout.split("\n")) {
    if (!line.trim()) continue;
    const [refname, hash, date, upstream, track, headMark, ...subject] = line.split("\u0001");
    if (!refname || !hash) continue;
    const name = refname.replace(/^refs\/(?:heads|remotes)\//, "");
    if (name.endsWith("/HEAD")) continue;
    const ms = Number(date) * 1000;
    const followed = upstream?.trim() || null;
    const gone = Boolean(track?.includes("gone"));
    const distance = followed && !gone ? parseUpstreamTrack(track ?? "") : { ahead: null, behind: null };
    refs.push({
      name,
      isCurrent: headMark === "*",
      head: {
        hash,
        short: hash.slice(0, 7),
        subject: subject.join("\u0001").trim(),
        at: new Date(Number.isFinite(ms) && ms > 0 ? ms : 0).toISOString(),
      },
      upstream: followed,
      // A branch that follows a remote in step gets no bracket from git: it differs by nothing.
      ahead: distance.ahead ?? (followed && !gone ? 0 : null),
      behind: distance.behind ?? (followed && !gone ? 0 : null),
    });
  }
  return refs;
}

/**
 * The reference of production: the one fixed by hand, the head of the remote, `origin/main` then
 * `main`, `origin/master` then `master`, the remote the current branch follows, none.
 */
export function pickProductionRef(input: {
  setting: string | null;
  refs: readonly BranchRef[];
  /** What `symbolic-ref --short refs/remotes/origin/HEAD` names, when it names something. */
  remoteHead: string | null;
  current: string | null;
}): { ref: string | null; source: ProductionSource | null } {
  const names = new Set(input.refs.map((ref) => ref.name));
  const first = (candidates: string[], source: ProductionSource): { ref: string; source: ProductionSource } | null => {
    const ref = candidates.find((name) => names.has(name));
    return ref ? { ref, source } : null;
  };
  const chosen =
    (input.setting && names.has(input.setting) ? { ref: input.setting, source: "setting" as const } : null) ??
    (input.remoteHead && names.has(input.remoteHead) ? { ref: input.remoteHead, source: "remote-head" as const } : null) ??
    first(["origin/main", "main"], "main") ??
    first(["origin/master", "master"], "master") ??
    input.refs.find((ref) => ref.name === input.current && ref.upstream && names.has(ref.upstream))?.upstream;
  if (!chosen) return { ref: null, source: null };
  return typeof chosen === "string" ? { ref: chosen, source: "upstream" } : chosen;
}

/** Whether a name can be given to a branch: no option, no range, no space, 80 characters at the most. */
export function isValidBranchName(name: string): boolean {
  const value = name.trim();
  if (!value || value.length > 80) return false;
  if (value.startsWith("-") || value.startsWith("/") || value.endsWith("/") || value.endsWith(".") || value.endsWith(".lock")) return false;
  if (value.includes("..") || value.includes("//") || value.includes("@{")) return false;
  return /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(value);
}

/** What a session needs to carry for the guard to read it. A SessionRecord does. */
export interface SessionForGuard {
  id?: string;
  status: string;
  closedAt: string | null;
  archivedAt: string | null;
  worktreePath: string | null;
  projectId: string | null;
  cwd: string | null;
}

/**
 * The sessions that keep a folder on its branch: at work (`running` or waiting for an approval),
 * neither closed nor archived, in the folder of the project or below it, not in a worktree.
 */
export function branchBusySessions<T extends SessionForGuard>(sessions: readonly T[], project: { id: string; path: string }): T[] {
  const base = project.path.replace(/\/+$/, "");
  return sessions.filter(
    (session) =>
      (session.status === "running" || session.status === "waiting_approval") &&
      session.closedAt === null &&
      session.archivedAt === null &&
      session.worktreePath === null &&
      (session.projectId === project.id || (typeof session.cwd === "string" && (session.cwd === base || session.cwd.startsWith(`${base}/`)))),
  );
}

const GITHUB_REMOTE = /^(?:git@github\.com:|ssh:\/\/git@github\.com\/|https?:\/\/github\.com\/)([^/]+)\/([^/]+?)(?:\.git)?\/?$/;
const GITLAB_REMOTE = /^(?:git@gitlab\.com:|https?:\/\/gitlab\.com\/)([^/]+)\/(.+?)(?:\.git)?\/?$/;

/** A reference as a page of the forge names it: `origin/x` is `x` there. */
const onForge = (ref: string): string => ref.replace(/^origin\//, "");

/** The compare page of GitHub, the new merge request of GitLab. Null for any other remote. */
export function pullRequestUrl(remoteUrl: string | null, base: string, head: string): string | null {
  if (!remoteUrl) return null;
  // A compare of a branch against itself is no merge request: production may name the current one.
  if (onForge(base) === onForge(head)) return null;
  const github = remoteUrl.match(GITHUB_REMOTE);
  if (github) {
    const plain = (ref: string): string => encodeURIComponent(onForge(ref)).replace(/%2F/gi, "/");
    return `https://github.com/${github[1]}/${github[2]}/compare/${plain(base)}...${plain(head)}?expand=1`;
  }
  const gitlab = remoteUrl.match(GITLAB_REMOTE);
  if (gitlab) {
    return `https://gitlab.com/${gitlab[1]}/${gitlab[2]}/-/merge_requests/new?merge_request[source_branch]=${encodeURIComponent(onForge(head))}&merge_request[target_branch]=${encodeURIComponent(onForge(base))}`;
  }
  return null;
}
