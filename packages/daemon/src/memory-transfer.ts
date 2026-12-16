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
  MemoryStage,
  ResolvedLanguage,
} from "@thinnytt/shared";
import { MAX_FACT_CHARS, foldFact, isRecordableFact } from "./assistant-memory";

/** A project as an export of ThinnyTT names it: its folder tells it, its name does when the folder moved. */
export interface ImportedProject {
  name: string;
  path: string | null;
}

export interface ImportedFactCandidate {
  text: string;
  area: MemoryArea;
  /** The project the note is about; left out for a note about the user. */
  project?: ImportedProject;
  /** The stage an export of ThinnyTT wrote after a note; left out when the text gave none. */
  stage?: MemoryStage;
  /** The day an export of ThinnyTT gave as the last one of a note, as the end of that day. */
  expiresAt?: string;
}

export interface MemoryImportParseResult {
  accepted: ImportedFactCandidate[];
  skipped: number;
}

/** The project of this machine that an exported project stands for, or null when none does. */
export function matchImportedProject<T extends { name: string; path: string }>(
  imported: ImportedProject,
  projects: readonly T[],
): T | null {
  if (imported.path) {
    const byPath = projects.find((project) => project.path === imported.path);
    if (byPath) return byPath;
  }
  // A name alone is enough when one project alone bears it.
  const byName = projects.filter((project) => project.name === imported.name);
  return byName.length === 1 ? byName[0]! : null;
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

  const tryAccept = (raw: string, explicitArea: MemoryArea | null, project?: ImportedProject) => {
    const line = raw
      .replace(/^\s*(?:[-*•+]|\d+[.)])\s*/, "")
      .replace(/^["'«»]+|["'«»]+$/g, "")
      .replace(/\s+/g, " ")
      .trim();
    // What an export of ThinnyTT writes after a note about the user: its stage, and the day it
    // expires when it has one. Both travel with the note, and neither is part of its text.
    const withStage = line.match(/\s*\((stated|observed|tentative)(?:,\s*(?:expire|expires)\s+(\d{4}-\d{2}-\d{2}))?\)$/);
    const dayOnly = withStage ? null : line.match(/\s*\((?:expire|expires)\s+(\d{4}-\d{2}-\d{2})\)$/);
    const marked = withStage ?? dayOnly;
    const stage = withStage ? (withStage[1] as MemoryStage) : undefined;
    const expiresDay = withStage?.[2] ?? dayOnly?.[1];
    const text = (marked ? line.replace(marked[0], "") : line).slice(0, MAX_FACT_CHARS);
    if (!text || text.length < 3) return;
    if (!isRecordableFact(text)) {
      skipped += 1;
      return;
    }
    const key = foldFact(text);
    if (!key || seen.has(key)) return;
    seen.add(key);
    accepted.push({
      text,
      area: explicitArea ?? classifyMemoryArea(text),
      ...(stage ? { stage } : {}),
      ...(expiresDay ? { expiresAt: `${expiresDay}T23:59:59.000Z` } : {}),
      ...(project ? { project } : {}),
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
  // The projects of an export of ThinnyTT: their notes go back to a project, never to the user.
  // A block is a project only by the line that names its folder, which a list pasted from another
  // assistant never has.
  let inProjects = false;
  let project: ImportedProject | null = null;
  let awaitingFolder: ImportedProject | null = null;
  // A section of that export that holds no note (the standing instruction, the rules, the learned
  // skills) is passed over: none of it is a memory about the user.
  let passingOver = false;
  for (const rawLine of trimmed.split(/\r?\n/)) {
    if (accepted.length >= maxItems) break;
    const line = rawLine.trim();
    if (!line || /^```/.test(line)) continue;
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading && heading[1]!.length <= 2) {
      const title = foldFact(heading[2]!);
      // "## Projets" opens the projects; any other title closes them.
      inProjects = /^(projets?|projects?)$/.test(title);
      passingOver = !inProjects && NOTES_FREE_SECTIONS.test(title);
      project = null;
      awaitingFolder = null;
      const headingArea = headingToArea(line);
      if (headingArea) currentArea = headingArea;
      continue;
    }
    if (passingOver) continue;
    // The line an export of ThinnyTT writes where a list is empty says nothing about the user.
    if (EMPTY_LIST_LINE.test(foldFact(line))) continue;
    if (inProjects && heading) {
      // The name of a project: it is one only once its folder is named under it.
      project = null;
      awaitingFolder = { name: heading[2]!.trim(), path: null };
      continue;
    }
    if (inProjects) {
      const folder = line.match(/^_?\s*(?:dossier|folder)\s*:\s*(.+?)\s*_?$/i);
      if (folder && awaitingFolder) {
        project = { name: awaitingFolder.name, path: folder[1]! };
        awaitingFolder = null;
        continue;
      }
        awaitingFolder = null;
        // A note of a project comes back as one written by hand: the area every note of a project has.
        tryAccept(line, project ? "about" : currentArea, project ?? undefined);
        continue;
    }
    const headingArea = headingToArea(line);
    if (headingArea) {
      currentArea = headingArea;
      continue;
    }
    if (heading) continue;
    tryAccept(line, currentArea);
  }

  return { accepted, skipped };
}

const AREA_ORDER: readonly MemoryArea[] = ["about", "preferences", "people", "routines", "lessons"];

/** The titles, folded, of the sections of an export of ThinnyTT that hold no memory about the user. */
const NOTES_FREE_SECTIONS = /^(?:consignes permanentes|standing instructions|regles de confiance|trust rules|savoir-faire appris|learned skills)$/;

/** The folded line an export of ThinnyTT writes in the place of an empty list. */
const EMPTY_LIST_LINE = /^_?(?:aucun souvenir enregistre|aucune regle definie|aucun savoir-faire enregistre|no saved memories|no rules defined|no learned skills saved)\.?_?$/;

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

/** Exports active memories, what is kept about the projects, owner rules, standing instruction, and learned skills as clean Markdown. */
export function exportMemoryMarkdown(params: {
  facts: readonly AssistantFact[];
  rules: readonly AssistantRule[];
  learnedSkills: readonly LearnedSkill[];
  standingInstruction: string;
  language: ResolvedLanguage;
  exportedAt?: Date;
  /** What is kept about each project; a project that keeps nothing is left out. */
  projects?: readonly { name: string; path: string; facts: readonly AssistantFact[] }[];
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

  // What is kept about the projects: each under its name and its folder, so that an import gives
  // every note back to its project. A note carries nothing after it: it comes back as written by hand.
  const projects = (params.projects ?? []).filter((project) => project.facts.some((fact) => fact.stage !== "archived"));
  if (projects.length > 0) {
    lines.push(fr ? "## Projets" : "## Projects", "");
    for (const project of projects) {
      lines.push(`### ${project.name.replace(/[\r\n#]+/g, " ").trim()}`, "");
      lines.push(fr ? `_Dossier : ${project.path}_` : `_Folder: ${project.path}_`, "");
      for (const fact of project.facts) {
        if (fact.stage !== "archived") lines.push(`- ${fact.text}`);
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
