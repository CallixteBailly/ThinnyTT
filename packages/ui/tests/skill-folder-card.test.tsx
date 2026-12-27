import { afterAll, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import type { ProjectRecord, ProjectSkillFolderReading, ProjectSkillScope } from "@thinnytt/shared";
import { api } from "../src/api";
import {
  SkillFolderCard,
  SkillFolderFacts,
  type SkillFolderFactsProps,
  linksLine,
  outcomeLine,
  scopeOrigin,
  stackLine,
} from "../src/components/SkillFolderCard";
import { LangProvider, tr, type UiLang } from "../src/i18n";

/**
 * The configuration of a project by its folder, as the editor of its scope shows it first: where
 * the scope comes from, the skills the folder holds, the way to read the folder again. The
 * sentences are seen without a browser; the reading and the press mount on happy-dom, on the
 * pattern of approvals-mode-ui.test.tsx.
 */

const globalAny = globalThis as unknown as Record<string, unknown>;
const GLOBAL_NAMES = ["window", "document", "navigator", "HTMLElement", "Element", "Node", "getComputedStyle", "IS_REACT_ACT_ENVIRONMENT"];
const savedGlobals: Record<string, unknown> = {};
for (const name of GLOBAL_NAMES) savedGlobals[name] = globalAny[name];
const win = new Window();
globalAny.window = win;
globalAny.document = win.document;
globalAny.navigator = win.navigator;
globalAny.HTMLElement = win.HTMLElement;
globalAny.Element = win.Element;
globalAny.Node = win.Node;
globalAny.getComputedStyle = win.getComputedStyle.bind(win);
// The presses go through act: React is told this environment waits for them.
globalAny.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  for (const name of GLOBAL_NAMES) {
    if (savedGlobals[name] === undefined) delete globalAny[name];
    else globalAny[name] = savedGlobals[name];
  }
});

const OPEN: ProjectSkillScope = { sources: [], skills: [] };
const FROM_FOLDER: ProjectSkillScope = { sources: ["ecc", "vercel"], skills: ["vercel-react-best-practices"], setBy: "folder" };
const BY_HAND: ProjectSkillScope = { sources: ["ecc"], skills: [] };
const NONE = { enabled: true, store: true, skills: [], held: [] };

/** What the daemon answers about a folder on Next.js and Prisma 7, with two links and a name held. */
const reading = (over: Partial<ProjectSkillFolderReading> = {}): ProjectSkillFolderReading => ({
  exists: true,
  // Node.js chooses no source: the daemon leaves it out of the names a line reads.
  stack: { tools: ["Next.js", "Prisma", "Node.js (package.json)"], prismaMajor: 7, taught: ["Next.js", "Prisma 7"] },
  scope: FROM_FOLDER,
  links: {
    enabled: true,
    store: true,
    skills: [
      { name: "vercel-react-best-practices", linked: true },
      { name: "deploy-guide", linked: false },
    ],
    held: ["mine"],
  },
  ...over,
});

const facts = (over: Partial<SkillFolderFactsProps> = {}): SkillFolderFactsProps => ({
  scope: FROM_FOLDER,
  reading: reading(),
  failure: null,
  busy: false,
  outcome: null,
  onReread: () => undefined,
  headingLevel: 3,
  ...over,
});

const render = (lang: UiLang, props: SkillFolderFactsProps): string =>
  renderToStaticMarkup(createElement(LangProvider, { lang }, createElement(SkillFolderFacts, props))).replaceAll("&#x27;", "'");

const fr = tr.bind(null, "fr");

