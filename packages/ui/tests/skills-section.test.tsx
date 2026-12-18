import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ProjectSkillUsage, SkillUseStat } from "@thinnytt/shared";
import { LangProvider } from "../src/i18n";
import { BaseMissing, skillBody, SkillsUsed, SkillReader } from "../src/components/report/SkillsSection";

const stat = (name: string, extra: Partial<SkillUseStat> = {}): SkillUseStat => ({ name, source: "alpha", count: 2, sessions: 1, lastUsedAt: "2026-12-16T10:00:00.000Z", ...extra });
const usage: ProjectSkillUsage = { offered: [stat("redis-caching"), stat("pg-tuning", { count: 3, sessions: 2 }), stat("react-testing", { count: 1 })], opened: [stat("redis-caching", { count: 5 })] };
// The server render escapes the straight apostrophe; the tests read it back as it was typed.
const render = (lang: "fr" | "en", element: ReactElement) => renderToStaticMarkup(createElement(LangProvider, { lang }, element)).replaceAll("&#x27;", "'");

describe("what the project used", () => {
  test("lists the skills offered and those opened, with their counts", () => {
    const html = render("fr", createElement(SkillsUsed, { usage, onRead: () => undefined }));
    expect(html).toContain("Utilisées dans ce projet");
    expect(html).toContain("Proposées avec un ordre");
    expect(html).toContain("Ouvertes par l'agent");
    expect(html).toContain("react-testing");
    expect(html).toContain("5 fois dans 1 session");
    // One skill may have run in several sessions: its line says the plural.
    expect(html).toContain("3 fois dans 2 sessions");
    // The counts and the hint take the classes of the pages of a project, and the ids of the
    // sections come from useId, not from static words.
    expect(html).toContain('<span class="journal-count">');
    expect(html).toContain('<p class="brs-hint">');
    expect(html).not.toContain('id="skused"');
    expect(html).not.toContain('id="skused-offered"');
    expect(html).not.toContain('id="skused-opened"');
  });
  test("says so when nothing was used yet", () => {
    const html = render("en", createElement(SkillsUsed, { usage: { offered: [], opened: [] }, onRead: () => undefined }));
    expect(html).toContain("None yet");
    // Both lists empty: the word of the section alone, not one more word per list.
    expect(html).not.toContain("None.");
  });
  test("keeps the word of an empty list when the other has lines", () => {
    const half: ProjectSkillUsage = { offered: [stat("redis-caching")], opened: [] };
    const html = render("fr", createElement(SkillsUsed, { usage: half, onRead: () => undefined }));
    expect(html).toContain("Aucun.");
    expect(html).toContain("redis-caching");
  });
});

describe("the part of the base when it answers empty", () => {
  test("says the base is missing instead of showing bare empty lists", () => {
    const html = render("fr", createElement(BaseMissing));
    expect(html).toContain("Sources de compétences");
    expect(html).toContain("La base de compétences n'est pas installée.");
    // The editor is not mounted: no list of sources, no empty list of pinned skills.
    expect(html).not.toContain("<ul");
    expect(render("en", createElement(BaseMissing))).toContain("The skill base is not installed.");
  });
});

describe("the body of a skill", () => {
  test("drops the front matter that opens the text, and the line breaks that follow it", () => {
    expect(skillBody('---\nname: tdd-workflow\ndescription: "Un flux"\nmetadata:\n  origin: ECC\n---\n\n# Workflow\n\nBody.')).toBe("# Workflow\n\nBody.");
    expect(skillBody("---\r\nname: tdd-workflow\r\nsource: ecc\r\n---\r\n\r\n# Workflow\r\n\r\nBody.")).toBe("# Workflow\r\n\r\nBody.");
  });
  test("keeps a text that opens otherwise, and one whose front matter never closes", () => {
    expect(skillBody("# Workflow\n\nBody.")).toBe("# Workflow\n\nBody.");
    expect(skillBody("---\nname: tdd-workflow\nno closing line")).toBe("---\nname: tdd-workflow\nno closing line");
  });
  test("returns empty for the opening line alone", () => {
    expect(skillBody("---")).toBe("");
    expect(skillBody("---\n")).toBe("");
    expect(skillBody("---\r\n")).toBe("");
    expect(skillBody("---\n---\n")).toBe("");
  });
});

describe("reading a skill", () => {
  test("renders its text as Markdown and names it", async () => {
    const skill = { name: "redis-caching", source: "alpha", path: "/base/SKILL.md", content: "# Cache\n\nUse Redis." };
    // The Markdown engine of the console loads on demand: the first render starts the load,
    // the next one shows the real markup once it has landed. One render alone would show
    // the plain text of the loading state.
    render("fr", createElement(SkillReader, { skill, onClose: () => undefined }));
    let html = render("fr", createElement(SkillReader, { skill, onClose: () => undefined }));
    for (let waited = 0; !html.includes("<h1") && waited < 2000; waited += 50) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      html = render("fr", createElement(SkillReader, { skill, onClose: () => undefined }));
    }
    expect(html).toContain("redis-caching");
    expect(html).toContain("<h1");
    expect(html).toContain("Use Redis.");
    // The id of the reader comes from useId as well.
    expect(html).not.toContain('id="skread"');
  });
});
