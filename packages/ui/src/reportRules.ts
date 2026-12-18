import type { ChangelogCommit } from "@thinnytt/shared";
import type { UiLang } from "./i18n";

/** The chips of the changelog. `other` holds the commits without a type and the minor types, the merges apart. */
export type CommitFilter = "all" | "feat" | "fix" | "docs" | "refactor" | "test" | "other";

const MINOR_TYPES = new Set(["chore", "perf", "build", "ci", "style", "revert"]);

/** The chip a commit answers to. */
export function commitBucket(commit: ChangelogCommit): CommitFilter {
  if (commit.type === null || MINOR_TYPES.has(commit.type)) return "other";
  // A type the set above did not hold is one of the major types the filter names.
  return commit.type as CommitFilter;
}

/** The commits a filter, the merges and the ship filter leave: the list is never reordered. */
export function visibleCommits(commits: readonly ChangelogCommit[], filter: CommitFilter, showMerges: boolean, toShipOnly = false): ChangelogCommit[] {
  return commits.filter((commit) => (showMerges || !commit.merge) && (filter === "all" || commitBucket(commit) === filter) && (!toShipOnly || commit.toShip));
}

export interface CommitDay {
  /** A day in words: Today, Yesterday, or its date. */
  label: string;
  commits: ChangelogCommit[];
}

const dayOf = (iso: string): string => new Date(iso).toISOString().slice(0, 10);

/** The commits by day, the newest first. `nowMs` is the clock of the page; the days are read in UTC. */
export function groupCommitsByDay(commits: readonly ChangelogCommit[], lang: UiLang, nowMs: number): CommitDay[] {
  const today = dayOf(new Date(nowMs).toISOString());
  const yesterday = dayOf(new Date(nowMs - 24 * 60 * 60 * 1000).toISOString());
  const days: CommitDay[] = [];
  for (const commit of commits) {
    const day = dayOf(commit.at);
    const last = days.at(-1);
    if (last && dayOf(last.commits[0]!.at) === day) last.commits.push(commit);
    else days.push({ label: lang === "fr" ? dayLabelFr(day, today, yesterday) : dayLabelEn(day, today, yesterday), commits: [commit] });
  }
  return days;
}

function dayLabelFr(day: string, today: string, yesterday: string): string {
  if (day === today) return "Aujourd'hui";
  if (day === yesterday) return "Hier";
  return new Date(`${day}T12:00:00.000Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

function dayLabelEn(day: string, today: string, yesterday: string): string {
  if (day === today) return "Today";
  if (day === yesterday) return "Yesterday";
  return new Date(`${day}T12:00:00.000Z`).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}
