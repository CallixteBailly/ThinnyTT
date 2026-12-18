import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DEFAULT_SETTINGS,
  type BaseSkill,
  type ProjectRecord,
  type ProjectSkillScope,
  type SkillSourceInfo,
  type ThinnySettings,
} from "@thinnytt/shared";
import { ProjectsPane } from "../src/components/settings/ProjectsPane";
import { SettingsProvider, type SettingsBag } from "../src/components/settings/primitives";
import { LangProvider, type UiLang } from "../src/i18n";
import { str } from "../src/settingsStrings";

// Rendered once, without a browser: the daemon is never asked, so what shows is what shows first.
// No emoji, no pictograph, no arrow: the words carry the meaning alone.
const NO_PICTOGRAPH = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;
const EM_DASH = String.fromCharCode(0x2014);
const CURLY_APOSTROPHE = String.fromCharCode(0x2019);

const sourceInfo = (id: string, name: string, count: number): SkillSourceInfo => ({
  id,
  name,
  repository: "",
  license: "",
  version: null,
  tag: null,
  commit: null,
  count,
  description: null,
  requirement: null,
  mcp: null,
  ready: true,
});

const sources: SkillSourceInfo[] = [sourceInfo("ecc", "Everything Claude Code", 2), sourceInfo("rea", "REA", 1)];

const base: BaseSkill[] = [
  {
    name: "redis-caching",
    description: "Cache sessions with Redis.",
    source: "ecc",
    dir: "/base/redis-caching",
    file: "/base/redis-caching/SKILL.md",
    hasScripts: false,
  },
  {
    name: "tdd-workflow",
    description: "Write the test first.",
    source: "ecc",
    dir: "/base/tdd-workflow",
    file: "/base/tdd-workflow/SKILL.md",
    hasScripts: true,
  },
  {
    name: "react-testing",
    description: "Test React components.",
    source: "rea",
    dir: "/base/react-testing",
    file: "/base/react-testing/SKILL.md",
    hasScripts: false,
  },
];

function project(id: string, name: string, skills?: ProjectSkillScope): ProjectRecord {
  return {
    id,
    name,
    path: `/Users/me/${id}`,
    defaultAgent: "claude",
    gitBranch: null,
    skills,
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-10T10:00:00.000Z",
  };
}

/** Alpha works with one source and one single skill; Beta works with nothing of the base. */
const alpha = project("alpha", "Alpha", { sources: ["ecc"], skills: ["redis-caching"] });
const beta = project("beta", "Beta", { sources: [], skills: [] });

interface RenderOptions {
  projects?: ProjectRecord[];
  skillBase?: BaseSkill[];
  skillSources?: readonly SkillSourceInfo[];
  settings?: Partial<ThinnySettings>;
  lang?: UiLang;
}

function render(options: RenderOptions = {}): string {
  const bag: SettingsBag = {
    settings: { ...DEFAULT_SETTINGS, ...options.settings },
    agents: [],
    change: async () => true,
    status: { catalog: null, assistantKeySaved: false, computerUse: null },
    setAssistantKeySaved: () => undefined,
    setComputerUse: () => undefined,
  };
  const pane: ReactElement = createElement(ProjectsPane, {
    active: true,
    projects: options.projects,
    skillBase: options.skillBase,
    skillSources: options.skillSources,
    onSearchSkills: async () => [],
  });
  return renderToStaticMarkup(
    createElement(LangProvider, { lang: options.lang ?? "fr" }, createElement(SettingsProvider, { value: bag }, pane)),
  ).replaceAll("&#x27;", "'");
}

const withBase = (projects: ProjectRecord[], settings: Partial<ThinnySettings> = {}, lang: UiLang = "fr") =>
  render({ projects, skillBase: base, skillSources: sources, settings, lang });

