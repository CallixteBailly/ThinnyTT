import { closeSync, openSync, readSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import type { SkillSummary } from "@thinnytt/shared";

const SKILL_FILE = "SKILL.md";
/** The header sits at the top of the file: only the first bytes are read. */
const HEADER_BYTES = 8192;
const NAME_MAX_CHARS = 100;
const DESCRIPTION_MAX_CHARS = 600;
const MAX_SKILLS = 400;

/** One folder of skills a tool reads beside the shared `.agents/skills`, in order of precedence. */
export interface AgentSkillRoot {
  origin: SkillSummary["origin"];
  scope: SkillSummary["scope"];
  dir: string;
}

/**
 * Where the skills are read, in order of precedence: every root of the project precedes every
 * root of the home, so a skill of the project hides one of the user when they share a name,
 * whatever folders hold them. The shared folder `.agents/skills` is named here, every tool
 * reads it; the folders of each tool come from its adapter (`AgentAdapter.skillRoots`). Inside
 * one origin the shared folder keeps the lead: on a same-name tie of the same origin, the
 * skill of `.agents/skills` wins over the one of a folder of a tool (the plan orders the roots
 * so, and the difference from the older file is only the scope of the winner, never its
 * origin). Only skill folders are looked at, never any other configuration file. A null home
 * reads the skills of the project alone, the roots of the user among the given ones included.
 */
function skillRoots(cwd: string | null, home: string | null, agentRoots: readonly AgentSkillRoot[] = []): AgentSkillRoot[] {
  const roots: AgentSkillRoot[] = [];
  if (cwd) {
    roots.push({ origin: "project", scope: "agents", dir: join(cwd, ".agents", "skills") });
  }
  if (home) {
    roots.push({ origin: "user", scope: "agents", dir: join(home, ".agents", "skills") });
  }
  for (const root of agentRoots) {
    if (root.origin === "project" && !cwd) continue;
    if (root.origin === "user" && !home) continue;
    roots.push(root);
  }
  // The whole merged list is sorted by origin, and the sort is stable: the shared folder of an
  // origin stays first, the roots of the tools follow in the order the adapters give them.
  return [...roots].sort((a, b) => (a.origin === b.origin ? 0 : a.origin === "project" ? -1 : 1));
}

/** Drops the quotes and the block marker (> or |) that surround a value. */
function cleanScalar(raw: string): string {
  let value = raw.trim();
  if (value === ">" || value === "|" || value === ">-" || value === "|-" || value === ">+" || value === "|+") {
    return "";
  }
  if (value.startsWith('"') && value.endsWith('"')) {
    try {
      return (JSON.parse(value) as string).trim();
    } catch {
      // Other YAML-style scalars are accepted by the loose header reader.
    }
  }
  const quoted = value.match(/^"(.*)"$/s) ?? value.match(/^'(.*)'$/s);
  if (quoted) return quoted[1]!.trim();
  return value.replace(/^[>|][+-]?/, "").trim();
}

/** Reads the name and the description in the header of a SKILL.md file. Null without a header. */
export function readSkillHeader(text: string): { name: string | null; description: string | null } | null {
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return null;
  const fields = new Map<string, string>();
  let current: string | null = null;
  for (const line of lines.slice(1)) {
    if (line.trim() === "---") break;
    const field = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (field) {
      current = field[1]!;
      fields.set(current, cleanScalar(field[2]!));
      continue;
    }
    // A description written over several indented lines is read as one sentence.
    if (current && /^\s+\S/.test(line)) {
      fields.set(current, `${fields.get(current) ?? ""} ${line.trim()}`.trim());
    } else if (!line.trim()) {
      continue;
    } else {
      current = null;
    }
  }
  const name = (fields.get("name") ?? "").trim().slice(0, NAME_MAX_CHARS) || null;
  const description = (fields.get("description") ?? "").replace(/\s+/g, " ").trim().slice(0, DESCRIPTION_MAX_CHARS) || null;
  return { name, description };
}

/** The header of a SKILL.md file, or null when the file cannot be read or has none. */
export function readSkillFile(file: string): { name: string | null; description: string | null } | null {
  const fd = openSync(file, "r");
  try {
    const buffer = Buffer.alloc(HEADER_BYTES);
    const bytesRead = readSync(fd, buffer, 0, HEADER_BYTES, 0);
    return readSkillHeader(buffer.toString("utf8", 0, bytesRead));
  } finally {
    closeSync(fd);
  }
}

/** Checks that a folder given by the interface is one that can be looked into. */
export function resolveSkillsFolder(cwd: string | null | undefined): string | null {
  if (typeof cwd !== "string" || !cwd.trim()) return null;
  if (!isAbsolute(cwd) || cwd.includes("\0")) {
    throw new Error("cwd must be an absolute folder path");
  }
  return cwd;
}

/**
 * The skills available in a project: its own, then those of the user. Sorted by name. A null
 * home reads its own alone. The roots of the tools are given by the caller, taken from the
 * adapters (`AgentAdapter.skillRoots`): this file names no folder of a tool.
 */
export function listSkills(
  cwd: string | null,
  home: string | null = homedir(),
  agentRoots: readonly AgentSkillRoot[] = [],
): SkillSummary[] {
  const skills = new Map<string, SkillSummary>();
  for (const root of skillRoots(cwd, home, agentRoots)) {
    let entries: string[];
    try {
      entries = readdirSync(root.dir);
    } catch {
      continue;
    }
    for (const entry of entries.sort()) {
      if (skills.size >= MAX_SKILLS) break;
      if (entry.startsWith(".")) continue;
      const dir = join(root.dir, entry);
      let header: { name: string | null; description: string | null } | null;
      try {
        header = readSkillFile(join(dir, SKILL_FILE));
      } catch {
        continue;
      }
      if (!header?.name && !header?.description) continue;
      const name = header.name ?? entry;
      if (skills.has(name)) continue;
      skills.set(name, {
        name,
        description: header.description,
        origin: root.origin,
        scope: root.scope,
        path: dir,
      });
    }
  }
  return Array.from(skills.values()).sort((a, b) => a.name.localeCompare(b.name));
}
