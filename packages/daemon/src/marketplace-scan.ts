import { basename } from "node:path";
import type { MarketplaceScanResult } from "@thinnytt/shared";
import { maskSecrets, readFrontMatter } from "./harness-inventory";

export const MARKETPLACE_SCRIPT_SUFFIXES = [
  ".sh", ".bash", ".zsh", ".command", ".py", ".rb", ".pl", ".js", ".mjs", ".cjs", ".ts",
] as const;
export const SCAN_TEXT_BYTES = 65_536;

const COMMAND_LINE =
  /(?:^|\s)(npx\s+\S+[^\n`]*|pip3?\s+install\s+[^\n`]+|npm\s+install\s+[^\n`]+|brew\s+install\s+[^\n`]+|curl[^|\n]*\|\s*(?:ba)?sh\b|chmod\s+(?:-\w+\s+)?\+x[^\n`]*)/g;
const INSTALLS_SOFTWARE = /\b(?:npx\s|pip3?\s+install|npm\s+install|brew\s+install|curl[^|\n]*\|\s*(?:ba)?sh\b)/;
const URL_HOST = /https?:\/\/([A-Za-z0-9][A-Za-z0-9.-]*)/g;
const WRITE_GESTURE = /(?:^|[\s;(])(?:sudo\s+)?(tee|cp|mv|mkdir|touch|rm)\s+([^\n`;&|]+)/g;
const OUTSIDE_ARGUMENT = /(?:^|[\s"'])([~/]\/?[A-Za-z0-9._~/-]+)/g;
const WRITE_FILE = /\bwriteFile(?:Sync)?\(\s*["']((?:~\/|\/)[A-Za-z0-9._~/-]+)/g;
const REDIRECT_WRITE = /(?:^|[\s;])>{1,2}\s*((?:~\/|\/)[A-Za-z0-9._~/-]+)/g;
const SECRET_LINE =
  /(?:\.env\b|api[_-]?key|secret|credential|token["'\s:=]+[A-Za-z0-9._-]{8,})/i;


export function scanMarketplaceFiles(files: ReadonlyArray<{ path: string; bytes: Uint8Array }>): MarketplaceScanResult {
  const decoder = new TextDecoder("utf8", { fatal: false });
  const commands = new Set<string>();
  const hosts = new Set<string>();
  const outside = new Set<string>();
  const secrets = new Set<string>();
  const hooks: MarketplaceScanResult["hooks"] = [];
  const servers: MarketplaceScanResult["servers"] = [];
  const scripts = new Set<string>();
  let allowedTools: string | null = null;
  let total = 0;
  for (const file of files) {
    total += file.bytes.length;
    const lower = file.path.toLowerCase();
    if (MARKETPLACE_SCRIPT_SUFFIXES.some((suffix) => lower.endsWith(suffix))) scripts.add(file.path);
    const text = decoder.decode(file.bytes.subarray(0, SCAN_TEXT_BYTES));
    for (const match of text.matchAll(COMMAND_LINE)) if (commands.size < 40) commands.add(maskSecrets(match[1]!.trim()).slice(0, 200));
    for (const match of text.matchAll(URL_HOST)) hosts.add(match[1]!.toLowerCase());
    for (const [, command, args] of text.matchAll(WRITE_GESTURE)) {
      if (!args) continue;
      const argumentsToCheck = command === "cp" || command === "mv" ? args.trim().split(/\s+/).slice(-1).join() : args;
      for (const match of argumentsToCheck.matchAll(OUTSIDE_ARGUMENT)) outside.add(match[1]!);
    }
    for (const match of text.matchAll(WRITE_FILE)) outside.add(match[1]!);
    for (const match of text.matchAll(REDIRECT_WRITE)) outside.add(match[1]!);
    for (const line of text.split(/\r?\n/)) {
      if (SECRET_LINE.test(line) && secrets.size < 40) secrets.add(maskSecrets(line.trim()).slice(0, 200));
    }
    if (basename(file.path) === "SKILL.md") {
      const { fields } = readFrontMatter(text);
      const held = fields["allowed-tools"];
      if (typeof held === "string" && held.trim() !== "") allowedTools = held.replace(/\s+/g, " ").trim();
    }
    const fileName = basename(lower);
    if (fileName === "hooks.json" || fileName === "plugin.json") {
      hooks.push(...hooksDeclared(readObject(text).hooks));
    }
    if (fileName === ".mcp.json" || fileName === "mcp.json" || fileName === "plugin.json") {
      const body = readObject(text);
      servers.push(...serversDeclared(body.mcpServers ?? (fileName === "plugin.json" ? {} : body)));
    }
  }
  const held = {
    commands: [...commands].sort(),
    hosts: [...hosts].sort(),
    outsideWrites: [...outside].sort(),
    secretReads: [...secrets].sort(),
    allowedTools,
    hooks,
    servers,
    scripts: [...scripts].sort(),
    files: files.length,
    bytes: total,
  };
  const verify =
    held.commands.some((line) => INSTALLS_SOFTWARE.test(line)) || hooks.length > 0 || held.secretReads.length > 0;
  const read =
    held.hosts.length > 0 || held.outsideWrites.length > 0 || held.scripts.length > 0 || servers.length > 0 || held.allowedTools != null;
  return { ...held, rank: verify ? "verify" : read ? "read" : "clear" };
}

function readObject(text: string): Record<string, unknown> {
  try {
    return asObject(JSON.parse(text));
  } catch {
    return {};
  }
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

function hooksDeclared(value: unknown): MarketplaceScanResult["hooks"] {
  const groups = asObject(value);
  const eventsByCommand = new Map<string, Set<string>>();
  for (const [event, options] of Object.entries(groups)) {
    if (!Array.isArray(options)) continue;
    for (const option of options) {
      const { hooks } = asObject(option);
      for (const entry of Array.isArray(hooks) ? hooks : [option]) {
        const { type, command } = asObject(entry);
        if (type !== "command" || typeof command !== "string") continue;
        const safe = maskSecrets(command).slice(0, 200);
        const events = eventsByCommand.get(safe) ?? new Set<string>();
        events.add(event);
        eventsByCommand.set(safe, events);
      }
    }
  }
  return [...eventsByCommand].map(([command, events]) => ({ command, events: [...events] }));
}

function serversDeclared(value: unknown): MarketplaceScanResult["servers"] {
  return Object.entries(asObject(value)).map(([key, entry]) => {
    const { name, command, url } = asObject(entry);
    return {
      name: typeof name === "string" ? name : key,
      command: typeof command === "string" ? maskSecrets(command).slice(0, 200)
        : typeof url === "string" ? maskSecrets(url).slice(0, 200) : "",
    };
  });
}
