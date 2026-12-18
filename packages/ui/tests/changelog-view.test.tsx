import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ChangelogCommit, ProjectChangelog } from "@thinnytt/shared";
import { LangProvider } from "../src/i18n";
import { ChangelogView } from "../src/components/report/ChangelogView";

const entry = (short: string, subject: string, extra: Partial<ChangelogCommit> = {}): ChangelogCommit => ({
  hash: short.padEnd(7, "0"), short, subject, rawSubject: `feat: ${subject}`, type: "feat", scope: null, breaking: false,
  author: "Ada", at: "2026-12-16T09:00:00.000Z", body: "", merge: false, unpushed: false, toShip: true, ...extra,
});

const changelog: ProjectChangelog = {
  isRepo: true,
  branch: "feat/x",
  head: null,
  production: { ref: "origin/main", source: "main", head: null },
  upstream: "origin/feat/x",
  toShip: 2,
  behind: 0,
  unpushed: 1,
  diff: null,
  total: 2,
  commits: [entry("a1b2c3d", "add a tab", { unpushed: true }), entry("d4e5f6a", "stop the leak", { type: "fix", toShip: false })],
  readError: null,
};

const render = (lang: "fr" | "en", data: ProjectChangelog | null) =>
  renderToStaticMarkup(createElement(LangProvider, { lang }, createElement(ChangelogView, { changelog: data, error: null }))).replaceAll("&#x27;", "'");

describe("the changelog of a project", () => {
  test("says what is left to ship and what is not pushed, then the commits by type", () => {
    const html = render("fr", changelog);
    expect(html).toContain("2 à mettre en production");
    // The whole span of the band, so the old "(s)" form would fail here.
    expect(html).toContain("<span>1 non poussé</span>");
    expect(html).toContain("Ajout");
    expect(html).toContain("Correction");
    expect(html).toContain("add a tab");
    expect(html.match(/non poussé/g)?.length).toBe(2);
  });
  test("says the advance of production with one commit as with several", () => {
    expect(render("fr", { ...changelog, behind: 1 })).toContain("la production a 1 commit d'avance");
    expect(render("fr", { ...changelog, behind: 2 })).toContain("la production a 2 commits d'avance");
    expect(render("fr", { ...changelog, unpushed: 2 })).toContain("2 non poussés");
  });
  test("says the commits the cap leaves out, one as several", () => {
    // more is what the total holds beyond the commits list: total 3 over 2 commits leaves one out.
    expect(render("fr", { ...changelog, total: 3 })).toContain('<p class="report-count">et 1 autre</p>');
    expect(render("fr", { ...changelog, total: 4 })).toContain('<p class="report-count">et 2 autres</p>');
    expect(render("en", { ...changelog, total: 3 })).toContain('<p class="report-count">and 1 more</p>');
  });
  test("names the merges the filter holds back, one as several", () => {
    const one = render("fr", { ...changelog, commits: [changelog.commits[0], entry("b2c3d4e", "merge the branch", { merge: true })] });
    expect(one).toContain('<button type="button" class="seg-btn" aria-pressed="false">1 fusion masquée</button>');
    const two = render(
      "fr",
      { ...changelog, commits: [...changelog.commits, entry("b2c3d4e", "merge the branch", { merge: true }), entry("c3d4e5f", "merge the fix", { merge: true })] },
    );
    expect(two).toContain('<button type="button" class="seg-btn" aria-pressed="false">2 fusions masquées</button>');
    expect(render("en", { ...changelog, commits: [changelog.commits[0], entry("b2c3d4e", "merge the branch", { merge: true })] })).toContain(
      ">1 merge hidden</button>",
    );
    // The shown side of the button ("Masquer la fusion") waits for a click, out of reach of the server render.
  });
  test("says when the folder holds no repository, and says nothing before the first answer", () => {
    expect(render("en", { ...changelog, isRepo: false })).toContain("not a git repository");
    expect(render("en", null)).not.toContain("not a git repository");
  });
  test("says when the changelog could not be read, and keeps the reason", () => {
    const html = renderToStaticMarkup(createElement(LangProvider, { lang: "en" }, createElement(ChangelogView, { changelog: null, error: "offline" }))).replaceAll("&#x27;", "'");
    expect(html).toContain("The changelog could not be read.");
    expect(html).toContain("offline");
  });
  test("says git's words when the repository could not be read, never the line of a folder without git", () => {
    const html = render("en", { ...changelog, readError: "fatal: unable to access '.git/HEAD'" });
    expect(html).toContain("The changelog could not be read.");
    expect(html).toContain("fatal: unable to access '.git/HEAD'");
    expect(html).not.toContain("not a git repository");
  });
  test("opens on what is left to ship when the tab asks for it", () => {
    const html = renderToStaticMarkup(createElement(LangProvider, { lang: "fr" }, createElement(ChangelogView, { changelog, error: null, toShipFirst: true }))).replaceAll("&#x27;", "'");
    expect(html).toContain("add a tab");
    expect(html).not.toContain("stop the leak");
    expect(html).toContain(`class="mini-btn is-on"`);
  });
});
