import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { BaseSkill } from "@thinnytt/shared";
import { SkillBar } from "../src/components/chat/SkillBar";
import { LangProvider, type UiLang } from "../src/i18n";

const skill = (name: string, source: string): BaseSkill => ({
  name,
  description: `The skill ${name}.`,
  source,
  dir: `/base/${name}`,
  file: `/base/${name}/SKILL.md`,
  hasScripts: false,
});

const BASE = [skill("tdd-workflow", "ecc"), skill("redis-caching", "ecc"), skill("react-best-practices", "vercel")];

const buttons = (html: string) => (html.match(/class="skill-chip-x"/g) ?? []).length;

interface RenderOptions {
  pinned?: readonly string[];
  fromProject?: readonly string[];
  lang?: UiLang;
}

// Rendered once, without a browser: the daemon is never asked, so nothing is suggested. What shows
// is what is attached before any order is typed: the pinned skills, then those of the project.
function render(options: RenderOptions = {}): string {
  const bar: ReactElement = createElement(SkillBar, {
    draft: "add a form",
    pinned: options.pinned ?? [],
    fromProject: options.fromProject,
    base: BASE,
    auto: true,
    onMatch: async () => [],
    onSearch: async () => [],
    onPin: async () => undefined,
    onUnpin: async () => undefined,
    onSkippedChange: () => undefined,
    returnFocus: () => undefined,
  });
  return renderToStaticMarkup(createElement(LangProvider, { lang: options.lang ?? "fr" }, bar)).replaceAll("&#x27;", "'");
}

describe("the skills bar of the composer", () => {
  test("shows a skill of the project like a pinned one, with no button to release it", () => {
    const html = render({ fromProject: ["react-best-practices"] });
    expect(html).toContain("react-best-practices");
    expect(html).toContain('class="skill-chip is-pinned"');
    // The skill is set on the project, not on the session: it says where it is set, and has no button.
    expect(html).toContain("Compétence du projet :");
    expect(buttons(html)).toBe(0);
    expect(html).not.toContain("skillbar-none");
  });

  test("says it in English as well", () => {
    const html = render({ fromProject: ["react-best-practices"], lang: "en" });
    expect(html).toContain("Skill of the project:");
    expect(buttons(html)).toBe(0);
  });

  test("puts the pinned skills of the session first, and keeps their button", () => {
    const html = render({ pinned: ["tdd-workflow"], fromProject: ["react-best-practices"] });
    expect(html.indexOf("tdd-workflow")).toBeLessThan(html.indexOf("react-best-practices"));
    // One button, for the pinned skill alone.
    expect(buttons(html)).toBe(1);
    expect(html).toContain('aria-label="Désépingler tdd-workflow"');
  });

  test("shows nothing of the project when it has no single skill", () => {
    const html = render({ fromProject: [] });
    expect(html).not.toContain("react-best-practices");
    expect(html).not.toContain('class="skill-chip is-pinned"');
    expect(buttons(html)).toBe(0);
  });

  test("a name the base no longer holds is not shown, as for a pinned skill", () => {
    const html = render({ fromProject: ["gone-away"] });
    expect(html).not.toContain("gone-away");
    expect(buttons(html)).toBe(0);
  });
});
