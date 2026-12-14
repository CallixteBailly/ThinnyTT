/**
 * Prompt-based memory import (from ChatGPT, Claude, Gemini, or pasted notes)
 * with strict secret & prompt-injection filtering, plus Markdown export
 * (inspired by Nod's Memory transfer tools).
 */
import type {
  AssistantFact,
  AssistantRule,
  LearnedSkill,
  MemoryArea,
  ResolvedLanguage,
} from "@thinnytt/shared";
import { MAX_FACT_CHARS, foldFact, isRecordableFact } from "./assistant-memory";

export interface ImportedFactCandidate {
  text: string;
  area: MemoryArea;
}

export interface MemoryImportParseResult {
  accepted: ImportedFactCandidate[];
  skipped: number;
}

/** Copy-paste prompt the user can send to ChatGPT, Claude, or Gemini to export their memories cleanly. */
export function buildMemoryImportPrompt(language: ResolvedLanguage): string {
  if (language === "en") {
    return [
      "List everything useful you remember about me so I can import it into my local assistant.",
      "Group the items under these 5 headings: About me, Preferences, People, Routines, Lessons.",
      "Use one short bullet per fact (under 180 characters). Do not include passwords, API keys, tokens, or private account numbers.",
    ].join("\n");
  }
  return [
    "Liste tout ce que tu retiens d'utile sur moi pour que je l'importe dans mon assistant local.",
    "Regroupe les éléments sous ces 5 titres : À propos, Préférences, Personnes, Routines, Leçons.",
    "Une courte puce par fait (moins de 180 caractères). N'inclus aucun mot de passe, aucune clé API, aucun jeton ni numéro de compte.",
  ].join("\n");
}

