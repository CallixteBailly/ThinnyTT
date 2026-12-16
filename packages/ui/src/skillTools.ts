import type { BaseSkill } from "@thinnytt/shared";
import type { TKey } from "./i18n";

/** Start of the transcript note the daemon writes when skills are briefed with an order. */
const SKILL_NOTE_PREFIX = "Skills offered: ";

/** One line on each bundled source, in the language of the interface. */
const SOURCE_SUMMARY_KEYS: Readonly<Record<string, TKey>> = {
  ecc: "skillSourceSummaryEcc",
  rea: "skillSourceSummaryRea",
  archify: "skillSourceSummaryArchify",
  openviking: "skillSourceSummaryOpenviking",
  weknora: "skillSourceSummaryWeknora",
  "open-design": "skillSourceSummaryOpenDesign",
  vercel: "skillSourceSummaryVercel",
  prisma: "skillSourceSummaryPrisma",
  expo: "skillSourceSummaryExpo",
  "skills-cli": "skillSourceSummarySkillsCli",
};

/** The key of the line on a source, or null for a source the interface knows nothing about (it then shows its own line). */
export function sourceSummaryKey(id: string): TKey | null {
  return SOURCE_SUMMARY_KEYS[id] ?? null;
}

/** How many skills the lists show at once; the search narrows the rest. */
export const SKILL_LIST_LIMIT = 60;

/** The first entries up to the limit, and how many were left out. */
export function capSkills(skills: readonly BaseSkill[], limit = SKILL_LIST_LIMIT): { shown: BaseSkill[]; hidden: number } {
  return { shown: skills.slice(0, limit), hidden: Math.max(0, skills.length - limit) };
}

/** The skill names in a "Skills offered: a, b" note, or null for any other note. */
export function readSkillNote(text: string): string[] | null {
  if (!text.startsWith(SKILL_NOTE_PREFIX)) return null;
  return text
    .slice(SKILL_NOTE_PREFIX.length)
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
}

export interface SkillDraft {
  /** Skills pinned on the session. */
  pinned: readonly string[];
  /** Skills the daemon would call for the draft, as typed. */
  suggested: readonly BaseSkill[];
  /** Suggestions set aside by the reader for this order. */
  skipped: readonly string[];
  base: readonly BaseSkill[];
  /** False when the automatic choice is off in the settings. */
  auto: boolean;
}

/** What the next order will be briefed with, the pinned skills first: the composer shows it before sending. */
export function skillsForDraft(draft: SkillDraft): BaseSkill[] {
  const base = new Map(draft.base.map((skill) => [skill.name, skill]));
  const attached = new Map<string, BaseSkill>();
  for (const name of draft.pinned) {
    const skill = base.get(name);
    if (skill) attached.set(skill.name, skill);
  }
  if (draft.auto) {
    for (const skill of draft.suggested) {
      if (!draft.skipped.includes(skill.name) && !attached.has(skill.name)) attached.set(skill.name, skill);
    }
  }
  return Array.from(attached.values());
}
