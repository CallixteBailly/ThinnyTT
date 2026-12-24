// Guard exception (tests/agent-knowledge): this file names the private folders of the tools on
// purpose. The inventory lists the items of every tool, so it walks the folder of each one;
// that listing is its function, not a decision on a feature.
import { closeSync, lstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync } from "node:fs";
import { basename, join, sep } from "node:path";
import type {
  HarnessInventory,
  HarnessItem,
  HarnessKind,
  HarnessScope,
  HarnessTool,
  LearnedSkill,
  SkillSourceInfo,
  SpecialistAgent,
  SubagentDefinition,
} from "@thinnytt/shared";
import { readSkillFile } from "./skills";

/** The items kept at most in an inventory; what lies beyond is counted in a warning. */
export const HARNESS_ITEMS_MAX = 400;
/** The bytes read of a text file read for a header or a first line; a file of JSON is read whole. */
export const HARNESS_FILE_BYTES = 8192;

type HarnessDetail = NonNullable<HarnessItem["detail"]>;
type HarnessCounts = NonNullable<HarnessDetail["counts"]>;

const KIND_ORDER: HarnessKind[] = ["skill", "subagent", "hook", "command", "plugin", "mcp"];
const SCOPE_ORDER: HarnessScope[] = ["project", "user", "plugin"];

/** Replaces what looks like a secret in a text that comes from a file. */
export function maskSecrets(text: string): string {
  // A key of the services (sk- followed by 8 characters or more).
  let masked = text.replace(/(?<![A-Za-z])sk-[A-Za-z0-9][A-Za-z0-9_-]{7,}/g, "********");
  // The value that follows a name of secret and = or :, with quotes and blanks allowed around the value.
  masked = masked.replace(
    /(?<![A-Za-z0-9])((?:token|apikey|secret|password|key)["']?[ \t]*[:=][ \t]*["']?)([^\s"']{12,})/gi,
    (_match: string, head: string) => `${head}********`,
  );
  // A long run of letters and digits.
  return masked.replace(/[A-Za-z0-9]{32,}/g, "********");
}

/** Drops the quotes that surround a scalar value, as the header of skills.ts reads them. */
function cleanScalar(raw: string): string {
  const value = raw.trim();
  if (value.startsWith('"') && value.endsWith('"')) {
    try {
      return (JSON.parse(value) as string).trim();
    } catch {
      // YAML double-quoted scalars may use escapes that JSON does not recognize.
    }
  }
  const quoted = value.match(/^"(.*)"$/s) ?? value.match(/^'(.*)'$/s);
  return quoted ? quoted[1]!.trim() : value;
}

/** The front matter of a file of Markdown: its fields (a list repeats under its key) and the body without it. */
export function readFrontMatter(text: string): { fields: Record<string, string | string[]>; body: string } {
  const lines = text.split(/\r?\n/);
  if ((lines[0] ?? "").trim() !== "---") return { fields: {}, body: text };
  const fields: Record<string, string | string[]> = {};
  const indentOf = (line: string): number => line.length - line.trimStart().length;
  let key: string | null = null;
  let keyIndent = 0;
  let list: string[] | null = null;
  let block: { fold: boolean; indent: number; lines: string[] } | null = null;

  const keep = (): void => {
    if (key == null) return;
    if (list) {
      fields[key] = list;
    } else if (block) {
      fields[key] = block.fold
        ? block.lines.join(" ").replace(/\s+/g, " ").trim()
        : block.lines.join("\n").replace(/\n+$/, "");
    }
    key = null;
    list = null;
    block = null;
  };

  for (let index = 1; index < lines.length; index++) {
    const line = lines[index]!;
    if (block) {
      if (line.trim() === "") {
        block.lines.push("");
        continue;
      }
      const width = indentOf(line);
      if (width > keyIndent) {
        if (block.indent < 0) block.indent = width;
        if (width >= block.indent) {
          block.lines.push(line.slice(block.indent));
          continue;
        }
      }
      // The block ends here: its key is stored before the line is read as something else.
      keep();
    }
    if (line.trim() === "---") {
      keep();
      return { fields, body: lines.slice(index + 1).join("\n").replace(/^\n+/, "") };
    }
    if (line.trim() === "") continue;
    const field = line.trim().match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (field) {
      keep();
      key = field[1]!;
      keyIndent = indentOf(line);
      const marker = /^([>|][+-]?)$/.exec(field[2]!.trim());
      if (marker) {
        block = { fold: marker[1]!.startsWith(">"), indent: -1, lines: [] };
      } else if (field[2]!.trim() === "") {
        list = [];
      } else {
        fields[key] = cleanScalar(field[2]!);
      }
      continue;
    }
    const item = line.trim().match(/^-\s+(.*)$/);
    if (item && key != null && list) {
      list.push(cleanScalar(item[1]!));
      continue;
    }
    if (key != null && list && list.length === 0 && indentOf(line) > keyIndent) {
      // An indented plain value under an empty key: a block scalar without a marker.
      list = null;
      const width = indentOf(line);
      block = { fold: false, indent: width, lines: [line.slice(width)] };
      continue;
    }
    // A sentence written over several indented lines is read as one, like the header of skills.ts.
    if (key != null && !list && !block && indentOf(line) > keyIndent && typeof fields[key] === "string") {
      fields[key] = `${fields[key] as string} ${line.trim()}`.trim();
    }
  }
  keep();
  return { fields, body: "" };
}