describe("the tab Projets of the settings", () => {
  test("says that no project exists yet, and nothing else", () => {
    const html = render({ projects: [], skillBase: base, skillSources: sources });
    expect(html).toContain("Aucun projet pour l'instant");
    expect(html).not.toContain('id="set-project"');
    expect(html).not.toContain('id="set-project-memory"');
    expect(html).not.toContain("Compétences du projet");
    expect(html).not.toContain("Mémoire du projet");
    // Nothing is checked on a project that is not there: no box at all.
    expect(html).not.toContain('class="switch"');
  });

  test("opens on the first project, its folder, and a switch per source of the base, ticked as the project works with it", () => {
    const html = withBase([alpha, beta]);
    expect(html).toMatch(/<span class="cselect-label">Alpha<\/span>/);
    expect(html).toContain("Dossier du projet");
    expect(html).toContain("/Users/me/alpha");
    // Each source carries a switch of the editor: a label holding the box and the name of the source.
    expect(html).toMatch(/<label class="skse-switch"><input type="checkbox"[^>]*checked=""[^>]*><span>Everything Claude Code<\/span><\/label>/);
    expect(html).toMatch(/<label class="skse-switch"><input type="checkbox"[^>]*><span>REA<\/span><\/label>/);
    expect(html).not.toMatch(/<input type="checkbox"[^>]*checked=""[^>]*><span>REA<\/span>/);
    expect(html).toContain("Everything Claude Code");
    // Each source says again how many skills it holds, in the plural it needs.
    expect(html).toContain("2 compétences");
    expect(html).toContain("1 compétence");
    // The project pins one skill: the head of the pinned says it with its count.
    expect(html).toMatch(/Épinglées<span class="journal-count">1<\/span>/);
    expect(html).toContain("Rien de coché : toute la base");
  });

  test("shows the skills pinned of the project as rows, each with its own unpin button", () => {
    const html = withBase([alpha]);
    expect(html.match(/class="brs-name">redis-caching</g)).toHaveLength(1);
    expect(html.match(/>Désépingler<\/button>/g)).toHaveLength(1);
    expect(html).not.toMatch(/Épinglées<span class="journal-count">0<\/span><\/h3><p class="journal-empty">Aucune compétence épinglée\.<\/p>/);
    // A project that pins nothing says so under the head of the pinned, and draws no row there.
    const none = withBase([beta]);
    expect(none).toMatch(/Épinglées<span class="journal-count">0<\/span><\/h3><p class="journal-empty">Aucune compétence épinglée\.<\/p>/);
    expect(none).not.toContain("Désépingler");
    expect(none).not.toContain("skill-chip");
  });

  test("learns after each order on by default, and reads the memory before saying anything about it", () => {
    const html = withBase([beta]);
    expect(html).toMatch(/<input[^>]*id="set-project-memory"[^>]*checked=""/);
    expect(withBase([beta], { projectMemory: false })).not.toMatch(
      /id="set-project-memory"[^>]*checked=""/,
    );
    // The memory is being read: the page says that, and claims neither a fact nor an empty one.
    expect(html).toContain("Lecture en cours…");
    expect(html).not.toContain("Rien de retenu pour l'instant");
    expect(html).not.toContain("Le démon n'a pas répondu");
    // Forgetting everything waits for the memory to be read.
    expect(html).toMatch(/<button[^>]*type="button"[^>]*disabled=""[^>]*>Oublier la mémoire de ce projet<\/button>/);
  });

  test("keeps a note by hand through a button, which waits for a text, and sends no form", () => {
    const html = withBase([beta]);
    expect(html).toContain('id="set-project-fact"');
    // Rendered once, the attribute keeps the name React gives it.
    expect(html).toMatch(/<input[^>]*id="set-project-fact"[^>]*maxlength="200"/i);
    expect(html).toMatch(/<button[^>]*type="button"[^>]*disabled=""[^>]*>Retenir<\/button>/);
    expect(html).not.toContain("<form");
    expect(html).not.toContain('type="submit"');
  });

  test("says the base is not installed, and offers no search then", () => {
    const html = render({ projects: [beta] });
    expect(html).toContain("La base de compétences n'est pas installée.");
    expect(html).not.toContain('placeholder="Chercher dans la base"');
    expect(html).not.toContain('class="skse-switch"');
    expect(html).not.toContain("Rien de coché");
  });

  test("holds nothing of the other tabs", () => {
    const html = withBase([alpha, beta]);
    for (const row of [
      'id="set-skill-auto"',
      'id="set-skill-model-choice"',
      'id="set-memory"',
      'id="set-memory-fact"',
      'id="set-acp-command"',
      'id="set-computer-use"',
      'id="set-telegram-token"',
      'id="set-linear-key"',
    ]) {
      expect(html).not.toContain(row);
    }
  });

  test("has the same in English", () => {
    const html = withBase([alpha], {}, "en");
    expect(html).toContain("Skills of the project");
    expect(html).toContain("Nothing ticked: the whole base");
    // The skill pinned shows as a row of the editor, with its own unpin command.
    expect(html).toMatch(/Pinned<span class="journal-count">1<\/span>/);
    expect(html).toContain('class="brs-name">redis-caching<');
    expect(html).toContain(">Unpin</button>");
    expect(html).toContain("2 skills");
    expect(html).toContain("Memory of the project");
    expect(html).toContain("Learn after each order");
    expect(html).toContain("Keep a note for this project");
    expect(html).toContain("Reading…");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Forget the memory of this project<\/button>/);
    expect(html).toContain(">Keep</button>");
  });

  test("keeps the words plain: no pictograph, no em dash, no gradient or blur, and the commands in view", () => {
    for (const lang of ["fr", "en"] as const) {
      const html = withBase([alpha], {}, lang);
      expect(html).not.toMatch(NO_PICTOGRAPH);
      expect(html).not.toContain(EM_DASH);
      expect(html).not.toContain(CURLY_APOSTROPHE);
      expect(html).not.toContain("backdrop-filter");
      expect(html).not.toContain("linear-gradient");
      // The commands are there to be seen, not to appear on hover: keep, and forget everything,
      // which wears the class of the dangerous commands too.
      expect(html.match(/<button[^>]*class="btn btn-sm(?: [^"]*)?"/g)?.length).toBeGreaterThanOrEqual(2);
    }
  });
});

describe("the words of the tab Projets", () => {
  test("fill their placeholders in both languages", () => {
    expect(str("fr", "projectSkillsRemove", { name: "redis-caching" })).toBe("Retirer redis-caching du projet");
    expect(str("en", "projectSkillsRemove", { name: "redis-caching" })).toBe("Remove redis-caching from the project");
    expect(str("en", "projectMemoryUnread")).toBe(
      "The daemon did not answer: the memory of this project could not be read.",
    );
  });
});
