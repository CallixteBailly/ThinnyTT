import { constants, closeSync, fstatSync, linkSync, lstatSync, openSync, readSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ensureDirectory, ensureStoreMarker, skillsStoreDir, storeSkillName } from "./marketplace";
import { slugOf } from "./specialist-design";

export const SAVE_SKILL_DESCRIPTION_MAX = 600;
export const SAVE_SKILL_BODY_MAX = 60_000;
const SKILL_MARK = "<!-- written by ThinnyTT into the source user -->";

export function savedSkillName(input: string): string | null {
  const name = input.trim();
  if (!name || name.length > 64 || /[\/\\\u0000-\u001f]/.test(name) || !/[\p{L}\p{N}]/u.test(name)) return null;
  const direct = storeSkillName(name);
  if (direct) return direct;
  return /[a-z0-9]/i.test(name.normalize("NFD")) ? storeSkillName(slugOf(name)) : null;
}

export function savedSkillPath(storeDir: string, name: string): string | null {
  const safe = savedSkillName(name);
  return safe ? join(storeDir, safe, "SKILL.md") : null;
}

export function buildSavedSkillFile(input: { name: string; description: string; body: string; promotedFrom?: string }): string {
  const description = input.description.replace(/\s+/g, " ").trim().slice(0, SAVE_SKILL_DESCRIPTION_MAX);
  const promotedFrom = input.promotedFrom?.replace(/[\r\n]/g, " ").replace(/-->/g, "-- >");
  return [
    "---",
    `name: ${input.name}`,
    `description: ${JSON.stringify(description)}`,
    "---",
    "",
    input.body,
    "",
    ...(promotedFrom ? [`<!-- promoted from the learned skill "${promotedFrom}" -->`] : []),
    SKILL_MARK,
    "",
  ].join("\n");
}

/** A newly authored file can reuse the name of a removed marketplace skill. */
export function hasAuthoredSkillMarker(path: string): boolean {
  try {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile()) return false;
      const tail = Buffer.alloc(Math.min(stat.size, 256));
      const bytes = readSync(fd, tail, 0, tail.length, stat.size - tail.length);
      return tail.toString("utf8", 0, bytes).trimEnd().split(/\r?\n/).at(-1) === SKILL_MARK;
    } finally {
      closeSync(fd);
    }
  } catch {
    return false;
  }
}

export interface SavedSkill {
  name: string;
  path: string;
  replaced: boolean;
}

export function writeSavedSkill(home: string, input: { name: string; description: string; body: string; promotedFrom?: string }): SavedSkill {
  const store = skillsStoreDir(realpathSync(home));
  const path = savedSkillPath(store, input.name);
  if (!path) throw new Error("A valid skill name is required");
  ensureDirectory(dirname(path));
  let replaced = false;
  try {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const current = fstatSync(fd);
      if (!current.isFile() || current.nlink !== 1) throw new Error("The existing skill is not a regular file");
      replaced = true;
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  ensureStoreMarker(store);
  const temporary = join(dirname(path), `.skill-${crypto.randomUUID()}.tmp`);
  let written = false;
  try {
    writeFileSync(temporary, buildSavedSkillFile(input), { flag: "wx", mode: 0o600 });
    written = true;
    if (replaced) {
      if (!lstatSync(path).isFile()) throw new Error("The skill file changed while saving");
      renameSync(temporary, path);
      written = false;
    } else {
      linkSync(temporary, path);
    }
  } finally {
    if (written) unlinkSync(temporary);
  }
  return { name: input.name, path, replaced };
}
