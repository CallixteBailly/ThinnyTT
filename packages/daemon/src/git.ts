import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  parseGitForEachRef,
  parseGitLogDetailed,
  parseShortstat,
  pickProductionRef,
  pullRequestUrl,
  type BranchInfo,
  type BranchRef,
  type CommitRef,
  type ProductionSource,
  type ProjectBranches,
  type ProjectChangelog,
} from "@thinnytt/shared";

export interface GitStatusInfo {
  isRepo: boolean;
  branch: string | null;
  dirty: boolean;
  changedFiles: string[];
  summary: string;
}

export interface GitWorktreeResult {
  worktreePath: string;
  branch: string;
}

async function runGit(
  cwd: string,
  args: string[],
  timeoutMs = 10_000,
): Promise<{ ok: boolean; stdout: string; stderr: string; exitCode: number }> {
  if (!cwd || !existsSync(cwd)) {
    return { ok: false, stdout: "", stderr: "Directory does not exist", exitCode: 1 };
  }

  try {
    const proc = Bun.spawn(["git", ...args], {
      cwd,
      stdout: "pipe",
      stderr: "pipe",
    });

    const timer = setTimeout(() => {
      try {
        proc.kill();
      } catch {
        // Process already exited
      }
    }, timeoutMs);

    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    clearTimeout(timer);

    return {
      ok: exitCode === 0,
      stdout,
      stderr,
      exitCode,
    };
  } catch (err) {
    return {
      ok: false,
      stdout: "",
      stderr: err instanceof Error ? err.message : String(err),
      exitCode: 1,
    };
  }
}

export async function getGitBranch(cwd: string): Promise<string | null> {
  const res = await runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (!res.ok) return null;
  const branch = res.stdout.trim();
  return branch.length > 0 ? branch : null;
}

export async function getGitRepoRoot(cwd: string): Promise<string | null> {
  const res = await runGit(cwd, ["rev-parse", "--show-toplevel"]);
  if (!res.ok) return null;
  const root = res.stdout.trim();
  return root.length > 0 ? resolve(root) : null;
}

export async function getGitStatus(cwd: string): Promise<GitStatusInfo> {
  const res = await runGit(cwd, ["status", "--porcelain=v1", "-b"]);
  if (!res.ok) {
    return {
      isRepo: false,
      branch: null,
      dirty: false,
      changedFiles: [],
      summary: "Not a git repository",
    };
  }

  const lines = res.stdout
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0);

  let branch: string | null = null;
  const changedFiles: string[] = [];

  for (const line of lines) {
    if (line.startsWith("## ")) {
      const branchPart = line.slice(3).split("...")[0]?.trim() ?? "";
      if (branchPart && branchPart !== "HEAD (no branch)") {
        branch = branchPart.replace(/^No commits yet on /, "");
      }
    } else if (line.length >= 4) {
      changedFiles.push(line.slice(3).trim());
    }
  }

  const dirty = changedFiles.length > 0;
  const summary = dirty
    ? `${changedFiles.length} modified file${changedFiles.length > 1 ? "s" : ""}`
    : "Working tree clean";

  return {
    isRepo: true,
    branch,
    dirty,
    changedFiles,
    summary,
  };
}

export async function getGitDiff(cwd: string, maxChars = 24_000): Promise<string> {
  const headDiff = await runGit(cwd, ["diff", "HEAD"]);
  let raw = headDiff.ok ? headDiff.stdout : "";
  if (!headDiff.ok) {
    const plainDiff = await runGit(cwd, ["diff"]);
    raw = plainDiff.ok ? plainDiff.stdout : "";
  }

  if (raw.length > maxChars) {
    return `${raw.slice(0, maxChars)}\n... [diff truncated at ${maxChars} chars]`;
  }
  return raw;
}

function sanitizeWorktreeName(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._/-]+/g, "-")
    .replace(/^[-/.]+|[-/.]+$/g, "");
  return cleaned.length > 0 ? cleaned : `session-${Date.now()}`;
}

/** What git says about a folder, for the journal of a code project. */
export interface GitJournal {
  branch: string | null;
  modified: number;
  added: number;
  deleted: number;
  /** Commits of the branch that are not on the branch it follows. 0 when it follows none. */
  ahead: number;
  commits: Array<{ hash: string; subject: string; author: string; at: string }>;
}

/** Commits the journal lists, at the most. */
export const GIT_JOURNAL_COMMITS = 15;

