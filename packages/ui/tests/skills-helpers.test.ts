import { describe, expect, test } from "bun:test";
import type { BaseSkill } from "@thinnytt/shared";
import { dict, type TKey } from "../src/i18n";
import { capSkills, readSkillNote, skillsForDraft, sourceSummaryKey } from "../src/skillTools";
import { describeCommand } from "../src/components/chat/FollowUpComposer";

const skill = (name: string, description: string): BaseSkill => ({
  name,
  description,
  source: "ecc",
  dir: `/base/${name}`,
  file: `/base/${name}/SKILL.md`,
  hasScripts: false,
});

const BASE: BaseSkill[] = [
  skill("tdd-workflow", "Test-driven development: write a failing test first, then the smallest change."),
  skill("security-review", "Security review of a diff: authentication, authorization, injection, secrets."),
  skill("redis-patterns", "Redis patterns, caching strategies, distributed locks, rate limiting."),
];

describe("Skill base helpers", () => {
  test("long lists are cut and count what is left out", () => {
    const many = Array.from({ length: 75 }, (_, rank) => skill(`skill-${rank}`, "x"));
    expect(capSkills(many)).toEqual({ shown: many.slice(0, 60), hidden: 15 });
    expect(capSkills(many, 10).hidden).toBe(65);
    expect(capSkills(BASE).hidden).toBe(0);
  });

  test("only the skill note of the daemon is recognised", () => {
    expect(readSkillNote("Skills offered: tdd-workflow, security-review")).toEqual(["tdd-workflow", "security-review"]);
    expect(readSkillNote("Skills offered: ")).toEqual([]);
    expect(readSkillNote("Session objective set: Fix the login")).toBeNull();
    expect(readSkillNote("Skills offered later: x")).toBeNull();
  });

  test("the order of the next order: pinned first, then what it calls for, minus what was set aside", () => {
    const suggested = [BASE[1]!, BASE[2]!];
    expect(skillsForDraft({ pinned: [], suggested, skipped: [], base: BASE, auto: true }).map((item) => item.name)).toEqual([
      "security-review",
      "redis-patterns",
    ]);
    expect(skillsForDraft({ pinned: ["tdd-workflow"], suggested, skipped: ["redis-patterns"], base: BASE, auto: true })).toEqual([
      BASE[0]!,
      BASE[1]!,
    ]);
    // Automatic choice off: only the pinned skill goes, and it cannot be set aside.
    expect(skillsForDraft({ pinned: ["tdd-workflow"], suggested, skipped: ["tdd-workflow"], base: BASE, auto: false })).toEqual([
      BASE[0]!,
    ]);
    // A pinned name the base no longer holds is dropped.
    expect(skillsForDraft({ pinned: ["gone-away"], suggested: [], skipped: [], base: BASE, auto: true })).toEqual([]);
  });

  test("the note and the /skill command read well in both languages", () => {
    const translate = (lang: "fr" | "en", key: TKey, vars?: Record<string, string | number>) => {
      let text: string = dict[lang][key];
      for (const [name, value] of Object.entries(vars ?? {})) text = text.replace(`{${name}}`, String(value));
      return text;
    };
    expect(translate("fr", "skillNoteOffered", { names: "tdd-workflow" })).toBe("Compétences proposées : tdd-workflow");
    expect(translate("en", "skillNoteOffered", { names: "tdd-workflow" })).toBe("Skills offered: tdd-workflow");
    expect(translate("fr", "skillSourceMetaOther", { version: "3.3.4 (v3.3.4)", count: 2, license: "Apache-2.0", commit: "0bca221f" })).toBe(
      "3.3.4 (v3.3.4) · 2 compétences · Apache-2.0 · commit 0bca221f"
    );
    expect(translate("fr", "skillSourceMetaOne", { version: "7.0.0", license: "MIT", commit: "fc6867c5" })).toBe(
      "7.0.0 · 1 compétence · MIT · commit fc6867c5"
    );
    expect(translate("fr", "skillSourceMissing", { tools: "weknora" })).toBe("Outil absent : weknora");
    expect(translate("en", "skillSourceNoCall")).toBe("Not called automatically.");
    // Every bundled source has its line in both languages; an unknown one shows its own line instead.
    for (const id of [
      "ecc",
      "rea",
      "archify",
      "openviking",
      "weknora",
      "open-design",
      "vercel",
      "prisma",
      "expo",
      "skills-cli",
    ]) {
      const key = sourceSummaryKey(id);
      expect(key, id).not.toBeNull();
      expect(dict.fr[key!].length).toBeGreaterThan(20);
      expect(dict.en[key!].length).toBeGreaterThan(20);
    }
    expect(sourceSummaryKey("something-else")).toBeNull();
    const command = describeCommand(
      { name: "skill", usage: "/skill <name> | /skill off <name>", description: "From the daemon." },
      (key) => translate("fr", key)
    );
    expect(command.usage).toBe("/skill <nom> | /skill off <nom>");
    expect(command.description).toContain("Épingler");
    for (const lang of ["fr", "en"] as const) {
      for (const key of Object.keys(dict.fr)) {
        expect(dict[lang][key as TKey], `${lang} ${key}`).toBeDefined();
      }
    }
    const banned = /[\u2013\u2014]/;
    for (const key of Object.keys(dict.fr).filter((name) => name.startsWith("skill") || name.startsWith("cmdSkill"))) {
      expect(dict.fr[key as TKey]).not.toMatch(banned);
      expect(dict.en[key as TKey]).not.toMatch(banned);
    }
  });
});
