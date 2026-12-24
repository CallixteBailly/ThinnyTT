import { constants, closeSync, fstatSync, lstatSync, mkdirSync, openSync, readSync, ftruncateSync, writeFileSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import type { SubagentDefinition, SubagentDraft, SubagentExportTool, SubagentPatch } from "@thinnytt/shared";
import { readFrontMatter } from "./harness-inventory";

export const SUBAGENT_NAME_MAX = 80;
export const SUBAGENT_DESCRIPTION_MAX = 500;
export const SUBAGENT_INSTRUCTIONS_MAX = 4000;
export const SUBAGENT_TOOLS_MAX = 20;
export const SUBAGENT_SKILLS_MAX = 5;
export const SUBAGENT_EXPORT_MARK = "<!-- written by ThinnyTT: safe to replace -->";
export const SUBAGENT_EXPORT_TOOLS = ["claude", "zcode"] as const;
export type { SubagentExportTool };

export function isSubagentExportTool(value: unknown): value is SubagentExportTool {
  return value === "claude" || value === "zcode";
}

export function hasThinnyMark(text: string): boolean {
  return /^<!-- written by ThinnyTT[^\n]*-->\s*$/m.test(text);
}

export function agentsFolderOf(tool: SubagentExportTool, home: string): string {
  return join(home, "." + tool, "agents");
}

export function buildSubagentFile(definition: SubagentDraft): string {
  const scalar = (value: string) => JSON.stringify(value.replace(/[\u0000-\u001f]+/g, " "));
  return [
    "---",
    `name: ${scalar(definition.name)}`,
    `description: ${scalar(definition.description ?? "")}`,
    ...(definition.tools?.length ? [`tools: ${scalar(definition.tools.join(", "))}`] : []),
    ...(definition.model ? [`model: ${scalar(definition.model)}`] : []),
    ...(definition.skills?.length ? ["skills:", ...definition.skills.map((skill) => `  - ${scalar(skill)}`)] : []),
    "---",
    "",
    definition.instructions ?? "",
    "",
    SUBAGENT_EXPORT_MARK,
    "",
  ].join("\n");
}

export function definitionFromFile(fileName: string, text: string): Required<SubagentDraft> | null {
  if (!text.trim()) return null;
  const { fields, body } = readFrontMatter(text);
  const scalar = (key: string) => typeof fields[key] === "string" ? fields[key] : "";
  const list = (key: string) => {
    const field = fields[key];
    return (Array.isArray(field) ? field : (field ?? "").split(",")).map((item) => item.trim()).filter(Boolean);
  };
  return {
    name: scalar("name") || fileName.replace(/\.md$/i, ""),
    description: scalar("description"),
    instructions: body.replace(/\n\s*<!-- written by ThinnyTT[^\n]*-->\s*$/, "").trim(),
    tools: list("tools"),
    model: scalar("model"),
    skills: list("skills"),
  };
}

export type SubagentBrief = Pick<SubagentDefinition, "name" | "description" | "instructions">;

export function buildSubagentBrief(subagent: SubagentBrief, order: string): string {
  return [
    "[ThinnyTT subagent]",
    `You are invoked as "${subagent.name}".`,
    ...(subagent.description ? [`Use it when: ${subagent.description}`] : []),
    ...(subagent.instructions ? ["How you work:", subagent.instructions] : []),
    "Perform the order as this subagent. Follow the order where it differs from this brief.",
    "[/ThinnyTT subagent]",
    "",
    order,
  ].join("\n");
}

export function nextSlug(base: string, taken: ReadonlySet<string>): string {
  let slug = base;
  for (let suffix = 2; taken.has(slug); suffix++) slug = `${base}-${suffix}`;
  return slug;
}

export function normalizeSubagentPatch(body: unknown): SubagentPatch {
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new Error("Invalid subagent definition");
  const input = body as Record<string, unknown>;
  const patch: SubagentPatch = {};
  for (const [key, cap] of [
    ["name", SUBAGENT_NAME_MAX], ["description", SUBAGENT_DESCRIPTION_MAX],
    ["instructions", SUBAGENT_INSTRUCTIONS_MAX], ["model", undefined],
  ] as const) {
    const value = input[key];
    if (value === undefined) continue;
    if (typeof value !== "string") throw new Error(`Invalid subagent ${key}`);
    patch[key] = (key === "name" ? value.trim().replace(/\s+/g, " ") : value.trim()).slice(0, cap);
  }
  if (patch.name === "") throw new Error("A subagent name is required");
  for (const [key, cap] of [["tools", SUBAGENT_TOOLS_MAX], ["skills", SUBAGENT_SKILLS_MAX]] as const) {
    const value = input[key];
    if (value === undefined) continue;
    if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
      throw new Error(`Invalid subagent ${key}`);
    }
    const items = [...new Set((value as string[]).map((item) => item.trim()).filter(Boolean))];
    patch[key] = key === "tools" ? items.slice(0, cap).map((item) => item.slice(0, 100)) : items;
  }
  if (input.available !== undefined) {
    if (typeof input.available !== "boolean") throw new Error("Invalid subagent availability");
    patch.available = input.available;
  }
  return patch;
}