/** A name read on the disk names one entry only: not empty, not a dot of path, no separator inside. */
function usableName(name: string): boolean {
  return name !== "" && name !== "." && name !== ".." && !name.includes("/") && !name.includes(sep);
}

/** True for a name that says a credential: such a file is never opened, listed or warned about. */
export function isCredentialName(name: string): boolean {
  const lower = name.toLowerCase();
  // The stem "credentials", with or without a leading dot: alone, with any extension, or in a longer word.
  if (/^\.?credentials/.test(lower)) return true;
  // The private keys of SSH, with or without an extension.
  if (/^id_(?:rsa|dsa|ecdsa|ed25519)(?:\.|$)/.test(lower)) return true;
  return (
    lower === "auth.json" ||
    lower === ".env" ||
    lower.startsWith(".env.") ||
    lower.endsWith(".key") ||
    lower.endsWith(".pem") ||
    lower.endsWith(".p12") ||
    lower.endsWith(".pfx") ||
    lower.endsWith(".jks") ||
    lower.endsWith(".keystore") ||
    lower.startsWith("token")
  );
}

/** The name of the file an entry points at: a link is read by the name of its target too. */
function targetName(entry: string, file: string): string {
  try {
    return basename(realpathSync(file));
  } catch {
    return entry;
  }
}

/** The occurrences of the path of the home in a text become `~` when a terminator of a command follows: a slash, a blank, a quote, a closing sign, a punctuation of a shell, or the end of the text. A longer name that merely starts with the same letters stays whole. */
function shortenHome(text: string, home: string | null): string {
  if (!home) return text;
  const escaped = home.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(`${escaped}(?=[/ \\t\\n'"\`)\\]};:=,]|$)`, "g"), "~");
}

