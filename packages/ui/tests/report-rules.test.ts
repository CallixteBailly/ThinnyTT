import { describe, expect, test } from "bun:test";
import type { ChangelogCommit } from "@thinnytt/shared";
import { commitBucket, groupCommitsByDay, visibleCommits } from "../src/reportRules";

const commit = (short: string, at: string, extra: Partial<ChangelogCommit> = {}): ChangelogCommit => ({
  hash: short.padEnd(7, "0"), short, subject: short, rawSubject: short, type: null, scope: null, breaking: false,
  author: "Ada", at, body: "", merge: false, unpushed: false, toShip: false, ...extra,
});

describe("the commits of the changelog, grouped and filtered", () => {
  const now = Date.parse("2026-12-16T15:00:00.000Z");
  const commits = [
    commit("today", "2026-12-16T09:00:00.000Z", { type: "feat", toShip: true }),
    commit("merged", "2026-12-16T08:00:00.000Z", { merge: true }),
    commit("yester", "2026-12-15T09:00:00.000Z", { type: "fix" }),
    commit("old", "2026-12-01T09:00:00.000Z"),
  ];

  test("group by day, the newest first, today and yesterday in words", () => {
    const groups = groupCommitsByDay(commits, "en", now);
    expect(groups.map((group) => group.label)).toEqual(["Today", "Yesterday", "December 1, 2026"]);
    expect(groups[0]?.commits.map((entry) => entry.short)).toEqual(["today", "merged"]);
    expect(groupCommitsByDay(commits, "fr", now).map((group) => group.label)).toEqual(["Aujourd'hui", "Hier", "1 décembre 2026"]);
  });

  test("hide the merges unless asked, keep the type asked for, and keep what is left to ship alone when asked", () => {
    expect(commitBucket(commit("a", "2026-12-16T09:00:00.000Z", { type: "chore" }))).toBe("other");
    expect(visibleCommits(commits, "all", false).map((entry) => entry.short)).toEqual(["today", "yester", "old"]);
    expect(visibleCommits(commits, "feat", false).map((entry) => entry.short)).toEqual(["today"]);
    expect(visibleCommits(commits, "other", true).map((entry) => entry.short)).toEqual(["merged", "old"]);
    expect(visibleCommits(commits, "all", false, true).map((entry) => entry.short)).toEqual(["today"]);
  });
});
