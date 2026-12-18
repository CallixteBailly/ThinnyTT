/**
 * What a project made of the skills, read from the transcripts the daemon keeps. Offered: the
 * notes its orders left. Opened: the files of its tool calls under the folder of a skill. Pure:
 * the orchestrator reads the base and gives the messages.
 */
import { isAbsolute, resolve, sep } from "node:path";
import type { ProjectSkillUsage, SkillUseStat } from "@thinnytt/shared";
import { SKILL_NOTE_PREFIX } from "./skill-base";

export interface UsageMessage {
  sessionId: string;
  role: string;
  // absent on a message that carries only paths
  content?: string;
  filePaths?: string[] | null;
  createdAt?: string;
}

interface Tally {
  name: string;
  source: string | null;
  path?: string;
  count: number;
  sessions: Set<string>;
  lastUsedAt: string | null;
}

type Tallies = Map<string, Tally>;

function bump(map: Tallies, key: string, name: string, source: string | null, sessionId: string, at: string | undefined, path?: string): void {
  const item = map.get(key) ?? { name, source, ...(path ? { path } : {}), count: 0, sessions: new Set<string>(), lastUsedAt: null };
  item.count += 1;
  item.sessions.add(sessionId);
  // The latest date by comparing the texts: right for the ISO dates with Z the daemon writes, would misorder a date written with an offset on an import.
  if (at && (!item.lastUsedAt || at > item.lastUsedAt)) item.lastUsedAt = at;
  map.set(key, item);
}

function listed(map: Tallies): SkillUseStat[] {
  return Array.from(map.values())
    .map(({ sessions, ...rest }) => ({ ...rest, sessions: sessions.size }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** Whether a path is a folder itself or something inside it. */
function under(path: string, folder: string): boolean {
  return path === folder || path.startsWith(folder.endsWith(sep) ? folder : `${folder}${sep}`);
}

export function skillUsageOf(input: {
  messages: readonly UsageMessage[];
  base: ReadonlyArray<{ name: string; source: string; dir: string }>;
  local: ReadonlyArray<{ name: string; path: string }>;
  /** Folder of the project: a path given relative by a tool call is resolved against it; a relative path may resolve outside of it (`..`) and is credited where it lands, on purpose, a guard of containment would lose true matches. Absent: the paths stand as they are. */
  projectDir?: string;
}): ProjectSkillUsage {
  const offered: Tallies = new Map();
  const opened: Tallies = new Map();
  for (const message of input.messages) {
    if (message.role === "system" && message.content?.startsWith(SKILL_NOTE_PREFIX)) {
      // A name repeated inside one note counts once: the rule does not rest on the writer of the note.
      const names = new Set(message.content.slice(SKILL_NOTE_PREFIX.length).split(",").map((item) => item.trim()).filter(Boolean));
      for (const name of names) {
        bump(offered, name, name, input.base.find((skill) => skill.name === name)?.source ?? null, message.sessionId, message.createdAt);
      }
    }
    for (const file of message.filePaths ?? []) {
      // A tool call may give the path relative to the folder of the project: it is resolved before the match.
      const full = input.projectDir && !isAbsolute(file) ? resolve(input.projectDir, file) : file;
      const ofBase = input.base.find((skill) => under(full, skill.dir));
      if (ofBase) {
        bump(opened, ofBase.name, ofBase.name, ofBase.source, message.sessionId, message.createdAt);
        continue;
      }
      // The path of a skill of the folder is its folder: the skill itself and its SKILL.md lie under it.
      const ofFolder = input.local.find((skill) => under(full, skill.path));
      if (ofFolder) bump(opened, `local:${ofFolder.name}`, ofFolder.name, null, message.sessionId, message.createdAt, ofFolder.path);
    }
  }
  return { offered: listed(offered), opened: listed(opened) };
}