function exportFile(definition: SubagentDefinition, tool: SubagentExportTool, home: string | null): string | null {
  if (!home || !isSubagentExportTool(tool) || !/^[a-z0-9-]+$/.test(definition.slug)) return null;
  return join(agentsFolderOf(tool, home), `${definition.slug}.md`);
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

/** Checks the tool root and agents folder without following symlinks. */
function folderState(file: string, create: boolean): "ready" | "missing" | "foreign" {
  const folder = dirname(file);
  for (const path of [dirname(folder), folder]) {
    try {
      if (!lstatSync(path).isDirectory()) return "foreign";
    } catch (error) {
      if (!isMissing(error)) return "foreign";
      if (!create) return "missing";
      mkdirSync(path, { mode: 0o700 });
    }
  }
  return "ready";
}

type ExportState = "marked" | "foreign" | "missing";

function descriptorHasMark(fd: number): boolean {
  const stat = fstatSync(fd);
  if (!stat.isFile() || stat.nlink !== 1) return false;
  const length = Math.min(stat.size, 65_536);
  const buffer = Buffer.alloc(length);
  const bytes = readSync(fd, buffer, 0, length, stat.size - length);
  if (hasThinnyMark(buffer.toString("utf8", 0, bytes))) return true;
  if (stat.size <= length) return false;
  // Older exports may carry their mark above the body.
  const header = readSync(fd, buffer, 0, length, 0);
  return hasThinnyMark(buffer.toString("utf8", 0, header));
}

function stateOf(file: string): ExportState {
  try {
    const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      return descriptorHasMark(fd) ? "marked" : "foreign";
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    return isMissing(error) ? "missing" : "foreign";
  }
}

export function exportedToolsOf(definition: SubagentDefinition, home: string | null): SubagentExportTool[] {
  return SUBAGENT_EXPORT_TOOLS.filter((tool) => {
    const file = exportFile(definition, tool, home);
    return file && folderState(file, false) === "ready" && stateOf(file) === "marked";
  });
}

export function writeSubagentExport(definition: SubagentDefinition, tool: SubagentExportTool, home: string | null): boolean {
  const file = exportFile(definition, tool, home);
  if (!definition.available || !file || folderState(file, true) !== "ready") return false;
  if (stateOf(file) === "missing") {
    try {
      writeFileSync(file, buildSubagentFile(definition), { flag: "wx", mode: 0o600 });
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return false;
  }
  try {
    if (!descriptorHasMark(fd)) return false;
    ftruncateSync(fd, 0);
    writeFileSync(fd, buildSubagentFile(definition));
    return true;
  } finally {
    closeSync(fd);
  }
}

export function removeSubagentExport(definition: SubagentDefinition, tool: SubagentExportTool, home: string | null): boolean {
  const file = exportFile(definition, tool, home);
  if (!file) return true;
  const folder = folderState(file, false);
  if (folder !== "ready") return folder === "foreign";
  const state = stateOf(file);
  if (state === "marked") unlinkSync(file);
  return state === "foreign";
}