/** The first bytes of a file, or null when it cannot be read. */
function readHead(file: string): string | null {
  let fd: number;
  try {
    fd = openSync(file, "r");
  } catch {
    return null;
  }
  try {
    const buffer = Buffer.alloc(HARNESS_FILE_BYTES);
    const read = readSync(fd, buffer, 0, HARNESS_FILE_BYTES, 0);
    return buffer.toString("utf8", 0, read);
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

/** A file of JSON read whole, or null when absent or unreadable; a file present but unparseable is warned about. */
function readJsonFile(file: string, home: string | null, warnings: string[]): unknown {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    warnings.push(maskSecrets(`Cannot read ${shortenHome(file, home)}`));
    return null;
  }
}

/** A folder listing, or null when the folder is absent: an absent root is not a warning. */
function listFolder(folder: string): string[] | null {
  try {
    return readdirSync(folder);
  } catch {
    return null;
  }
}

/** A skill met by two roads (a link) is one item: the real path is its key, the tools add up. */
function addSkill(items: Map<string, HarnessItem>, tool: HarnessTool, scope: HarnessScope, folder: string): void {
  // The leading empty part of an absolute path is the root, not a fault; the others must name one entry.
  if (folder.split(sep).some((part, index) => (index > 0 && part === "") || part === "." || part === "..")) return;
  const file = join(folder, "SKILL.md");
  let real: string;
  try {
    real = realpathSync(file);
  } catch {
    return;
  }
  const header = readSkillFile(real);
  const held = items.get(real);
  const base: HarnessItem = held ?? {
    kind: "skill",
    scope,
    name: header?.name ?? basename(folder),
    description: maskSecrets(header?.description ?? ""),
    path: real,
    tools: [],
  };
  if (!base.tools.includes(tool)) base.tools = [...base.tools, tool].sort();
  items.set(real, base);
}

/** A skill of the shared folder: one item by real path, with the tools of the links that reach it alone. */
function addSharedSkill(items: Map<string, HarnessItem>, scope: HarnessScope, folder: string): void {
  if (folder.split(sep).some((part, index) => (index > 0 && part === "") || part === "." || part === "..")) return;
  const file = join(folder, "SKILL.md");
  let real: string;
  try {
    real = realpathSync(file);
  } catch {
    return;
  }
  if (items.has(real)) return;
  const header = readSkillFile(real);
  items.set(real, {
    kind: "skill",
    scope,
    name: header?.name ?? basename(folder),
    description: maskSecrets(header?.description ?? ""),
    path: real,
    tools: [],
  });
}

/** The folders of skills of one root: one entry by folder that holds a SKILL.md. */
function walkSkills(items: Map<string, HarnessItem>, root: string, tool: HarnessTool | null, scope: HarnessScope): void {
  const entries = listFolder(root);
  if (!entries) return;
  for (const entry of entries.sort()) {
    if (!usableName(entry) || entry.startsWith(".")) continue;
    const folder = join(root, entry);
    try {
      if (tool) addSkill(items, tool, scope, folder);
      else addSharedSkill(items, scope, folder);
    } catch {
      // A skill that cannot be read is left out: it warns nobody.
    }
  }
}

/** A list written `Read, Bash` or a list of the front matter, as strings. */
function stringList(value: string | string[]): string[] {
  const raw = Array.isArray(value) ? value : value.split(",");
  return raw.map((part) => part.trim()).filter((part) => part !== "");
}

/** One definition of a subagent read in a file of Markdown. */
function addDefinition(list: HarnessItem[], file: string, tool: HarnessTool, scope: HarnessScope): void {
  const text = readHead(file);
  if (text == null) return;
  const { fields } = readFrontMatter(text);
  const named = typeof fields.name === "string" && fields.name.trim() !== "" ? fields.name.trim() : basename(file).replace(/\.md$/, "");
  const description = typeof fields.description === "string" ? maskSecrets(fields.description) : "";
  const detail: HarnessDetail = {};
  if (typeof fields.tools === "string" || Array.isArray(fields.tools)) {
    const tools = stringList(fields.tools);
    if (tools.length > 0) detail.tools = tools;
  }
  if (typeof fields.model === "string" && fields.model.trim() !== "") detail.model = fields.model.trim();
  if (fields.skills != null && (typeof fields.skills === "string" || Array.isArray(fields.skills))) {
    const skills = stringList(fields.skills);
    if (skills.length > 0) detail.skills = skills;
  }
  list.push({
    kind: "subagent",
    scope,
    name: maskSecrets(named),
    description,
    path: file,
    tools: [tool],
    ...(Object.keys(detail).length > 0 ? { detail } : {}),
  });
}

/** The files of definitions of one root. */
function walkDefinitions(list: HarnessItem[], root: string, tool: HarnessTool, scope: HarnessScope): void {
  const entries = listFolder(root);
  if (!entries) return;
  for (const entry of entries.sort()) {
    if (!usableName(entry) || entry.startsWith(".") || isCredentialName(entry) || !entry.endsWith(".md")) continue;
    const file = join(root, entry);
    if (isCredentialName(targetName(entry, file))) continue;
    try {
      addDefinition(list, file, tool, scope);
    } catch {
      // Left out silently.
    }
  }
}

/** A profile of Hermes: the name of its folder, the first line of its SOUL.md alone. */
function walkProfiles(list: HarnessItem[], root: string): void {
  const entries = listFolder(root);
  if (!entries) return;
  for (const entry of entries.sort()) {
    if (!usableName(entry) || entry.startsWith(".")) continue;
    const folder = join(root, entry);
    const soul = readHead(join(folder, "SOUL.md"));
    if (soul == null) continue;
    const line = soul
      .split(/\r?\n/)
      .map((part) => part.trim())
      .find((part) => part !== "" && !part.startsWith("#"));
    list.push({
      kind: "subagent",
      scope: "user",
      name: entry,
      description: maskSecrets((line ?? "").slice(0, 200)),
      path: join(folder, "SOUL.md"),
      tools: ["hermes"],
    });
  }
}

/** One command read in a file of Markdown. */
function addCommand(list: HarnessItem[], file: string, tool: HarnessTool, scope: HarnessScope): void {
  const text = readHead(file);
  if (text == null) return;
  const { fields } = readFrontMatter(text);
  const named = typeof fields.name === "string" && fields.name.trim() !== "" ? fields.name.trim() : basename(file).replace(/\.md$/, "");
  const description = typeof fields.description === "string" ? maskSecrets(fields.description) : "";
  const detail: HarnessDetail = {};
  if (typeof fields["argument-hint"] === "string" && fields["argument-hint"].trim() !== "") {
    detail.argumentHint = fields["argument-hint"].trim();
  }
  if (typeof fields["allowed-tools"] === "string") {
    const tools = stringList(fields["allowed-tools"]);
    if (tools.length > 0) detail.tools = tools;
  }
  list.push({
    kind: "command",
    scope,
    name: maskSecrets(named),
    description,
    path: file,
    tools: [tool],
    ...(Object.keys(detail).length > 0 ? { detail } : {}),
  });
}

/** The commands of one root, two levels deep at most. */
function walkCommands(list: HarnessItem[], root: string, depth: number, tool: HarnessTool, scope: HarnessScope): void {
  const entries = listFolder(root);
  if (!entries) return;
  for (const entry of entries.sort()) {
    if (!usableName(entry) || entry.startsWith(".") || isCredentialName(entry)) continue;
    const file = join(root, entry);
    if (entry.endsWith(".md")) {
      if (isCredentialName(targetName(entry, file))) continue;
      try {
        addCommand(list, file, tool, scope);
      } catch {
        // Left out silently.
      }
    } else if (depth > 1) {
      walkCommands(list, file, depth - 1, tool, scope);
    }
  }
}

/** The hooks of the `hooks` key of a file of settings: one item by hook of type command. The env block is never walked. */
function addSettingHooks(list: HarnessItem[], file: string, tool: HarnessTool, scope: HarnessScope, home: string | null, warnings: string[]): void {
  const parsed = readJsonFile(file, home, warnings);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
  const events = (parsed as Record<string, unknown>).hooks;
  if (!events || typeof events !== "object" || Array.isArray(events)) return;
  for (const [event, entries] of Object.entries(events as Record<string, unknown>)) {
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const record = entry as Record<string, unknown>;
      const matcher = typeof record.matcher === "string" && record.matcher !== "" ? record.matcher : null;
      if (!Array.isArray(record.hooks)) continue;
      for (const hook of record.hooks) {
        if (!hook || typeof hook !== "object" || Array.isArray(hook)) continue;
        const held = hook as Record<string, unknown>;
        if (held.type !== "command") continue;
        const command = typeof held.command === "string" ? held.command : "";
        list.push({
          kind: "hook",
          scope,
          name: maskSecrets(matcher ? `${event} / ${matcher}` : event),
          description: maskSecrets(shortenHome(command, home)),
          path: "",
          tools: [tool],
          detail: { events: [event], ...(matcher ? { matcher } : {}) },
        });
      }
    }
  }
}

