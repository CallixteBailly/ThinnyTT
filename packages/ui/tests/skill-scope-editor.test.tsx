import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { BaseSkill, ProjectSkillScope, SkillSourceInfo } from "@thinnytt/shared";
import { LangProvider } from "../src/i18n";
import { SkillScopeEditor, SkillSearchList, chipsOf, noteCapReached, scopeShown, skillState } from "../src/components/SkillScopeEditor";

const skill = (name: string, source: string): BaseSkill =>
  ({ name, description: `${name} in short`, source, dir: `/base/${source}/${name}`, file: `/base/${source}/${name}/SKILL.md`, hasScripts: false } as BaseSkill);
const source = (id: string): SkillSourceInfo => ({
  id,
  name: id,
  repository: "",
  license: "",
  version: null,
  tag: null,
  commit: null,
  count: 2,
  description: null,
  requirement: null,
  mcp: null,
  ready: true,
});
const render = (element: ReactElement) => renderToStaticMarkup(createElement(LangProvider, { lang: "fr" }, element)).replaceAll("&#x27;", "'");

describe("the editor of the scope", () => {
  test("splits the words of a line into chips", () => {
    expect(chipsOf("review, revue  pull-request,,")).toEqual(["review", "revue", "pull-request"]);
    expect(chipsOf("")).toEqual([]);
  });

  test("names the state of a skill for a project", () => {
    const scope: ProjectSkillScope = { sources: ["ecc"], skills: ["tdd-workflow"], excluded: ["redis-caching"] };
    expect(skillState(skill("tdd-workflow", "ecc"), scope)).toBe("pinned");
    expect(skillState(skill("redis-caching", "beta"), scope)).toBe("excluded");
    expect(skillState(skill("git-hooks", "beta"), scope)).toBe("out");
    expect(skillState(skill("brainstorming", "ecc"), scope)).toBe("open");
  });

  test("shows the sources with their switches, the skills pinned, and those set aside with a way back", () => {
    const html = render(createElement(SkillScopeEditor, { projectId: "p", scope: { sources: ["ecc"], skills: ["tdd-workflow"], excluded: ["redis-caching"] }, sources: [source("ecc"), source("beta")], baseSkills: [skill("tdd-workflow", "ecc"), skill("redis-caching", "beta")] }));
    expect(html).toContain("Épinglées");
    expect(html).toContain("tdd-workflow");
    expect(html).toContain("Écartées");
    expect(html).toContain("redis-caching");
    expect(html).toContain("Rétablir");
    // The switch of a source carries its name, and the state of the project with it.
    expect(html).toMatch(/<label class="skse-switch"><input type="checkbox"[^>]*checked=""[^>]*><span>ecc<\/span><\/label>/);
    expect(html).toMatch(/<label class="skse-switch"><input type="checkbox"[^>]*><span>beta<\/span><\/label>/);
    expect(html).not.toMatch(/<input type="checkbox"[^>]*checked=""[^>]*><span>beta<\/span>/);
    // The command that unpins names the skill it unpins.
    expect(html).toContain('aria-label="Désépingler tdd-workflow"');
  });

  test("says how many skills each source holds", () => {
    const html = render(createElement(SkillScopeEditor, { projectId: "p", scope: { sources: [], skills: [] }, sources: [source("ecc")], baseSkills: [] }));
    expect(html).toContain("2 compétences");
  });

  test("lists the results of a search with the state and the actions of each", () => {
    const noop = () => undefined;
    const html = render(
      createElement(SkillSearchList, {
        results: [skill("git-hooks", "beta"), skill("brainstorming", "ecc"), skill("redis-caching", "beta"), skill("tdd-workflow", "ecc")],
        scope: { sources: ["ecc"], skills: ["tdd-workflow"], excluded: ["redis-caching"] },
        onChange: noop,
        onRead: undefined,
        onNote: noop,
      }),
    );
    expect(html).toContain("hors périmètre");
    expect(html).toContain("écartée");
    expect(html).toContain("disponible");
    expect(html).toContain("épinglée");
    // A skill of a chosen source, as one out of scope, may be pinned or set aside; a pinned one
    // unpins alone, and a set-aside one goes back alone.
    expect(html.match(/>Épingler<\/button>/g)?.length).toBe(2);
    expect(html.match(/>Écarter<\/button>/g)?.length).toBe(2);
    expect(html.match(/>Rétablir<\/button>/g)?.length).toBe(1);
    expect(html.match(/>Désépingler<\/button>/g)?.length).toBe(1);
    // A result says the source it comes from, before its description.
    expect(html).toContain("beta · git-hooks in short");
    expect(html).toContain("ecc · brainstorming in short");
    // The commands name the skill they act on.
    expect(html).toContain('aria-label="Épingler brainstorming"');
    expect(html).toContain('aria-label="Écarter brainstorming"');
    expect(html).toContain('aria-label="Épingler git-hooks"');
    expect(html).toContain('aria-label="Écarter git-hooks"');
    expect(html).toContain('aria-label="Rétablir redis-caching"');
    expect(html).toContain('aria-label="Désépingler tdd-workflow"');
  });

  test("offers the search behind a placeholder that names it, and writes its heads at the level asked", () => {
    const html = render(createElement(SkillScopeEditor, { projectId: "p", scope: { sources: ["ecc"], skills: [] }, sources: [source("ecc")], baseSkills: [], onSearchSkills: async () => [] }));
    expect(html).toContain('placeholder="Chercher dans la base"');
    expect(html).not.toContain('aria-label="Toutes les compétences"');
    const deep = render(createElement(SkillScopeEditor, { projectId: "p", scope: { sources: [], skills: [] }, sources: [], baseSkills: [], headingLevel: 3 }));
    expect(deep).toContain("<h3");
    expect(deep).not.toContain("<h2");
    const plain = render(createElement(SkillScopeEditor, { projectId: "p", scope: { sources: [], skills: [] }, sources: [], baseSkills: [] }));
    expect(plain).toContain("<h2");
    expect(plain).not.toContain("<h3");
  });

  test("shows first the configuration of the project by its folder, unless asked otherwise", () => {
    const html = render(createElement(SkillScopeEditor, { projectId: "p", scope: { sources: [], skills: [] }, sources: [source("ecc")], baseSkills: [] }));
    // Without an answer of the daemon the block says the folder is being read, and it comes before the sources.
    expect(html.indexOf("Configuration du projet")).toBeGreaterThan(-1);
    expect(html.indexOf("Lecture du dossier…")).toBeGreaterThan(-1);
    expect(html.indexOf("Lecture du dossier…")).toBeLessThan(html.indexOf("<span>ecc</span>"));
    expect(html).toContain(">Relire le dossier</button>");
    const bare = render(createElement(SkillScopeEditor, { projectId: "p", scope: { sources: [], skills: [] }, sources: [source("ecc")], baseSkills: [], folder: false }));
    expect(bare).not.toContain("Configuration du projet");
    expect(bare).toContain("<span>ecc</span>");
  });
});

