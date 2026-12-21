import { describe, expect, test } from "bun:test";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { DetectedProject, DetectProjectsResponse, ProjectRecord } from "@thinnytt/shared";
import {
  AddProjectSheet,
  DetectedProjectList,
  addedProjectsNote,
  detectNoteOf,
  folderNoteOf,
  projectKindsLine,
} from "../src/components/AddProjectSheet";
import { SimpleProjects } from "../src/components/SimpleProjects";
import { pickFolder } from "../src/api";
import { LangProvider, type UiLang } from "../src/i18n";

// Rendered once, without a browser: no daemon is asked and no panel of the Mac is there, so what
// shows is what shows first. No emoji, no pictograph, no arrow: the words carry the meaning alone.
const NO_PICTOGRAPH = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;

const THINNY: ProjectRecord = {
  id: "p-thinny",
  name: "ThinnyTT",
  path: "/Users/nom/Projets/thinny",
  defaultAgent: "claude",
  gitBranch: "main",
  instructions: "",
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
};

const DETECTED: Array<DetectedProject & { known: boolean }> = [
  { path: "/Users/nom/Projets/thinny", name: "thinny", kinds: ["git", "node"], markers: [".git", "package.json"], known: true },
  { path: "/Users/nom/Projets/atelier", name: "atelier", kinds: ["git", "python"], markers: [".git", "pyproject.toml"], known: false },
  { path: "/Users/nom/Projets/scripts", name: "scripts", kinds: ["rust"], markers: ["Cargo.toml"], known: false },
];

const READING: DetectProjectsResponse = {
  root: "/Users/nom/Projets",
  projects: DETECTED,
  scanned: 412,
  truncated: false,
};

function render(lang: UiLang, node: ReactNode): string {
  return renderToStaticMarkup(createElement(LangProvider, { lang }, node)).replaceAll("&#x27;", "'");
}

function renderSheet(lang: UiLang): string {
  return render(
    lang,
    createElement(AddProjectSheet, {
      lang,
      projects: [THINNY],
      onClose: () => undefined,
      onAdd: async () => ({ added: [], failed: [] }),
      onAdded: () => undefined,
    }),
  );
}

function renderView(lang: UiLang, withAdd: boolean): string {
  return render(
    lang,
    createElement(SimpleProjects, {
      lang,
      projects: withAdd ? [THINNY] : [],
      sessions: [],
      openProjectId: null,
      refreshKey: 0,
      journal: null,
      error: null,
      onOpenProject: () => undefined,
      onBack: () => undefined,
      onSelectSession: () => undefined,
      ...(withAdd ? { onAddProjects: async () => ({ added: [], failed: [] }) } : {}),
    }),
  );
}

describe("the view Projets", () => {
  test("keeps its way to add a project in the bar of the view, at the right of what the view is for", () => {
    const html = renderView("fr", true);
    expect(html).toContain("<h1>Projets</h1>");
    expect(html).toContain(
      '<div class="nod-view-bar"><div class="nod-view-lead"><p>Ce qui a été fait, ce qui est en cours et ce qui attend, projet par projet.</p>',
    );
    expect(html).toContain('<button type="button" class="btn nod-view-action">');
    expect(html).toContain("<span>Ajouter un projet</span></button>");
    // Nothing was said yet: the line of the outcome is there, empty, and says nothing.
    expect(html).toContain('<p class="nod-view-note" role="status"></p>');
    // The sheet is closed until the button is pressed.
    expect(html).not.toContain('role="dialog"');
  });

  test("offers no way to add when the shell gives it none, and says where to add one when there is no project", () => {
    const html = renderView("en", false);
    expect(html).not.toContain("nod-view-action");
    expect(html).toContain("No project yet. Add a folder with the Add a project button.");
  });
});