/** The files of hooks of one folder: named by the file, described by its first comment line after a shebang. */
function walkHookFiles(list: HarnessItem[], root: string, tool: HarnessTool, scope: HarnessScope): void {
  const entries = listFolder(root);
  if (!entries) return;
  for (const entry of entries.sort()) {
    if (!usableName(entry) || entry.startsWith(".") || isCredentialName(entry)) continue;
    const file = join(root, entry);
    if (isCredentialName(targetName(entry, file))) continue;
    const text = readHead(file);
    if (text == null) continue;
    const lines = text.split(/\r?\n/);
    const start = lines[0]?.startsWith("#!") ? 1 : 0;
    const comment = lines.slice(start).map((line) => line.trim()).find((line) => line.startsWith("#"));
    list.push({
      kind: "hook",
      scope,
      name: entry,
      description: maskSecrets(comment ?? ""),
      path: file,
      tools: [tool],
    });
  }
}

/** The number of entries of a folder, or null when it cannot be listed. */
function countFolder(folder: string): number | null {
  const entries = listFolder(folder);
  return entries ? entries.length : null;
}

/** One plugin installed: its version, what its folder holds, whether the settings enable it. */
function addInstalledPlugin(
  list: HarnessItem[],
  input: { name: string; source: string | null; version: unknown; installPath: unknown; tool: HarnessTool; enabled?: boolean },
): void {
  const path = typeof input.installPath === "string" && input.installPath !== "" ? input.installPath : "";
  const counts: HarnessCounts = {};
  if (path !== "") {
    const folders: Array<[string, keyof HarnessCounts]> = [
      ["skills", "skills"],
      ["agents", "subagents"],
      ["commands", "commands"],
      ["hooks", "hooks"],
    ];
    for (const [folder, key] of folders) {
      const count = countFolder(join(path, folder));
      if (count != null) counts[key] = count;
    }
  }
  const detail: HarnessDetail = {};
  if (typeof input.version === "string" && input.version !== "") detail.version = input.version;
  if (Object.keys(counts).length > 0) detail.counts = counts;
  const item: HarnessItem = {
    kind: "plugin",
    scope: "plugin",
    name: maskSecrets(input.name),
    description: "",
    path,
    tools: [input.tool],
    detail,
  };
  if (input.source) item.source = input.source;
  if (input.enabled !== undefined) item.enabled = input.enabled;
  list.push(item);
}

