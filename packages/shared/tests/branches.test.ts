import { describe, expect, test } from "bun:test";
import { branchBusySessions, isValidBranchName, parseGitForEachRef, pickProductionRef, pullRequestUrl } from "../src/index";

const F = "\u0001";

describe("the references of git, as for-each-ref prints them", () => {
  const out = [
    `refs/heads/feat/x${F}a1b2c3d4${F}1700000100${F}origin/feat/x${F}[ahead 2]${F}*${F}feat: add a tab`,
    `refs/heads/main${F}c3d4e5f6${F}1700000050${F}origin/main${F}${F} ${F}chore: first`,
    `refs/remotes/origin/HEAD${F}c3d4e5f6${F}1700000050${F}${F}${F} ${F}chore: first`,
    `refs/remotes/origin/feat/x${F}e5f6a7b8${F}1700000080${F}${F}${F} ${F}feat: before`,
    `refs/heads/old${F}e5f6a7b8${F}1700000080${F}origin/gone${F}[gone]${F} ${F}fix: old`,
    `refs/heads/wip${F}e5f6a7b8${F}1700000080${F}origin/wip${F}[behind 3, ahead 1]${F} ${F}fix: wip`,
    "",
  ].join("\n");

  test("gives each branch its head, the remote it follows, and how far it is from it", () => {
    const refs = parseGitForEachRef(out);
    expect(refs.map((ref) => ref.name)).toEqual(["feat/x", "main", "origin/feat/x", "old", "wip"]);
    expect(refs[0]).toMatchObject({
      isCurrent: true,
      upstream: "origin/feat/x",
      ahead: 2,
      behind: 0,
      head: { short: "a1b2c3d", subject: "feat: add a tab", at: new Date(1700000100 * 1000).toISOString() },
    });
    expect(refs[1]).toMatchObject({ isCurrent: false, ahead: 0, behind: 0 });
    expect(refs[2]).toMatchObject({ upstream: null, ahead: null, behind: null });
    expect(refs[3]).toMatchObject({ upstream: "origin/gone", ahead: null, behind: null });
    expect(refs[4]).toMatchObject({ ahead: 1, behind: 3 });
  });
});

describe("the reference of production", () => {
  const refs = parseGitForEachRef(
    [`refs/heads/feat/x${F}a${F}1${F}origin/feat/x${F}${F}*${F}s`, `refs/heads/main${F}b${F}1${F}${F}${F} ${F}s`, `refs/remotes/origin/main${F}b${F}1${F}${F}${F} ${F}s`, `refs/remotes/origin/trunk${F}c${F}1${F}${F}${F} ${F}s`, `refs/remotes/origin/feat/x${F}a${F}1${F}${F}${F} ${F}s`].join("\n"),
  );

  test("is the one fixed by hand when it exists", () => {
    expect(pickProductionRef({ setting: "origin/trunk", refs, remoteHead: "origin/trunk", current: "feat/x" })).toEqual({ ref: "origin/trunk", source: "setting" });
    expect(pickProductionRef({ setting: "nope", refs, remoteHead: null, current: "feat/x" })).toEqual({ ref: "origin/main", source: "main" });
  });
  test("is the head of the remote before main, then the remote the current branch follows", () => {
    expect(pickProductionRef({ setting: null, refs, remoteHead: "origin/trunk", current: "feat/x" })).toEqual({ ref: "origin/trunk", source: "remote-head" });
    const noMain = refs.filter((ref) => !ref.name.includes("main") && !ref.name.includes("trunk"));
    expect(pickProductionRef({ setting: null, refs: noMain, remoteHead: null, current: "feat/x" })).toEqual({ ref: "origin/feat/x", source: "upstream" });
    expect(pickProductionRef({ setting: null, refs: [refs[0]!], remoteHead: null, current: "feat/x" })).toEqual({ ref: null, source: null });
  });
});

describe("the name of a branch", () => {
  test("takes letters, digits, underscores, dots, slashes and dashes, and nothing git would read as an option or a range", () => {
    for (const name of ["feat/x", "fix_login-v2", "a", "release/1.0"]) expect(isValidBranchName(name)).toBe(true);
    for (const name of ["", "-force", "a..b", "a b", "x/", ".lock", "feat/@{x", "é"]) expect(isValidBranchName(name)).toBe(false);
  });
});

describe("the sessions that keep a folder on its branch", () => {
  const session = (id: string, status: string, extra: Record<string, unknown> = {}) => ({
    id,
    status,
    closedAt: null as string | null,
    archivedAt: null as string | null,
    worktreePath: null as string | null,
    projectId: null as string | null,
    cwd: "/p" as string | null,
    ...extra,
  });

  test("are those at work in the folder or below it, not those in a worktree nor those ended", () => {
    const busy = branchBusySessions(
      [
        session("a", "running"),
        session("b", "waiting_approval", { projectId: "p1", cwd: null }),
        session("c", "completed"),
        session("d", "running", { worktreePath: "/elsewhere" }),
        session("e", "running", { closedAt: "2026-12-16T10:00:00.000Z" }),
        session("f", "running", { cwd: "/other" }),
        session("g", "running", { cwd: "/p/sub" }),
      ],
      { id: "p1", path: "/p/" },
    );
    expect(busy.map((item) => item.id)).toEqual(["a", "b", "g"]);
  });
});

describe("the page of a pull request", () => {
  test("is the compare page on GitHub and the new merge request on GitLab; nothing elsewhere", () => {
    expect(pullRequestUrl("git@github.com:CallixteBailly/ThinnyTT.git", "main", "feat/x")).toBe("https://github.com/CallixteBailly/ThinnyTT/compare/main...feat/x?expand=1");
    expect(pullRequestUrl("https://github.com/CallixteBailly/ThinnyTT", "origin/main", "feat/x")).toBe("https://github.com/CallixteBailly/ThinnyTT/compare/main...feat/x?expand=1");
    expect(pullRequestUrl("https://gitlab.com/group/sub/repo.git", "main", "feat/x")).toBe("https://gitlab.com/group/sub/repo/-/merge_requests/new?merge_request[source_branch]=feat%2Fx&merge_request[target_branch]=main");
    expect(pullRequestUrl("/Users/me/repo", "main", "feat/x")).toBeNull();
    expect(pullRequestUrl(null, "main", "feat/x")).toBeNull();
  });
  test("answers null when the compare sets a branch against itself", () => {
    expect(pullRequestUrl("git@github.com:CallixteBailly/ThinnyTT.git", "main", "main")).toBeNull();
    expect(pullRequestUrl("https://github.com/CallixteBailly/ThinnyTT", "origin/main", "main")).toBeNull();
    expect(pullRequestUrl("https://gitlab.com/group/sub/repo.git", "main", "main")).toBeNull();
    expect(pullRequestUrl("https://gitlab.com/group/sub/repo.git", "origin/main", "main")).toBeNull();
  });
});