describe("the scope shown", () => {
  const scope: ProjectSkillScope = { sources: [], skills: [] };
  const sentSkills: ProjectSkillScope = { sources: ["ecc"], skills: ["tdd-workflow"] };

  test("shows the scope sent while the daemon has not answered", () => {
    expect(scopeShown({ id: "p", at: null, skills: sentSkills }, "p", "2026-12-10T10:00:00.000Z", scope)).toBe(sentSkills);
  });

  test("keeps the scope answered while the record of the props is older, or carries no date", () => {
    expect(scopeShown({ id: "p", at: "2026-12-11T10:00:00.000Z", skills: sentSkills }, "p", "2026-12-10T10:00:00.000Z", scope)).toBe(sentSkills);
    expect(scopeShown({ id: "p", at: "2026-12-11T10:00:00.000Z", skills: sentSkills }, "p", null, scope)).toBe(sentSkills);
    expect(scopeShown({ id: "p", at: "2026-12-11T10:00:00.000Z", skills: sentSkills }, "p", undefined, scope)).toBe(sentSkills);
  });

  test("gives the scope of the props back when the record carries the answer or is newer", () => {
    expect(scopeShown({ id: "p", at: "2026-12-11T10:00:00.000Z", skills: sentSkills }, "p", "2026-12-11T10:00:00.000Z", scope)).toBe(scope);
    expect(scopeShown({ id: "p", at: "2026-12-11T10:00:00.000Z", skills: sentSkills }, "p", "2026-12-12T10:00:00.000Z", scope)).toBe(scope);
  });

  test("shows the scope of the props when the scope sent belongs to another project", () => {
    expect(scopeShown({ id: "other", at: null, skills: sentSkills }, "p", "2026-12-10T10:00:00.000Z", scope)).toBe(scope);
  });
});

describe("the cap of the notes", () => {
  const scopeWithNotes = (count: number, extra?: [string, string]): ProjectSkillScope => {
    const notes: Record<string, string> = {};
    for (let index = 0; index < count; index += 1) notes[`skill-${index}`] = `Note ${index}`;
    if (extra) notes[extra[0]] = extra[1];
    return { sources: [], skills: [], notes };
  };

  test("stops a thirteenth note, and lets an eleventh, an edit, and a first through", () => {
    // Twelve notes and a skill without one: the cap is reached.
    expect(noteCapReached(scopeWithNotes(12), "brainstorming")).toBe(true);
    // Twelve notes and the skill already has one: an edit goes through.
    expect(noteCapReached(scopeWithNotes(12, ["brainstorming", "Written."]), "brainstorming")).toBe(false);
    // Eleven notes: there is room.
    expect(noteCapReached(scopeWithNotes(11), "brainstorming")).toBe(false);
    // No note at all.
    expect(noteCapReached(scopeWithNotes(0), "brainstorming")).toBe(false);
  });
});