/** One marketplace: an item that counts its plugins when the file says how many it holds. */
function addMarketplace(list: HarnessItem[], name: string, entry: unknown, tool: HarnessTool): void {
  const record = entry && typeof entry === "object" && !Array.isArray(entry) ? (entry as Record<string, unknown>) : {};
  const path = typeof record.installLocation === "string" ? record.installLocation : "";
  const detail: HarnessDetail = { marketplace: true };
  if (typeof record.pluginCount === "number") detail.counts = { plugins: record.pluginCount };
  list.push({
    kind: "plugin",
    scope: "plugin",
    name: maskSecrets(name),
    description: typeof record.description === "string" ? maskSecrets(record.description) : "",
    path,
    tools: [tool],
    detail,
  });
}

/** The marketplace part of a name `plugin@marketplace`. */
function marketplaceOf(name: string): string | null {
  const at = name.lastIndexOf("@");
  return at > 0 ? name.slice(at + 1) : null;
}

/** The plugins and the marketplaces of Claude. */
function readClaudePlugins(list: HarnessItem[], folder: string, home: string | null, warnings: string[]): void {
  const parsed = readJsonFile(join(folder, "installed_plugins.json"), home, warnings);
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const settings = home ? readJsonFile(join(home, ".claude", "settings.json"), home, warnings) : null;
    let enabled: Record<string, unknown> | null = null;
    if (settings && typeof settings === "object" && !Array.isArray(settings)) {
      const key = (settings as Record<string, unknown>).enabledPlugins;
      if (key && typeof key === "object" && !Array.isArray(key)) enabled = key as Record<string, unknown>;
    }
    const plugins = (parsed as Record<string, unknown>).plugins;
    if (plugins && typeof plugins === "object" && !Array.isArray(plugins)) {
      for (const [name, installs] of Object.entries(plugins as Record<string, unknown>)) {
        if (!Array.isArray(installs)) continue;
        for (const install of installs) {
          if (!install || typeof install !== "object" || Array.isArray(install)) continue;
          const record = install as Record<string, unknown>;
          const enabledKnown = enabled && name in enabled ? Boolean(enabled[name]) : undefined;
          addInstalledPlugin(list, {
            name,
            source: marketplaceOf(name),
            version: record.version,
            installPath: record.installPath,
            tool: "claude",
            enabled: enabledKnown,
          });
        }
      }
    }
  }
  const markets = readJsonFile(join(folder, "known_marketplaces.json"), home, warnings);
  if (markets && typeof markets === "object" && !Array.isArray(markets)) {
    for (const [name, entry] of Object.entries(markets as Record<string, unknown>)) {
      addMarketplace(list, name, entry, "claude");
    }
  }
}