/** The counts of `git status --porcelain=v1 -b`, and the branch with how far it is ahead. */
export function parseGitStatusJournal(stdout: string): Pick<GitJournal, "branch" | "modified" | "added" | "deleted" | "ahead"> {
  const counts = { branch: null as string | null, modified: 0, added: 0, deleted: 0, ahead: 0 };
  for (const line of stdout.split("\n")) {
    const row = line.trimEnd();
    if (row.startsWith("## ")) {
      const head = row.slice(3);
      const name = head.split("...")[0]?.trim() ?? "";
      // A branch without a commit yet is announced as such: the name is what follows.
      counts.branch = name.replace(/^No commits yet on /, "").trim() || null;
      const ahead = head.match(/\[.*\bahead (\d+)/);
      if (ahead?.[1]) counts.ahead = Number(ahead[1]);
      continue;
    }
    // Two status columns, a space, then the path: the index, then the working tree.
    if (row.length < 4) continue;
    const index = row[0] ?? " ";
    const tree = row[1] ?? " ";
    if (index === "A" || index === "?") counts.added += 1;
    else if (index === "D" || tree === "D") counts.deleted += 1;
    else counts.modified += 1;
  }
  return counts;
}

/** The commits of `git log --format=%H%x1f%an%x1f%at%x1f%s`, the latest first, as git printed them. */
export function parseGitLog(stdout: string): GitJournal["commits"] {
  const commits: GitJournal["commits"] = [];
  for (const line of stdout.split("\n")) {
    const [hash, author, at, subject] = line.split("\u001f");
    if (!hash || !subject) continue;
    const ms = Number(at) * 1000;
    commits.push({
      hash,
      subject: subject.trim(),
      author: (author ?? "").trim(),
      at: new Date(Number.isFinite(ms) && ms > 0 ? ms : 0).toISOString(),
    });
  }
  return commits;
}

/** How far back the journal reads the commits of a project. */
const GIT_JOURNAL_DAYS = 60;

/**
 * What git says about a folder: the branch and its uncommitted work, and its last commits.
 * Null when the folder is not there or is not a repository.
 */
export async function readGitJournal(cwd: string, now: Date = new Date()): Promise<GitJournal | null> {
  const status = await runGit(cwd, ["status", "--porcelain=v1", "-b"]);
  if (!status.ok) return null;
  const since = new Date(now.getTime() - GIT_JOURNAL_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const log = await runGit(cwd, [
    "log",
    `-${GIT_JOURNAL_COMMITS}`,
    `--since=${since}`,
    "--format=%H%x1f%an%x1f%at%x1f%s",
  ]);
  return {
    ...parseGitStatusJournal(status.stdout),
    commits: log.ok ? parseGitLog(log.stdout) : [],
  };
}

export async function createGitWorktree(
  repoPath: string,
  branchName: string,
): Promise<GitWorktreeResult> {
  const absRepo = resolve(repoPath);
  const safeBranch = sanitizeWorktreeName(branchName);
  const folderName = safeBranch.replace(/\//g, "-");
  const worktreesRoot = join(absRepo, ".thinny-worktrees");
  mkdirSync(worktreesRoot, { recursive: true });

  let worktreePath = join(worktreesRoot, folderName);
  if (existsSync(worktreePath)) {
    worktreePath = join(worktreesRoot, `${folderName}-${Date.now()}`);
  }

  // Check whether branch already exists
  const branchCheck = await runGit(absRepo, ["show-ref", "--verify", "--quiet", `refs/heads/${safeBranch}`]);
  const addArgs = branchCheck.ok
    ? ["worktree", "add", worktreePath, safeBranch]
    : ["worktree", "add", "-b", safeBranch, worktreePath];

  const addRes = await runGit(absRepo, addArgs, 20_000);
  if (!addRes.ok) {
    throw new Error(`Failed to create git worktree: ${addRes.stderr.trim() || "unknown error"}`);
  }

  return {
    worktreePath,
    branch: safeBranch,
  };
}

/** Commits the changelog reads, at the most. */
export const GIT_CHANGELOG_COMMITS = 200;
/** Branches of the remote the console lists, at the most. */
export const GIT_REMOTE_BRANCHES_MAX = 60;

/** The record separator of the detailed log of git, as a character: the escape does not survive the writes. */
const LOG_RECORD_SEPARATOR = String.fromCharCode(30);

async function gitText(cwd: string, args: string[], timeoutMs?: number): Promise<string | null> {
  const res = await runGit(cwd, args, timeoutMs);
  return res.ok ? res.stdout : null;
}

async function gitCount(cwd: string, args: string[]): Promise<number | null> {
  const out = await gitText(cwd, args);
  const count = Number((out ?? "").trim());
  return out !== null && Number.isFinite(count) ? count : null;
}

async function gitHashes(cwd: string, args: string[]): Promise<Set<string>> {
  const out = await gitText(cwd, args);
  return new Set((out ?? "").split("\n").map((line) => line.trim()).filter(Boolean));
}

const isHash = (value: string): boolean => /^[0-9a-f]{7,40}$/.test(value);

/** The references of a repository, local and on the remote, and what the head of the remote names. */
export async function readGitRefs(cwd: string): Promise<{ refs: BranchRef[]; remoteHead: string | null } | null> {
  const out = await gitText(cwd, [
    "for-each-ref",
    "--format=%(refname)%01%(objectname)%01%(committerdate:unix)%01%(upstream:short)%01%(upstream:track)%01%(HEAD)%01%(contents:subject)",
    "refs/heads",
    "refs/remotes",
  ]);
  if (out === null) return null;
  const head = await gitText(cwd, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
  return { refs: parseGitForEachRef(out), remoteHead: head?.trim() || null };
}

/** The reference of production of a repository and where it comes from. */
async function productionOf(cwd: string, setting: string | null): Promise<{ ref: string; source: ProductionSource; head: CommitRef | null } | null> {
  const read = await readGitRefs(cwd);
  if (!read) return null;
  const current = read.refs.find((ref) => ref.isCurrent)?.name ?? null;
  const picked = pickProductionRef({ setting, refs: read.refs, remoteHead: read.remoteHead, current });
  if (!picked.ref || !picked.source) return null;
  return { ref: picked.ref, source: picked.source, head: read.refs.find((ref) => ref.name === picked.ref)?.head ?? null };
}

/**
 * What git says of the commits of a branch: their types, what is left to ship to production and
 * what is not pushed. Null when the folder is not a repository.
 */
export async function readGitChangelog(cwd: string, setting: string | null): Promise<ProjectChangelog | null> {
  const probe = await gitProbe(cwd);
  if (!probe.isRepo) return null;
  if (probe.error) return unreadableChangelog(probe.error);
  const branch = await gitText(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (branch === null) return null;
  const production = await productionOf(cwd, setting);
  const ref = production?.ref ?? null;
  const [log, total, upstream, ship, behind, notPushed, toShip, stat] = await Promise.all([
    gitText(cwd, ["log", `-${GIT_CHANGELOG_COMMITS}`, "--format=%H%x1f%an%x1f%at%x1f%s%x1f%P%x1f%b%x1e"]),
    gitCount(cwd, ["rev-list", "--count", "HEAD"]),
    gitText(cwd, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"]),
    ref ? gitCount(cwd, ["rev-list", "--count", `${ref}..HEAD`]) : Promise.resolve(null),
    ref ? gitCount(cwd, ["rev-list", "--count", `HEAD..${ref}`]) : Promise.resolve(null),
    gitHashes(cwd, ["rev-list", "@{upstream}..HEAD"]),
    ref ? gitHashes(cwd, ["rev-list", `${ref}..HEAD`]) : Promise.resolve(new Set<string>()),
    ref ? gitText(cwd, ["diff", "--shortstat", `${ref}...HEAD`]) : Promise.resolve(null),
  ]);
  // A repository whose list or count git would not give: the read is not whole, and says so.
  const readError = log === null || total === null ? GIT_DID_NOT_ANSWER : null;
  const commits = parseGitLogDetailed(log ?? "").map((commit) => ({ ...commit, unpushed: notPushed.has(commit.hash), toShip: toShip.has(commit.hash) }));
  // The count of git holds the records the parser left out (a subject that is empty): they are
  // not commits of the changelog and must not be counted in what is left over.
  const records = (log ?? "").split(LOG_RECORD_SEPARATOR).filter((record) => record.replace(/^\n+/, "").trim().length > 0).length;
  const left = records - commits.length;
  const followed = upstream?.trim() || null;
  return {
    isRepo: true,
    branch: branch.trim() === "HEAD" ? null : branch.trim(),
    head: commits[0] ? { hash: commits[0].hash, short: commits[0].short, subject: commits[0].rawSubject, at: commits[0].at } : null,
    production,
    upstream: followed,
    toShip: ship,
    behind,
    unpushed: followed ? notPushed.size : null,
    diff: stat === null ? null : parseShortstat(stat),
    total: total === null ? commits.length : total - left,
    commits,
    readError,
  };
}

/**
 * The branches of a repository: what exists, which is current, which is production, what the
 * remote holds, and what the build in service is made of (`builtCommit`, for the project the app
 * was built from alone). Null when the folder is not a repository.
 */
export async function readGitBranches(cwd: string, setting: string | null, builtCommit: string | null): Promise<Omit<ProjectBranches, "canSwitch"> | null> {
  const probe = await gitProbe(cwd);
  if (!probe.isRepo) return null;
  if (probe.error) return unreadableBranches(setting, probe.error);
  const read = await readGitRefs(cwd);
  if (!read) return unreadableBranches(setting, GIT_DID_NOT_ANSWER);
  const current = read.refs.find((ref) => ref.isCurrent)?.name ?? null;
  const production = await productionOf(cwd, setting);
  const ref = production?.ref ?? null;
  const [status, url, mergedInRef, mergedAtHead, since, remotes, ship, held] = await Promise.all([
    gitText(cwd, ["status", "--porcelain=v1", "-b"]),
    gitText(cwd, ["remote", "get-url", "origin"]),
    ref ? gitText(cwd, ["branch", "--merged", ref, "--format=%(refname:short)"]) : Promise.resolve(null),
    gitText(cwd, ["branch", "--merged", "HEAD", "--format=%(refname:short)"]),
    builtCommit && isHash(builtCommit) ? gitCount(cwd, ["rev-list", "--count", `${builtCommit}..HEAD`]) : Promise.resolve(null),
    gitText(cwd, ["remote"]),
    ref ? gitCount(cwd, ["rev-list", "--count", `${ref}..HEAD`]) : Promise.resolve(null),
    ref ? gitCount(cwd, ["rev-list", "--count", `HEAD..${ref}`]) : Promise.resolve(null),
  ]);
  // A repository whose state or remotes git would not give: the read is not whole, and says so.
  // The branches HEAD holds are asked without a reference: on a branch without commits yet, git refuses it.
  const readError = status === null || remotes === null || (ref !== null && mergedInRef === null) ? GIT_DID_NOT_ANSWER : null;
  const inRef = new Set((mergedInRef ?? "").split("\n").map((line) => line.trim()).filter(Boolean));
  const atHead = new Set((mergedAtHead ?? "").split("\n").map((line) => line.trim()).filter(Boolean));
  // The remote followed is origin alone. The branches of another remote belong to neither list:
  // shown as local, one of them could be pushed to origin under a name that is not a branch of this folder.
  const others = (remotes ?? "").split("\n").map((line) => line.trim()).filter((name) => name && name !== "origin");
  const ofOtherRemote = (branch: BranchRef): boolean => others.some((name) => branch.name.startsWith(`${name}/`));
  // A local branch is the production one when the reference names it, by itself or through origin/.
  const isProductionName = (name: string): boolean => name === ref || `origin/${name}` === ref;
  const localRefs = read.refs.filter((branch) => !branch.name.startsWith("origin/") && !ofOtherRemote(branch));
  // A local branch is deletable with `-d` when production holds it and its remote holds it; when
  // the reference of its remote is gone (a forge that merged and took the branch back), git falls
  // back to HEAD, and so does this. A remote that exists and does not hold the branch is no
  // fallback: git would refuse the deletion. Production holds few branches: one call each.
  const deletable = new Map<string, boolean>();
  for (const branch of localRefs) {
    if (!inRef.has(branch.name) || isProductionName(branch.name)) continue;
    if (!branch.upstream) {
      deletable.set(branch.name, atHead.has(branch.name));
      continue;
    }
    const remote = await runGit(cwd, ["rev-parse", "--verify", "--quiet", branch.upstream]);
    deletable.set(branch.name, remote.ok ? (await runGit(cwd, ["merge-base", "--is-ancestor", branch.name, branch.upstream])).ok : atHead.has(branch.name));
  }
  const decorate = (branch: BranchRef): BranchInfo => ({
    ...branch,
    isProduction: isProductionName(branch.name),
    // The production branch is never "merged": it is what the others are held against.
    merged: branch.name.startsWith("origin/") ? null : deletable.get(branch.name) === true,
  });
  const counts = status === null ? null : parseGitStatusJournal(status);
  return {
    isRepo: true,
    current,
    dirty: counts ? { modified: counts.modified, added: counts.added, deleted: counts.deleted } : null,
    production: { ref, source: production?.source ?? null, explicit: Boolean(setting), head: production?.head ?? null },
    local: localRefs.map(decorate),
    remote: read.refs.filter((branch) => branch.name.startsWith("origin/")).slice(0, GIT_REMOTE_BRANCHES_MAX).map(decorate),
    merged: localRefs.filter((branch) => deletable.get(branch.name) === true).map((branch) => branch.name),
    remoteUrl: url?.trim() || null,
    pullRequestUrl: ref && current ? pullRequestUrl(url?.trim() || null, ref, current) : null,
    inService: builtCommit && isHash(builtCommit) ? { commit: builtCommit, commitAt: null, builtAt: null, dirty: null, commitsSince: since } : null,
    toShip: ship,
    behind: held,
    readError,
  };
}

export interface GitWriteResult {
  ok: boolean;
  /** Why git refused, in its own words, cut short. Null when it did not. */
  error: string | null;
}

async function gitWrite(cwd: string, args: string[], timeoutMs = 20_000): Promise<GitWriteResult> {
  const res = await runGit(cwd, args, timeoutMs);
  if (res.ok) return { ok: true, error: null };
  return { ok: false, error: (res.stderr.trim() || res.stdout.trim() || `git ${args[0]} failed`).slice(0, 300) };
}

/** Creates a branch from a starting point and moves the folder on it. `name` was validated by the caller. */
export const createGitBranch = (cwd: string, name: string, from?: string): Promise<GitWriteResult> =>
  gitWrite(cwd, ["switch", "-c", name, ...(from ? [from] : [])]);

export const switchGitBranch = (cwd: string, name: string): Promise<GitWriteResult> => gitWrite(cwd, ["switch", name]);

/** Creates the local branch that follows a branch of the remote, and moves the folder on it. */
export const trackGitBranch = (cwd: string, remoteName: string): Promise<GitWriteResult> => gitWrite(cwd, ["switch", "--track", remoteName]);

export const pushGitBranch = (cwd: string, name: string): Promise<GitWriteResult> => gitWrite(cwd, ["push", "-u", "origin", name], 60_000);

/** Deletes a branch git holds as merged (`-d`): git itself refuses one that is not. */
export const deleteGitBranch = (cwd: string, name: string): Promise<GitWriteResult> => gitWrite(cwd, ["branch", "-d", name]);

export const fetchGitRemote = (cwd: string): Promise<GitWriteResult> => gitWrite(cwd, ["fetch", "origin"], 30_000);

/** What a read answers when a command failed where the code expected text and git said nothing usable. */
const GIT_DID_NOT_ANSWER = "Git did not answer.";

/** Whether git holds a repository in the folder, and its words when it cannot read one. */
async function gitProbe(cwd: string): Promise<{ isRepo: boolean; error: string | null }> {
  // A folder that is gone is not a repository: the reader answers null, and the console keeps its calm line.
  if (!existsSync(cwd)) return { isRepo: false, error: null };
  const res = await runGit(cwd, ["rev-parse", "--is-inside-work-tree"]);
  if (res.ok) return { isRepo: true, error: null };
  const words = (res.stderr.trim() || res.stdout.trim()).slice(0, 300);
  // A folder without .git is not a repository. One that holds a .git git cannot read (a denied
  // right, a damaged head) keeps the shape of a repository and says the words of git.
  // The match is on the English words: the git of the Mac answers English, even under a French locale.
  if (/not a git repository/i.test(words) && !existsSync(join(cwd, ".git"))) return { isRepo: false, error: null };
  return { isRepo: true, error: words.length > 0 ? words : GIT_DID_NOT_ANSWER };
}

/** The changelog of a repository git cannot be read from: the shape, and the words of git. */
function unreadableChangelog(error: string | null): ProjectChangelog {
  return { isRepo: true, branch: null, head: null, production: null, upstream: null, toShip: null, behind: null, unpushed: null, diff: null, total: 0, commits: [], readError: error };
}

/** The branches of a repository git cannot be read from: the shape, and the words of git. */
function unreadableBranches(setting: string | null, error: string | null): Omit<ProjectBranches, "canSwitch"> {
  return {
    isRepo: true,
    current: null,
    dirty: null,
    production: { ref: null, source: null, explicit: Boolean(setting), head: null },
    local: [],
    remote: [],
    merged: [],
    remoteUrl: null,
    pullRequestUrl: null,
    inService: null,
    toShip: null,
    behind: null,
    readError: error,
  };
}
