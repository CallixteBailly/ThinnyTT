import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { BranchInfo, ProjectBranches, ProjectRecord } from "@thinnytt/shared";
import { LangProvider } from "../src/i18n";
import { BranchesView } from "../src/components/report/BranchesView";

const branch = (name: string, extra: Partial<BranchInfo> = {}): BranchInfo => ({
  name, isCurrent: false, isProduction: false, head: null, upstream: null, ahead: null, behind: null, merged: null, ...extra,
});

const branches: ProjectBranches = {
  isRepo: true,
  current: "feat/x",
  dirty: null,
  production: { ref: "origin/main", source: "main", explicit: false, head: { hash: "c3d4e5f6", short: "c3d4e5", subject: "chore: first", at: "2026-12-01T10:00:00.000Z" } },
  local: [
    branch("feat/x", { isCurrent: true, upstream: "origin/feat/x", ahead: 2, behind: 0, merged: false }),
    branch("main", { isProduction: true, upstream: "origin/main", ahead: 0, behind: 0, merged: false }),
    branch("old", { merged: true }),
  ],
  remote: [branch("origin/main"), branch("origin/feat/x")],
  merged: ["old"],
  remoteUrl: "git@github.com:CallixteBailly/ThinnyTT.git",
  pullRequestUrl: "https://github.com/CallixteBailly/ThinnyTT/compare/main...feat/x?expand=1",
  inService: { commit: "dbaefa0", commitAt: null, builtAt: "2026-12-16T14:28:00.000Z", dirty: true, commitsSince: 1 },
  readError: null,
  toShip: 2,
  behind: 1,
  canSwitch: { ok: false, busySessions: 2, busy: ["Refonte du rapport", "Migration des tests"] },
};

const project: ProjectRecord = { id: "p", name: "ThinnyTT", path: "/p", defaultAgent: "claude", gitBranch: "feat/x", createdAt: "", updatedAt: "" };

const render = (lang: "fr" | "en", data: ProjectBranches | null, error: string | null = null) =>
  renderToStaticMarkup(createElement(LangProvider, { lang }, createElement(BranchesView, { project, branches: data, error, onRefresh: () => undefined, onShowToShip: () => undefined }))).replaceAll("&#x27;", "'");

describe("the section Branches", () => {
  test("names the production, the build in service, and each branch with what it may do", () => {
    const html = render("fr", branches);
    expect(html).toContain("origin/main");
    expect(html).toContain("En service sur ce Mac");
    expect(html).toContain("dbaefa0");
    expect(html).toContain("1 commit depuis");
    expect(html).toContain("Pousser");
    expect(html).toContain("Demande de fusion");
    expect(html).toContain("2 sessions au travail");
    // What keeps the branches still is a notice, not a bare line.
    expect(html).toContain('class="notice notice-warn"');
    expect(html).toContain("disabled");
    expect(html).toContain("Supprimer</button>");
  });
  test("says when the folder holds no repository, offers nothing then, and says git's words on a refusal", () => {
    expect(render("en", { ...branches, isRepo: false })).toContain("not a git repository");
    expect(render("en", { ...branches, isRepo: false })).not.toContain("Pousser");
    expect(render("en", null, "fatal: not a git repository")).toContain("fatal: not a git repository");
  });
  test("says git's words when the repository could not be read, never the line of a folder without git", () => {
    const html = render("en", { ...branches, readError: "fatal: unable to access '.git/HEAD'" });
    expect(html).toContain("The branches could not be read.");
    expect(html).toContain("fatal: unable to access '.git/HEAD'");
    expect(html).not.toContain("not a git repository");
  });
  test("marks the production branch in lower case, and starts a new branch from the current one", () => {
    const html = render("fr", branches);
    expect(html).toContain(`cselect-label">Branche courante</span>`);
    expect(html).toContain(`<span class="brs-marks"> · production</span>`);
    expect(html).not.toContain("Production</span>");
    expect(render("en", branches)).toContain(`cselect-label">Current branch</span>`);
  });
  test("gives the input of the name of a branch its own class, named for assistive technology", () => {
    const html = render("fr", branches);
    expect(html).toContain(`class="brs-input"`);
    expect(html).toContain(`aria-label="Nom"`);
  });
  test("holds the two figures of production under its line: a button for what is to ship, a text for the advance", () => {
    const html = render("fr", branches);
    expect(html).toContain("2 à mettre en production");
    expect(html).toContain(`class="mini-btn"`);
    expect(html).toContain("1 en avance sur la branche");
  });
  test("shows neither figure when its count is null", () => {
    const none = render("fr", { ...branches, toShip: null, behind: null });
    expect(none).not.toContain("à mettre en production");
    expect(none).not.toContain("en avance sur la branche");
  });
  test("offers the button of what is to ship only when there is something to ship", () => {
    const zero = render("fr", { ...branches, toShip: 0, behind: 1 });
    expect(zero).not.toContain("à mettre en production");
    expect(zero).toContain("1 en avance sur la branche");
    expect(render("fr", branches)).toContain("2 à mettre en production");
  });
  test("names the sessions that keep the folder busy", () => {
    expect(render("fr", branches)).toContain("En travail : Refonte du rapport, Migration des tests.");
    expect(render("en", branches)).toContain("At work: Refonte du rapport, Migration des tests.");
    // One session at work is said in the singular, several in the plural.
    expect(
      render("fr", { ...branches, canSwitch: { ok: false, busySessions: 1, busy: [] } }),
    ).toContain("1 session au travail dans ce dossier : attends sa fin pour changer de branche.");
    expect(
      render("fr", { ...branches, inService: { ...branches.inService, commitsSince: 2 } }),
    ).toContain("2 commits depuis");
  });
  test("offers the deletion of a branch git holds as merged alone", () => {
    const html = render("fr", { ...branches, local: [branch("feat/x", { isCurrent: true, upstream: "origin/feat/x", ahead: 2, behind: 0, merged: false }), branch("side", { merged: false })] });
    expect(html).not.toContain("Supprimer");
    expect(render("fr", branches)).toContain("Supprimer");
  });
});