/** The plugins and the marketplaces of ZCode, read the same way as those of Claude. */
function readZcodePlugins(list: HarnessItem[], folder: string, home: string | null, warnings: string[]): void {
  const parsed = readJsonFile(join(folder, "installed_plugins.json"), home, warnings);
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const plugins = (parsed as Record<string, unknown>).plugins;
    if (Array.isArray(plugins)) {
      for (const entry of plugins) {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
        const record = entry as Record<string, unknown>;
        const id = typeof record.id === "string" && record.id !== "" ? record.id : typeof record.name === "string" ? record.name : "";
        if (id === "") continue;
        addInstalledPlugin(list, {
          name: id,
          source: typeof record.marketplace === "string" && record.marketplace !== "" ? record.marketplace : null,
          version: record.version,
          installPath: record.installPath,
          tool: "zcode",
        });
      }
    }
  }
  const markets = readJsonFile(join(folder, "known_marketplaces.json"), home, warnings);
  if (markets && typeof markets === "object" && !Array.isArray(markets)) {
    const held = (markets as Record<string, unknown>).marketplaces;
    if (Array.isArray(held)) {
      for (const entry of held) {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
        const record = entry as Record<string, unknown>;
        const name =
          typeof record.name === "string" && record.name !== ""
            ? record.name
            : typeof record.id === "string" && record.id !== ""
              ? record.id
              : "";
        if (name === "") continue;
        addMarketplace(list, name, record, "zcode");
      }
    }
  }
}

/** The plugins of Hermes: one item by folder. */
function walkHermesPlugins(list: HarnessItem[], root: string): void {
  const entries = listFolder(root);
  if (!entries) return;
  for (const entry of entries.sort()) {
    if (!usableName(entry) || entry.startsWith(".")) continue;
    const folder = join(root, entry);
    if (!listFolder(folder)) continue;
    list.push({ kind: "plugin", scope: "plugin", name: entry, description: "", path: folder, tools: ["hermes"] });
  }
}

/** One server of MCP: named, and said to come from the file it was read in. */
function addMcpServer(list: HarnessItem[], name: string, file: string, tool: HarnessTool, scope: HarnessScope, home: string | null): void {
  if (name === "") return;
  list.push({
    kind: "mcp",
    scope,
    name: maskSecrets(name),
    description: maskSecrets(shortenHome(file, home)),
    path: file,
    tools: [tool],
  });
}

/** The servers of the `mcpServers` of a .mcp.json of Claude. */
function readClaudeMcp(list: HarnessItem[], file: string, scope: HarnessScope, home: string | null, warnings: string[]): void {
  const parsed = readJsonFile(file, home, warnings);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
  const servers = (parsed as Record<string, unknown>).mcpServers;
  if (!servers || typeof servers !== "object" || Array.isArray(servers)) return;
  for (const name of Object.keys(servers as Record<string, unknown>)) {
    addMcpServer(list, name, file, "claude", scope, home);
  }
}

/** The servers of the `mcp` of the config of ZCode: the keys of `mcp.servers`, or the name of each entry of a list. */
function readZcodeMcp(list: HarnessItem[], file: string, home: string | null, warnings: string[]): void {
  const parsed = readJsonFile(file, home, warnings);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
  const mcp = (parsed as Record<string, unknown>).mcp;
  if (Array.isArray(mcp)) {
    for (const entry of mcp) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const name = (entry as Record<string, unknown>).name;
      if (typeof name === "string") addMcpServer(list, name, file, "zcode", "user", home);
    }
    return;
  }
  if (mcp && typeof mcp === "object") {
    const servers = (mcp as Record<string, unknown>).servers;
    if (servers && typeof servers === "object" && !Array.isArray(servers)) {
      for (const name of Object.keys(servers as Record<string, unknown>)) {
        addMcpServer(list, name, file, "zcode", "user", home);
      }
    }
  }
}

/** The servers of the config of Hermes: their names alone. */
function readHermesMcp(list: HarnessItem[], file: string, home: string | null): void {
  const text = readHead(file);
  if (text == null) return;
  for (const name of hermesMcpServers(text)) {
    addMcpServer(list, name, file, "hermes", "user", home);
  }
}

