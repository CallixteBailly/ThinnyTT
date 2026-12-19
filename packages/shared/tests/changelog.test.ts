import { describe, expect, test } from "bun:test";
import { COMMIT_TYPES, parseCommitSubject, parseGitLogDetailed, parseShortstat } from "../src/index";

describe("the subject of a commit", () => {
  test("gives its type, its scope and its subject without them", () => {
    expect(parseCommitSubject("feat(ui): add a tab")).toEqual({ type: "feat", scope: "ui", subject: "add a tab", breaking: false });
    expect(parseCommitSubject("fix!: stop the leak")).toEqual({ type: "fix", scope: null, subject: "stop the leak", breaking: true });
    expect(parseCommitSubject("  docs: explain ")).toEqual({ type: "docs", scope: null, subject: "explain", breaking: false });
  });
  test("leaves a subject that carries no known type whole", () => {
    expect(parseCommitSubject("Update readme")).toEqual({ type: null, scope: null, subject: "Update readme", breaking: false });
    expect(parseCommitSubject("Update: readme")).toEqual({ type: null, scope: null, subject: "Update: readme", breaking: false });
    expect(parseCommitSubject("Merge branch 'main'")).toEqual({ type: null, scope: null, subject: "Merge branch 'main'", breaking: false });
  });
  test("keeps an empty subject as it was written", () => {
    expect(parseCommitSubject("feat: ").subject).toBe("feat:");
    expect(COMMIT_TYPES).toContain("revert");
  });
});

describe("the log of git, read in detail", () => {
  const F = "\u001f";
  const R = "\u001e";
  const log = [
    `a1b2c3d${F}Ada${F}1700000100${F}feat(ui): add a tab${F}p0${F}Two lines\nof body\n${R}`,
    `\nc3d4e5f${F}Bob${F}1700000200${F}Merge branch 'main'${F}p1 p2${F}${R}`,
    `\ne5f6a7b${F}Bob${F}not-a-date${F}docs: explain${F}p2${F}${R}`,
  ].join("");

  test("splits the records and their fields, the latest first, as git printed them", () => {
    const commits = parseGitLogDetailed(log);
    expect(commits.map((commit) => commit.short)).toEqual(["a1b2c3d", "c3d4e5f", "e5f6a7b"]);
    expect(commits[0]).toMatchObject({
      type: "feat", scope: "ui", subject: "add a tab", author: "Ada",
      body: "Two lines\nof body", merge: false, unpushed: false, toShip: false,
      at: new Date(1700000100 * 1000).toISOString(),
    });
    expect(commits[1]).toMatchObject({ merge: true, type: null });
    expect(commits[2]?.at).toBe(new Date(0).toISOString());
  });
});

describe("the short statistics of a diff", () => {
  test("reads the files, the lines added and the lines removed", () => {
    expect(parseShortstat(" 3 files changed, 10 insertions(+), 2 deletions(-)\n")).toEqual({ files: 3, insertions: 10, deletions: 2 });
    expect(parseShortstat(" 1 file changed, 1 insertion(+)\n")).toEqual({ files: 1, insertions: 1, deletions: 0 });
    expect(parseShortstat("")).toBeNull();
  });
});