describe("the configuration of a project by its folder", () => {
  test("says where the scope comes from, and what the folder announces", () => {
    const tools = "Next.js, Prisma 7";
    // Read from the folder: no warning, a reading would change nothing.
    const fromFolder = render("fr", facts());
    expect(fromFolder).toContain(`Déduit du dossier : ${tools}.`);
    expect(fromFolder).not.toContain("Remplace les sources");
    // The whole base, and a folder that calls for a scope: reading it applies the scope.
    expect(render("fr", facts({ scope: OPEN }))).toContain(`Toute la base. Le dossier annonce ${tools} : le lire applique son périmètre.`);
    // Set by hand: the folder is named, and the press is warned.
    const byHand = render("fr", facts({ scope: BY_HAND }));
    expect(byHand).toContain(`Réglé à la main. Le dossier annonce ${tools}.`);
    expect(byHand).toContain("Remplace les sources et les compétences choisies à la main. Les notes et les compétences écartées restent.");
    expect(byHand).toContain(">Relire le dossier</button>");
    // No framework the base teaches: the whole base stays, whoever set the scope.
    const plain = reading({ scope: null, stack: { tools: ["Node.js (package.json)"], prismaMajor: null, taught: [] } });
    expect(render("fr", facts({ scope: OPEN, reading: plain }))).toContain("Toute la base. Le dossier n'annonce aucun framework que la base enseigne.");
    expect(render("fr", facts({ scope: BY_HAND, reading: plain }))).toContain("Réglé à la main. Le dossier n'annonce aucun framework que la base enseigne.");
    // A scope the folder set, whose folder names none any more.
    expect(render("fr", facts({ reading: reading({ scope: null }) }))).toContain("Déduit du dossier, qui n'annonce plus de framework que la base enseigne.");
  });

  test("says when the folder is being read, could not be, or is gone, and presses nothing then", () => {
    const waiting = render("fr", facts({ reading: null }));
    expect(waiting).toContain("Lecture du dossier…");
    // One fact alone: nothing is known of the links yet.
    expect(waiting).not.toContain("Dans le dossier");
    expect(waiting).toMatch(/<button[^>]*disabled=""[^>]*>Relire le dossier<\/button>/);
    expect(render("fr", facts({ reading: null, failure: "Le dossier n'a pas pu être lu." }))).toContain("Le dossier n'a pas pu être lu.");
    const gone = render("fr", facts({ reading: reading({ exists: false }) }));
    expect(gone).toContain("Le dossier du projet est introuvable.");
    expect(gone).toMatch(/<button[^>]*disabled=""[^>]*>Relire le dossier<\/button>/);
    // A folder that is there: the press is free.
    expect(render("fr", facts())).not.toMatch(/<button[^>]*disabled=""/);
  });

  test("names the skills the folder holds, where, and which is not linked", () => {
    const html = render("fr", facts());
    expect(html).toContain("2 compétences liées, lisibles par les agents lancés hors de ThinnyTT");
    expect(html).toContain('<ul class="skfc-skills"');
    expect(html).toContain('<span>vercel-react-best-practices</span></li>');
    // A skill whose link does not stand yet, and a name held by something else: said beside it.
    expect(html).toContain('<span>deploy-guide</span><span class="skse-state">à lier</span>');
    expect(html).toContain('<span>mine</span><span class="skse-state">nom occupé</span>');
    expect(html).toContain('<code class="is-code">.agents/skills</code>');
    expect(html).toContain('<code class="is-code">.claude/skills</code>');
    // One skill reads in the singular.
    const one = reading({ links: { ...NONE, skills: [{ name: "vercel-react-best-practices", linked: true }] } });
    expect(render("fr", facts({ reading: one }))).toContain("1 compétence liée, lisible par les agents lancés hors de ThinnyTT");
  });

  test("says when nothing is linked, and why", () => {
    // The setting is off.
    const off = render("fr", facts({ reading: reading({ links: { ...NONE, enabled: false } }) }));
    expect(off).toContain("Les liens sont désactivés (Réglages, Compétences). Les compétences passent seulement par les ordres de ThinnyTT.");
    expect(off).not.toContain('<ul class="skfc-skills"');
    // The whole base: nothing is linked, it would flood the folder.
    expect(render("fr", facts({ scope: OPEN, reading: reading({ links: NONE }) }))).toContain(
      "Aucune compétence liée : le projet travaille avec toute la base, et la lier en entier emplirait le dossier.",
    );
    // A closed scope whose skills are all read elsewhere.
    expect(render("fr", facts({ scope: BY_HAND, reading: reading({ links: NONE }) }))).toContain(
      "Rien à lier : les compétences du périmètre sont déjà lisibles au niveau de l'utilisateur.",
    );
    // The link to the base does not stand.
    expect(render("fr", facts({ reading: reading({ links: { ...reading().links, store: false } }) }))).toContain(
      "Le lien vers la base de ThinnyTT n'est pas écrit : les compétences liées ne seront pas lues.",
    );
  });

  test("says what a reading asked here wrote", () => {
    const wrote = { linked: ["deploy-guide", "find-guides"], kept: ["vercel-react-best-practices"], removed: ["old-guide"], held: [] };
    expect(render("fr", facts({ outcome: wrote }))).toContain("2 compétences liées, 1 lien retiré.");
    expect(render("fr", facts({ outcome: { ...wrote, linked: ["deploy-guide"], removed: [] } }))).toContain("1 compétence liée.");
    expect(render("fr", facts({ outcome: { linked: [], kept: ["a"], removed: ["a", "b", "c"], held: [] } }))).toContain("3 liens retirés.");
    expect(render("fr", facts({ outcome: { linked: [], kept: [], removed: [], held: [] } }))).toContain("Le dossier n'a rien changé.");
    expect(render("fr", facts())).not.toContain("Le dossier n'a rien changé.");
  });

  test("writes the line of the frameworks the daemon names, and counts the seventh", () => {
    const line = (taught: string[]) => stackLine({ tools: [], prismaMajor: null, taught }, fr);
    expect(line(["Next.js", "Prisma 7"])).toBe("Next.js, Prisma 7");
    // Seven at the most: four React fronts, two mobile frameworks, Prisma. The last one is counted, in the singular.
    expect(line(["React", "Next.js", "Remix", "Preact", "Expo", "React Native", "Prisma 7"])).toBe(
      "React, Next.js, Remix, Preact, Expo, React Native, et 1 autre",
    );
    expect(line([])).toBe("");
    // The sentences built on it, with the same reader.
    expect(linksLine(OPEN, reading({ links: NONE }), fr)).toBe("Aucune compétence liée : le projet travaille avec toute la base, et la lier en entier emplirait le dossier.");
    expect(linksLine(BY_HAND, reading({ links: NONE }), fr)).toContain("Rien à lier");
    expect(scopeOrigin(OPEN, null, null, fr)).toBe("Lecture du dossier…");
    expect(outcomeLine({ linked: ["a"], kept: [], removed: ["b", "c"], held: [] }, fr)).toBe("1 compétence liée, 2 liens retirés.");
  });

  test("speaks English, and writes its heading at the level asked", () => {
    const english = render("en", facts({ scope: BY_HAND }));
    expect(english).toContain("Project setup");
    expect(english).toContain("Set by hand. The folder names Next.js, Prisma 7.");
    expect(english).toContain("2 skills linked, readable by the agents launched outside ThinnyTT");
    expect(english).toContain(">Read the folder again</button>");
    expect(english).toContain("<h3");
    expect(render("fr", facts({ headingLevel: 2 }))).toContain("<h2");
  });

  test("reads the folder when it comes and when the scope changed, and a press asks the daemon", async () => {
    const asked: string[] = [];
    const configured: string[] = [];
    const originalFolder = api.getProjectSkillFolder;
    const originalConfigure = api.configureProjectSkills;
    const project = { id: "p9", name: "kappa", skills: FROM_FOLDER, updatedAt: "2026-12-27T16:00:00.000Z" } as ProjectRecord;
    api.getProjectSkillFolder = async (id) => {
      asked.push(id);
      return reading();
    };
    api.configureProjectSkills = async (id) => {
      configured.push(id);
      return { ...reading(), project, outcome: { linked: ["deploy-guide"], kept: ["vercel-react-best-practices"], removed: [], held: [] } };
    };
    try {
      const host = win.document.createElement("div");
      win.document.body.appendChild(host);
      const root = createRoot(host);
      const saved: ProjectRecord[] = [];
      const card = (scope: ProjectSkillScope, scopeUpdatedAt: string) =>
        createElement(
          LangProvider,
          { lang: "fr" },
          createElement(SkillFolderCard, { projectId: "p9", scope, scopeUpdatedAt, onSaved: (record: ProjectRecord) => saved.push(record) }),
        );
      await act(async () => {
        root.render(card(OPEN, "2026-12-27T10:00:00.000Z"));
      });
      expect(asked).toEqual(["p9"]);
      expect(host.textContent).toContain("Toute la base. Le dossier annonce");

      // The record of the project changed: the folder is read again.
      await act(async () => {
        root.render(card(FROM_FOLDER, "2026-12-27T16:00:00.000Z"));
      });
      expect(asked).toEqual(["p9", "p9"]);
      expect(host.textContent).toContain("Déduit du dossier");

      const button = Array.from(host.querySelectorAll("button")).find((item) => item.textContent === "Relire le dossier");
      expect(button?.disabled).toBe(false);
      await act(async () => {
        button!.click();
      });
      expect(configured).toEqual(["p9"]);
      expect(saved).toEqual([project]);
      expect(host.textContent).toContain("1 compétence liée.");
      await act(async () => {
        root.unmount();
      });
    } finally {
      api.getProjectSkillFolder = originalFolder;
      api.configureProjectSkills = originalConfigure;
    }
  });

  test("when the folder cannot be read, says so and lets nothing be pressed", async () => {
    const originalFolder = api.getProjectSkillFolder;
    api.getProjectSkillFolder = async () => {
      throw new Error("offline");
    };
    try {
      const host = win.document.createElement("div");
      win.document.body.appendChild(host);
      const root = createRoot(host);
      await act(async () => {
        root.render(createElement(LangProvider, { lang: "fr" }, createElement(SkillFolderCard, { projectId: "p9", scope: OPEN })));
      });
      expect(host.textContent).toContain("Le dossier n'a pas pu être lu.");
      expect(host.querySelector("button")?.disabled).toBe(true);
      await act(async () => {
        root.unmount();
      });
    } finally {
      api.getProjectSkillFolder = originalFolder;
    }
  });
});