describe("the sheet that adds projects", () => {
  test("opens on one folder: its path to write, what the daemon will answer of it, and nothing to add yet", () => {
    const html = renderSheet("fr");
    expect(html).toContain('role="dialog"');
    expect(html).toMatch(/<h2 id="[^"]*">Ajouter un projet<\/h2>/);
    // Two ways, and the first is the one shown.
    expect(html).toContain('<button type="button" class="seg-btn is-on" aria-pressed="true">Un dossier</button>');
    expect(html).toContain('<button type="button" class="seg-btn" aria-pressed="false">Détecter des projets</button>');
    expect(html).toContain('<label for="add-project-path">Dossier du projet</label>');
    expect(html).toContain('id="add-project-path"');
    expect(html).toContain('placeholder="/Users/toi/Projets/mon-projet"');
    // No panel of the Mac in a plain browser: its way is not offered, and the hint does not name it.
    expect(html).not.toContain("Parcourir…");
    expect(html).toContain("Écris le chemin d'un dossier.");
    // Nothing to add yet, and no list.
    expect(html).toContain('<button type="submit" class="btn btn-go" disabled="">Ajouter le projet</button>');
    expect(html).not.toContain("add-project-list");
    expect(html).toContain(">Annuler</button>");
    expect(html).not.toMatch(NO_PICTOGRAPH);
    expect(html).not.toContain(String.fromCharCode(0x2014));
  });

  test("has the same in English", () => {
    const html = renderSheet("en");
    expect(html).toMatch(/<h2 id="[^"]*">Add a project<\/h2>/);
    expect(html).toContain(">One folder</button>");
    expect(html).toContain(">Detect projects</button>");
    expect(html).toContain('<label for="add-project-path">Project folder</label>');
    expect(html).toContain("Write the path of a folder.");
    expect(html).toContain(">Add the project</button>");
    expect(html).toContain(">Cancel</button>");
    expect(html).not.toMatch(NO_PICTOGRAPH);
  });
});

describe("the list of the projects a folder holds", () => {
  test("draws one row per project: its name, what told it is a project, its folder, and its checkbox", () => {
    const html = render(
      "fr",
      createElement(DetectedProjectList, {
        lang: "fr",
        projects: DETECTED,
        ticked: { "/Users/nom/Projets/atelier": true },
        onToggle: () => undefined,
      }),
    );
    expect(html.match(/class="nod-item-card"/g)!.length).toBe(3);
    expect(html).toContain("<b>atelier</b>");
    expect(html).toContain('<span class="add-project-meta">Git · Python</span>');
    expect(html).toContain('<span class="is-code add-project-path" title="/Users/nom/Projets/atelier">');
    // The path of the owner reads from its home, never with its name; the whole path stays in its
    // title, and the path breaks after its slash.
    expect(html).toContain("~/Projets/<wbr/>atelier");
    // A project ThinnyTT knows is ticked and left alone; one to add follows what was ticked.
    expect(html).toContain(
      '<input type="checkbox" disabled="" checked=""/><span class="add-project-text"><b>thinny</b><span class="add-project-meta">Déjà ajouté</span>',
    );
    expect(html).toContain('<input type="checkbox" checked=""/><span class="add-project-text"><b>atelier</b>');
    expect(html).toContain('<input type="checkbox"/><span class="add-project-text"><b>scripts</b>');
    expect(html).toContain("Rust");
    // Every row to add can be locked while the sheet adds; the one known already always is.
    const locked = render(
      "fr",
      createElement(DetectedProjectList, { lang: "fr", projects: DETECTED, ticked: {}, disabled: true, onToggle: () => undefined }),
    );
    expect(locked.match(/<input type="checkbox" disabled=""\/>/g)!.length).toBe(2);
  });

  test("names what told a folder is a project in words the reader knows", () => {
    expect(projectKindsLine(["git", "dotnet", "cpp", "typescript"])).toBe("Git · .NET · C++ · TypeScript");
    // A kind the page has no word for is said as the daemon named it.
    expect(projectKindsLine(["fortran"])).toBe("fortran");
    expect(projectKindsLine([])).toBe("");
  });
});