function headingToArea(line: string): MemoryArea | null {
  const folded = foldFact(line.replace(/^#+\s*/, "").replace(/[:*]+$/g, ""));
  if (!folded) return null;
  if (/^(about|about me|a propos|identite|profil|moi|profile)$/.test(folded)) return "about";
  if (/^(preferences?|style|gouts?|outils?|tools?)$/.test(folded)) return "preferences";
  if (/^(people|personnes?|contacts?|equipe|team|famille|collegues?)$/.test(folded)) return "people";
  if (/^(routines?|habitudes?|horaires?|schedule|planning|workflows?)$/.test(folded)) return "routines";
  if (/^(lessons?|lecons?|regles?|notes?|apprendre|retours?)$/.test(folded)) return "lessons";
  return null;
}

/** Heuristic area classifier when a fact is added or imported without an explicit heading. */
export function classifyMemoryArea(text: string): MemoryArea {
  const folded = foldFact(text);
  if (/\b(lecon|lesson|erreur|mistake|eviter|avoid|attention|piege|gotcha|ne pas|do not|dont|toujours verifier)\b/.test(folded)) {
    return "lessons";
  }
  if (/\b(chaque|every|matin|morning|soir|evening|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|monday|friday|hebdo|weekly|daily|routine|habitude)\b/.test(folded)) {
    return "routines";
  }
  if (/\b(collegue|colleague|manager|client|femme|mari|epouse|epoux|ami|friend|equipe|team|associe|partner|contact|enfant)\b/.test(folded)) {
    return "people";
  }
  if (/\b(prefere|prefer|aime|like|dislike|deteste|toujours|never|jamais|format|style|langue|language|concis|concise|utilise|uses)\b/.test(folded)) {
    return "preferences";
  }
  return "about";
}

/**
 * Parses pasted memory text (Markdown sections + bullets, plain lines, or JSON string array)
 * and filters every candidate through `isRecordableFact` to block secrets & prompt injections.
 */
export function parseImportedMemoryText(rawText: string, maxItems = 80): MemoryImportParseResult {
  const trimmed = rawText.trim();
  if (!trimmed) return { accepted: [], skipped: 0 };

  const accepted: ImportedFactCandidate[] = [];
  const seen = new Set<string>();
  let skipped = 0;

  const tryAccept = (raw: string, explicitArea: MemoryArea | null) => {
    const clean = raw
      .replace(/^\s*(?:[-*•+]|\d+[.)])\s*/, "")
      .replace(/^["'«»]+|["'«»]+$/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_FACT_CHARS);
    if (!clean || clean.length < 3) return;
    if (!isRecordableFact(clean)) {
      skipped += 1;
      return;
    }
    const key = foldFact(clean);
    if (!key || seen.has(key)) return;
    seen.add(key);
    accepted.push({
      text: clean,
      area: explicitArea ?? classifyMemoryArea(clean),
    });
  };

  if (trimmed.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (accepted.length >= maxItems) break;
          if (typeof item === "string") {
            tryAccept(item, null);
          } else if (item && typeof item === "object" && typeof (item as { text?: unknown }).text === "string") {
            const obj = item as { text: string; area?: string };
            const explicit = obj.area ? headingToArea(obj.area) : null;
            tryAccept(obj.text, explicit);
          }
        }
        return { accepted, skipped };
      }
    } catch {
      // Fall through to line-based parsing
    }
  }

  let currentArea: MemoryArea | null = null;
  for (const rawLine of trimmed.split(/\r?\n/)) {
    if (accepted.length >= maxItems) break;
    const line = rawLine.trim();
    if (!line || /^```/.test(line)) continue;
    const headingArea = headingToArea(line);
    if (headingArea) {
      currentArea = headingArea;
      continue;
    }
    if (/^#{1,6}\s+/.test(line)) continue;
    tryAccept(line, currentArea);
  }

  return { accepted, skipped };
}

const AREA_ORDER: readonly MemoryArea[] = ["about", "preferences", "people", "routines", "lessons"];

const AREA_TITLES: Record<ResolvedLanguage, Record<MemoryArea, string>> = {
  fr: {
    about: "À propos",
    preferences: "Préférences",
    people: "Personnes",
    routines: "Routines",
    lessons: "Leçons",
  },
  en: {
    about: "About",
    preferences: "Preferences",
    people: "People",
    routines: "Routines",
    lessons: "Lessons",
  },
};

/** Exports active memories, owner rules, standing instruction, and learned skills as clean Markdown. */
export function exportMemoryMarkdown(params: {
  facts: readonly AssistantFact[];
  rules: readonly AssistantRule[];
  learnedSkills: readonly LearnedSkill[];
  standingInstruction: string;
  language: ResolvedLanguage;
  exportedAt?: Date;
}): string {
  const fr = params.language !== "en";
  const dateStr = (params.exportedAt ?? new Date()).toISOString().slice(0, 10);
  const lines: string[] = [
    fr ? `# Mémoire ThinnyTT (${dateStr})` : `# ThinnyTT Memory (${dateStr})`,
    "",
  ];

  const activeFacts = params.facts.filter((f) => f.stage !== "archived");
  lines.push(fr ? "## Souvenirs" : "## Memories", "");
  if (activeFacts.length === 0) {
    lines.push(fr ? "_Aucun souvenir enregistré._" : "_No saved memories._", "");
  } else {
    for (const area of AREA_ORDER) {
      const group = activeFacts.filter((f) => (f.area ?? "about") === area);
      if (group.length === 0) continue;
      lines.push(`### ${AREA_TITLES[params.language][area]}`, "");
      for (const fact of group) {
        const meta: string[] = [];
        if (fact.stage) meta.push(fact.stage);
        if (fact.expiresAt) meta.push(`${fr ? "expire" : "expires"} ${fact.expiresAt.slice(0, 10)}`);
        const suffix = meta.length > 0 ? ` (${meta.join(", ")})` : "";
        lines.push(`- ${fact.text}${suffix}`);
      }
      lines.push("");
    }
  }

  if (params.standingInstruction.trim()) {
    lines.push(fr ? "## Consignes permanentes" : "## Standing instructions", "");
    lines.push(params.standingInstruction.trim(), "");
  }

  lines.push(fr ? "## Règles de confiance" : "## Trust rules", "");
  if (params.rules.length === 0) {
    lines.push(fr ? "_Aucune règle définie._" : "_No rules defined._", "");
  } else {
    for (const rule of params.rules) {
      const state = rule.enabled ? (fr ? "active" : "enabled") : fr ? "en pause" : "paused";
      lines.push(`- [${rule.category} | ${state}] ${rule.text}`);
    }
    lines.push("");
  }

  lines.push(fr ? "## Savoir-faire appris" : "## Learned skills", "");
  if (params.learnedSkills.length === 0) {
    lines.push(fr ? "_Aucun savoir-faire enregistré._" : "_No learned skills saved._", "");
  } else {
    for (const skill of params.learnedSkills) {
      lines.push(`### ${skill.name} (v${skill.version})`);
      if (skill.description.trim()) lines.push("", skill.description.trim());
      lines.push("", skill.body.trim(), "");
    }
  }

  return `${lines.join("\n").trimEnd()}\n`;
}
