import { describe, expect, test } from "bun:test";
import type { AssistantFact } from "@thinnytt/shared";
import { exportMemoryMarkdown, matchImportedProject, parseImportedMemoryText } from "../src/memory-transfer";

const fact = (id: string, text: string, stage: "stated" | "observed" | "archived" = "stated"): AssistantFact => ({
  id,
  text,
  source: "user",
  area: "about",
  stage,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
});

const BASE = {
  rules: [],
  learnedSkills: [],
  standingInstruction: "Réponds en français.",
  language: "fr" as const,
  exportedAt: new Date("2026-12-16T08:00:00.000Z"),
};

describe("the notes of the projects in an export of the memory, and in an import of it", () => {
  test("the export names each project that keeps something, with its folder and its notes", () => {
    const md = exportMemoryMarkdown({
      ...BASE,
      facts: [fact("f1", "The user lives in Rennes.")],
      projects: [
        {
          name: "alpha",
          path: "/tmp/alpha",
          facts: [fact("p1", "The project tests with Bun."), fact("p2", "An old note", "archived")],
        },
        { name: "beta", path: "/tmp/beta", facts: [] },
      ],
    });
    expect(md).toContain("## Projets\n\n### alpha\n\n_Dossier : /tmp/alpha_\n\n- The project tests with Bun.\n");
    // The notes of the user stay apart; a project that keeps nothing is not named.
    expect(md).toContain("## Souvenirs\n\n### À propos\n\n- The user lives in Rennes. (stated)\n");
    expect(md).not.toContain("beta");
    expect(md).not.toContain("An old note");
    expect(md.indexOf("## Projets")).toBeLessThan(md.indexOf("## Consignes permanentes"));

    // Nothing kept about any project: no section at all.
    expect(exportMemoryMarkdown({ ...BASE, facts: [] })).not.toContain("## Projets");
    expect(
      exportMemoryMarkdown({ ...BASE, facts: [], projects: [{ name: "beta", path: "/tmp/beta", facts: [] }] }),
    ).not.toContain("## Projets");

    const en = exportMemoryMarkdown({
      ...BASE,
      language: "en",
      facts: [],
      projects: [{ name: "alpha", path: "/tmp/alpha", facts: [fact("p1", "Tests first.")] }],
    });
    expect(en).toContain("## Projects\n\n### alpha\n\n_Folder: /tmp/alpha_\n\n- Tests first.\n");

    // A name that would break the Markdown is written on one line, without its hashes.
    const odd = exportMemoryMarkdown({
      ...BASE,
      facts: [],
      projects: [{ name: "al#pha\nbeta", path: "/tmp/alpha", facts: [fact("p1", "One line.")] }],
    });
    expect(odd).toContain("### al pha beta\n");
  });

  test("an import of an export gives every note back to its project, and to the user only his own", () => {
    const md = exportMemoryMarkdown({
      ...BASE,
      facts: [
        fact("f1", "The user lives in Rennes."),
        fact("f2", "Uses Vim.", "observed"),
        { ...fact("f3", "A temporary note."), expiresAt: "2027-01-01T00:00:00.000Z" },
      ],
      projects: [
        {
          name: "alpha",
          path: "/tmp/alpha",
          facts: [fact("p1", "The project tests with Bun."), fact("p2", "Ships on Fridays.")],
        },
        { name: "beta", path: "/tmp/beta", facts: [fact("p3", "Runs on Cloudflare.")] },
      ],
    });
    const { accepted, skipped } = parseImportedMemoryText(md);
    expect(skipped).toBe(0);
    // The stage and the date the export writes after a note come back with it, apart from its text.
    expect(accepted).toEqual([
      { text: "The user lives in Rennes.", area: "about", stage: "stated" },
      { text: "Uses Vim.", area: "about", stage: "observed" },
      { text: "A temporary note.", area: "about", stage: "stated", expiresAt: "2027-01-01T23:59:59.000Z" },
      { text: "The project tests with Bun.", area: "about", project: { name: "alpha", path: "/tmp/alpha" } },
      { text: "Ships on Fridays.", area: "about", project: { name: "alpha", path: "/tmp/alpha" } },
      { text: "Runs on Cloudflare.", area: "about", project: { name: "beta", path: "/tmp/beta" } },
    ]);

    // A date of expiry given alone is read the same way, and a note that carries none stays bare.
    const dayAlone = ["## About", "- A note that expires soon (expires 2027-02-01)", "- A bare note."].join("\n");
    expect(parseImportedMemoryText(dayAlone).accepted).toEqual([
      { text: "A note that expires soon", area: "about", expiresAt: "2027-02-01T23:59:59.000Z" },
      { text: "A bare note.", area: "about" },
    ]);
  });

  test("the rest of an export, which holds no memory, comes back as nothing", () => {
    const md = exportMemoryMarkdown({
      ...BASE,
      facts: [],
      rules: [
        {
          id: "r1",
          text: "Demander avant de supprimer une tâche",
          category: "approval",
          enabled: true,
          createdAt: "2026-12-10T00:00:00.000Z",
          updatedAt: "2026-12-10T00:00:00.000Z",
        },
      ],
      learnedSkills: [
        {
          id: "sk1",
          name: "Tri Outlook",
          description: "Résume les mails urgents",
          body: "1. Lire la boîte\n2. Classer par priorité",
          version: 2,
          history: [],
          stale: false,
          sourceSessionId: null,
          createdAt: "2026-12-10T00:00:00.000Z",
          updatedAt: "2026-12-13T00:00:00.000Z",
        },
      ],
    });
    expect(parseImportedMemoryText(md)).toEqual({ accepted: [], skipped: 0 });
    const en = exportMemoryMarkdown({ ...BASE, language: "en", facts: [] });
    expect(parseImportedMemoryText(en)).toEqual({ accepted: [], skipped: 0 });
  });

  test("a text from another assistant never speaks for a project, not even under a title of projects", () => {
    const foreign = [
      "## Projets",
      "### Mon projet",
      "- Le projet se teste avec Bun",
      "",
      "## À propos",
      "- Développeur indépendant basé à Rennes",
    ].join("\n");
    expect(parseImportedMemoryText(foreign).accepted).toEqual([
      { text: "Le projet se teste avec Bun", area: "about" },
      { text: "Développeur indépendant basé à Rennes", area: "about" },
    ]);

    // A name of project without its folder under it: a note about the user, as before.
    const noFolder = ["## Projets", "### alpha", "- A note under a name without a folder"].join("\n");
    expect(parseImportedMemoryText(noFolder).accepted).toEqual([
      { text: "A note under a name without a folder", area: "about" },
    ]);
  });

  test("a title of the second level closes the projects: what follows is about the user again", () => {
    const md = [
      "## Projets",
      "### alpha",
      "_Dossier : /tmp/alpha_",
      "- The project tests with Bun.",
      "## Leçons",
      "- Lire les logs avant de changer le code",
    ].join("\n");
    expect(parseImportedMemoryText(md).accepted).toEqual([
      { text: "The project tests with Bun.", area: "about", project: { name: "alpha", path: "/tmp/alpha" } },
      { text: "Lire les logs avant de changer le code", area: "lessons" },
    ]);
  });

  test("finds the project of this machine that an exported project stands for", () => {
    const projects = [
      { id: "1", name: "alpha", path: "/tmp/alpha" },
      { id: "2", name: "gamma", path: "/tmp/gamma-one" },
      { id: "3", name: "gamma", path: "/tmp/gamma-two" },
    ];
    // The folder tells, whatever the name has become.
    expect(matchImportedProject({ name: "an old name", path: "/tmp/alpha" }, projects)).toEqual(projects[0]);
    // The folder moved: the name is enough when one project alone bears it.
    expect(matchImportedProject({ name: "alpha", path: "/elsewhere/alpha" }, projects)).toEqual(projects[0]);
    expect(matchImportedProject({ name: "alpha", path: null }, projects)).toEqual(projects[0]);
    // Two projects of the same name and no folder that fits: nothing is guessed.
    expect(matchImportedProject({ name: "gamma", path: "/tmp/gamma-three" }, projects)).toBeNull();
    expect(matchImportedProject({ name: "delta", path: null }, projects)).toBeNull();
    expect(matchImportedProject({ name: "alpha", path: "/tmp/alpha" }, [])).toBeNull();
  });
});