describe("what the sheet says under its folder", () => {
  test("asks for a folder, then says what the daemon answered of it", () => {
    expect(folderNoteOf("fr", null, false, "", false)).toBe("Écris le chemin d'un dossier.");
    expect(folderNoteOf("fr", null, false, "", true)).toBe("Écris le chemin d'un dossier, ou parcours ton Mac.");
    // While the panel of the Mac is open, the sheet says that it waits for it.
    expect(folderNoteOf("fr", null, false, "", true, true)).toBe(
      "Le panneau de dossiers est ouvert : choisis un dossier, ou annule-le.",
    );
    expect(folderNoteOf("en", { path: "/a", state: "ready" }, false, "", true, true)).toBe(
      "The folder panel is open: choose a folder, or cancel it.",
    );
    expect(folderNoteOf("fr", null, true, "", false)).toBe("Lecture du dossier…");
    expect(folderNoteOf("fr", { path: "/a", state: "missing" }, false, "", false)).toBe(
      "Ce dossier n'existe pas, ou n'est pas un dossier.",
    );
    expect(folderNoteOf("fr", { path: "/a", state: "ready" }, false, "", false)).toBe("Dossier trouvé.");
    expect(folderNoteOf("fr", { path: "/a", state: "known" }, false, "ThinnyTT", false)).toBe("Déjà ajouté : ThinnyTT.");
    expect(folderNoteOf("en", { path: "/a", state: "known" }, false, "ThinnyTT", true)).toBe("Already added: ThinnyTT.");
  });

  test("counts the projects a reading found, and says when it stopped at its budget", () => {
    expect(detectNoteOf("fr", null, false, false)).toBe("Écris le chemin d'un dossier.");
    expect(detectNoteOf("fr", null, true, false)).toBe("Lecture du dossier…");
    expect(detectNoteOf("fr", READING, false, true, true)).toBe(
      "Le panneau de dossiers est ouvert : choisis un dossier, ou annule-le.",
    );
    const none = { ...READING, projects: [], scanned: 40 };
    expect(detectNoteOf("fr", none, false, false)).toBe("Aucun projet trouvé dans ce dossier.");
    const one = { ...READING, projects: DETECTED.slice(0, 1) };
    expect(detectNoteOf("fr", one, false, false)).toBe("1 projet trouvé dans 412 dossiers.");
    expect(detectNoteOf("fr", READING, false, false)).toBe("3 projets trouvés dans 412 dossiers.");
    expect(detectNoteOf("en", READING, false, false)).toBe("3 projects found in 412 folders.");
    expect(detectNoteOf("fr", { ...READING, truncated: true }, false, false)).toBe(
      "3 projets trouvés dans 412 dossiers. La lecture s'est arrêtée à son budget : il peut en rester de plus profonds.",
    );
  });
});

describe("what the view says once its projects are added", () => {
  test("counts them, and names the folder that could not be added", () => {
    expect(addedProjectsNote("fr", { added: [], failed: [] })).toBe("");
    expect(addedProjectsNote("fr", { added: [THINNY], failed: [] })).toBe("ThinnyTT ajouté.");
    expect(addedProjectsNote("fr", { added: [THINNY, THINNY], failed: [] })).toBe("2 projets ajoutés.");
    expect(addedProjectsNote("en", { added: [THINNY], failed: [] })).toBe("ThinnyTT added.");
    const refused = { path: "/Users/nom/Projets/verrouille", error: "Folder not found" };
    expect(addedProjectsNote("fr", { added: [], failed: [refused] })).toBe(
      "~/Projets/verrouille n'a pas pu être ajouté : Folder not found",
    );
    expect(addedProjectsNote("en", { added: [THINNY], failed: [refused] })).toBe(
      "ThinnyTT added. ~/Projets/verrouille could not be added: Folder not found",
    );
  });
});

describe("the panel of folders of the Mac", () => {
  test("answers nothing outside the shell, instead of waiting for a panel that cannot come", async () => {
    // No shell in the test: the promise closes at once on null.
    expect(await pickFolder()).toBeNull();
    expect(await pickFolder({ path: "/Users/nom/Projets" })).toBeNull();
  });
});
