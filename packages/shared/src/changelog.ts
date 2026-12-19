/**
 * The commits of git as a changelog reads them: their type when the subject carries one (the
 * conventional commits), their scope, their subject without them, and whether they merge. Pure
 * functions only: the daemon runs git, the console groups and shows.
 */

export const COMMIT_TYPES = ["feat", "fix", "docs", "refactor", "test", "chore", "perf", "build", "ci", "style", "revert"] as const;

export type CommitType = (typeof COMMIT_TYPES)[number];

/** The type, the scope and the subject of a commit, as its subject line gives them. */
export interface CommitSubject {
  type: CommitType | null;
  scope: string | null;
  /** The subject without its type and its scope; the whole line when it carries no known type. */
  subject: string;
  breaking: boolean;
}

export interface ChangelogCommit {
  hash: string;
  short: string;
  subject: string;
  rawSubject: string;
  type: CommitType | null;
  scope: string | null;
  breaking: boolean;
  author: string;
  at: string;
  body: string;
  merge: boolean;
  /** True when the commit is not on the remote its branch follows. Set by the daemon. */
  unpushed: boolean;
  /** True when the commit is not in production. Set by the daemon. */
  toShip: boolean;
}

const SUBJECT_LINE = /^\s*([A-Za-z]+)(?:\(([^)]*)\))?(!)?:\s*(.*)$/;

/** `feat(ui): add a tab`, `fix!: stop the leak`, `Update readme`. */
export function parseCommitSubject(raw: string): CommitSubject {
  const text = raw.trim();
  const match = text.match(SUBJECT_LINE);
  const word = match?.[1]?.toLowerCase() ?? "";
  if (!match || !(COMMIT_TYPES as readonly string[]).includes(word)) {
    return { type: null, scope: null, subject: text, breaking: false };
  }
  const subject = (match[4] ?? "").trim();
  return {
    type: word as CommitType,
    scope: match[2]?.trim() || null,
    subject: subject || text,
    breaking: match[3] === "!",
  };
}

/**
 * The records of `git log --format=%H%x1f%an%x1f%at%x1f%s%x1f%P%x1f%b%x1e`, in the order git
 * printed them. A commit is a merge when it has two parents or says so.
 */
export function parseGitLogDetailed(stdout: string): ChangelogCommit[] {
  const commits: ChangelogCommit[] = [];
  for (const record of stdout.split("\u001e")) {
    const text = record.replace(/^\n+/, "");
    if (!text.trim()) continue;
    const [hash, author, at, rawSubject, parents, ...body] = text.split("\u001f");
    if (!hash || !rawSubject) continue;
    const ms = Number(at) * 1000;
    const parsed = parseCommitSubject(rawSubject);
    commits.push({
      hash,
      short: hash.slice(0, 7),
      subject: parsed.subject,
      rawSubject: rawSubject.trim(),
      type: parsed.type,
      scope: parsed.scope,
      breaking: parsed.breaking,
      author: (author ?? "").trim(),
      at: new Date(Number.isFinite(ms) && ms > 0 ? ms : 0).toISOString(),
      body: body.join("\u001f").trim(),
      merge: (parents ?? "").trim().split(/\s+/).filter(Boolean).length > 1 || /^Merge\b/.test(rawSubject.trim()),
      unpushed: false,
      toShip: false,
    });
  }
  return commits;
}

/** The counts of `git diff --shortstat`. Null when nothing changed. */
export function parseShortstat(stdout: string): { files: number; insertions: number; deletions: number } | null {
  const text = stdout.trim();
  const files = text.match(/(\d+) files? changed/);
  if (!files) return null;
  const count = (word: string): number => Number(text.match(new RegExp(`(\\d+) ${word}`))?.[1] ?? 0);
  return { files: Number(files[1]), insertions: count("insertion"), deletions: count("deletion") };
}