/** The names of the servers of Hermes: the keys under `mcp_servers:`, at the first indentation met. */
export function hermesMcpServers(text: string): string[] {
  const lines = text.split(/\r?\n/);
  const open = lines.findIndex((line) => /^mcp_servers:\s*(#.*)?$/.test(line));
  if (open < 0) return [];
  let indent = -1;
  const names: string[] = [];
  for (const line of lines.slice(open + 1)) {
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    const width = line.length - line.trimStart().length;
    if (width === 0) break;
    if (indent < 0) indent = width;
    if (width !== indent) continue;
    const key = /^([A-Za-z0-9][\w.-]*):/.exec(line.trim());
    if (key && !names.includes(key[1]!)) names.push(key[1]!);
  }
  return names.sort();
}

/** The items the files declare, for a home and a project (either may be null). */
export function readHarnessFiles(input: { home: string | null; projectPath: string | null }): { items: HarnessItem[]; warnings: string[] } {
  const { home, projectPath } = input;
  const warnings: string[] = [];
  const userSkills = new Map<string, HarnessItem>();
  const projectSkills = new Map<string, HarnessItem>();
  const userItems: HarnessItem[] = [];
  const projectItems: HarnessItem[] = [];

  // The skills: one item by real path, the tools of every road that reaches it.
  if (home) {
    walkSkills(userSkills, join(home, ".claude", "skills"), "claude", "user");
    walkSkills(userSkills, join(home, ".zcode", "skills"), "zcode", "user");
    walkSkills(userSkills, join(home, ".hermes", "skills"), "hermes", "user");
    walkSkills(userSkills, join(home, ".agents", "skills"), null, "user");
  }
  if (projectPath) {
    walkSkills(projectSkills, join(projectPath, ".claude", "skills"), "claude", "project");
    walkSkills(projectSkills, join(projectPath, ".zcode", "skills"), "zcode", "project");
    walkSkills(projectSkills, join(projectPath, ".agents", "skills"), null, "project");
  }

  // The definitions of subagents, and the profiles of Hermes.
  if (home) {
    walkDefinitions(userItems, join(home, ".claude", "agents"), "claude", "user");
    walkDefinitions(userItems, join(home, ".zcode", "agents"), "zcode", "user");
    walkProfiles(userItems, join(home, ".hermes", "profiles"));
  }
  if (projectPath) {
    walkDefinitions(projectItems, join(projectPath, ".claude", "agents"), "claude", "project");
    walkDefinitions(projectItems, join(projectPath, ".zcode", "agents"), "zcode", "project");
  }

  // The hooks: those of the files of settings (their `hooks` key alone), and the files of the folders of hooks.
  if (home) {
    addSettingHooks(userItems, join(home, ".claude", "settings.json"), "claude", "user", home, warnings);
    walkHookFiles(userItems, join(home, ".claude", "hooks"), "claude", "user");
    walkHookFiles(userItems, join(home, ".hermes", "hooks"), "hermes", "user");
  }
  if (projectPath) {
    addSettingHooks(projectItems, join(projectPath, ".claude", "settings.json"), "claude", "project", home, warnings);
    addSettingHooks(projectItems, join(projectPath, ".claude", "settings.local.json"), "claude", "project", home, warnings);
  }

  // The commands.
  if (home) {
    walkCommands(userItems, join(home, ".claude", "commands"), 2, "claude", "user");
    walkCommands(userItems, join(home, ".zcode", "commands"), 1, "zcode", "user");
  }
  if (projectPath) {
    walkCommands(projectItems, join(projectPath, ".claude", "commands"), 2, "claude", "project");
    walkCommands(projectItems, join(projectPath, ".zcode", "commands"), 1, "zcode", "project");
  }

  // The plugins and the marketplaces.
  if (home) {
    readClaudePlugins(userItems, join(home, ".claude", "plugins"), home, warnings);
    readZcodePlugins(userItems, join(home, ".zcode", "cli", "plugins"), home, warnings);
    walkHermesPlugins(userItems, join(home, ".hermes", "plugins"));
  }

  // The servers of MCP.
  if (home) {
    readClaudeMcp(userItems, join(home, ".claude", ".mcp.json"), "user", home, warnings);
    readZcodeMcp(userItems, join(home, ".zcode", "cli", "config.json"), home, warnings);
    readHermesMcp(userItems, join(home, ".hermes", "config.yaml"), home);
  }
  if (projectPath) {
    readClaudeMcp(projectItems, join(projectPath, ".mcp.json"), "project", home, warnings);
  }

  return {
    items: [...userSkills.values(), ...projectSkills.values(), ...userItems, ...projectItems],
    warnings,
  };
}

/** What ThinnyTT holds: the sources of the base counted by source, the savoir-faire appris, the specialists. */
export function thinnyHarnessItems(input: {
  sources: SkillSourceInfo[];
  installed?: Array<{ name: string; installedPath: string }>;
  learned: LearnedSkill[];
  specialists: SpecialistAgent[];
  definitions?: SubagentDefinition[];
}): HarnessItem[] {
  const items: HarnessItem[] = [];
  for (const item of input.installed ?? []) {
    const file = join(item.installedPath, "SKILL.md");
    try {
      if (realpathSync(file) !== file || !lstatSync(file).isFile()) continue;
      const header = readSkillFile(file);
      items.push({
        kind: "skill", scope: "user", name: item.name, description: header?.description ?? "",
        path: item.installedPath, tools: ["thinnytt"], enabled: Boolean(header),
      });
    } catch {
      // The owner may have removed or changed a managed skill independently.
    }
  }
  for (const source of input.sources) {
    items.push({
      kind: "skill",
      scope: "user",
      name: source.id,
      description: source.description ?? source.repository,
      path: "",
      tools: ["thinnytt"],
      detail: { counts: { skills: source.count } },
      enabled: source.ready,
    });
  }
  for (const skill of input.learned) {
    items.push({
      kind: "skill",
      scope: "user",
      name: skill.name,
      description: skill.description,
      path: "",
      tools: ["thinnytt"],
      detail: { learned: true },
    });
  }
  for (const definition of input.definitions ?? []) {
    items.push({
      kind: "subagent",
      scope: "user",
      name: definition.name,
      description: definition.description,
      path: "",
      tools: ["thinnytt"],
      detail: { tools: definition.tools, skills: definition.skills, ...(definition.model ? { model: definition.model } : {}) },
      enabled: definition.available,
    });
  }
  for (const specialist of input.specialists) {
    items.push({
      kind: "subagent",
      scope: "user",
      name: specialist.name,
      description: specialist.mission,
      path: "",
      tools: ["thinnytt"],
      detail: {
        specialist: true,
        skills: [...specialist.skills],
        ...(specialist.model ? { model: specialist.model } : {}),
      },
    });
  }
  return items;
}

/** Every string of an item but its path passes through maskSecrets. */
function maskDetail(detail: HarnessDetail): HarnessDetail {
  const masked: HarnessDetail = { ...detail };
  for (const key of ["model", "matcher", "argumentHint", "version"] as const) {
    const value = masked[key];
    if (typeof value === "string") masked[key] = maskSecrets(value);
  }
  for (const key of ["tools", "skills", "events", "servers"] as const) {
    const value = masked[key];
    if (Array.isArray(value)) masked[key] = value.map(maskSecrets);
  }
  return masked;
}

function maskedItem(item: HarnessItem): HarnessItem {
  const detail = item.detail ? maskDetail(item.detail) : undefined;
  return {
    ...item,
    name: maskSecrets(item.name),
    description: maskSecrets(item.description),
    ...(detail ? { detail } : {}),
  };
}

/** Sorts, caps and counts. */
export function buildHarnessInventory(read: { items: HarnessItem[]; warnings: string[] }, generatedAt: string): HarnessInventory {
  const items = read.items.map(maskedItem).sort((a, b) => {
    const kind = KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind);
    if (kind !== 0) return kind;
    const scope = SCOPE_ORDER.indexOf(a.scope) - SCOPE_ORDER.indexOf(b.scope);
    if (scope !== 0) return scope;
    return a.name.localeCompare(b.name);
  });
  const leftOut = items.length - HARNESS_ITEMS_MAX;
  const kept = leftOut > 0 ? items.slice(0, HARNESS_ITEMS_MAX) : items;
  const counts = Object.fromEntries(KIND_ORDER.map((kind) => [kind, 0])) as Record<HarnessKind, number>;
  for (const item of kept) counts[item.kind] += 1;
  const warnings = read.warnings.map(maskSecrets);
  if (leftOut > 0) warnings.push(`${leftOut} items were left out beyond ${HARNESS_ITEMS_MAX}`);
  return { generatedAt, items: kept, counts, warnings };
}
