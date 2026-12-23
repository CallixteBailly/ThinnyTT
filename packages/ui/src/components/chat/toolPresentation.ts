/**
 * Presentation helpers for agent tool calls: turns a tool name and its raw JSON input into
 * what the transcript shows (category, one line subject, touched files). Pure functions,
 * no React, so they stay easy to reason about and to test.
 */

export type ToolCategory =
  | "read"
  | "edit"
  | "write"
  | "shell"
  | "search"
  | "web"
  | "agent"
  | "todo"
  | "mission"
  | "computer"
  | "other";

export interface ToolPresentation {
  category: ToolCategory;
  /** Tool name shortened for display (mcp__server__tool becomes mcp:server/tool). */
  name: string;
  /** One line for the collapsed card: file name, command, url, agent name... */
  subject: string;
  /** Files read, edited or written, as given by the agent. */
  files: string[];
  /** Name of the sub-agent for an invocation, when the input carries it. */
  agentName: string | null;
  /** Parsed input when it was JSON, else null. */
  input: Record<string, unknown> | null;
}

const CATEGORY_ALIASES: Record<string, ToolCategory> = {
  read: "read",
  read_file: "read",
  readfile: "read",
  file_read: "read",
  view: "read",
  view_file: "read",
  open_file: "read",
  notebook_read: "read",
  notebookread: "read",

  edit: "edit",
  multiedit: "edit",
  multi_edit: "edit",
  edit_file: "edit",
  update_file: "edit",
  str_replace_editor: "edit",
  str_replace_based_edit_tool: "edit",
  str_replace: "edit",
  notebook_edit: "edit",
  notebookedit: "edit",
  replace_file_content: "edit",
  replace_in_file: "edit",

  write: "write",
  write_file: "write",
  create_file: "write",
  save_file: "write",
  apply_patch: "write",
  applypatch: "write",

  bash: "shell",
  shell: "shell",
  terminal: "shell",
  run_terminal_cmd: "shell",
  execute_command: "shell",
  execute_shell_command: "shell",
  exec: "shell",
  run_command: "shell",
  powershell: "shell",
  run: "shell",

  grep: "search",
  glob: "search",
  find: "search",
  ls: "search",
  list_dir: "search",
  list_directory: "search",
  list_files: "search",
  list_files_by_dir: "search",
  search: "search",
  file_search: "search",
  codebase_search: "search",
  rg: "search",
  fd: "search",
  directory_tree: "search",
  list_code_definition_names: "search",

  webfetch: "web",
  web_fetch: "web",
  fetch: "web",
  websearch: "web",
  web_search: "web",
  browser: "web",
  web_extract: "web",
  open_url: "web",
  computer_open_url: "web",
  get_weather: "web",

  task: "agent",
  agent: "agent",
  subagent: "agent",
  spawn_agent: "agent",
  spawnagent: "agent",
  delegate: "agent",
  delegate_task: "agent",
  run_agent: "agent",
  run_agent_step: "agent",
  dispatch_agent: "agent",
  create_session: "agent",
  continue_session: "agent",
  send_order: "agent",
  read_session_progress: "agent",

  todowrite: "todo",
  todo_write: "todo",
  update_todos: "todo",
  todo: "todo",
  task_create: "todo",
  task_update: "todo",
  task_list: "todo",
  taskcreate: "todo",
  taskupdate: "todo",
  tasklist: "todo",

  start_mission: "mission",
  mission_step: "mission",
  stop_mission: "mission",
  resume_mission: "mission",

  computer: "computer",
  computer_batch: "computer",
  // A spoken shortcut the owner said: it runs like a Computer Use action, and reads as one.
  local_command: "computer",
  computer_find_elements: "computer",
  computer_click_element: "computer",
  // The same tools, as the agents get them from the MCP server of the daemon (mcp:thinnytt/...).
  computer_status: "computer",
  computer_list_apps: "computer",
  computer_list_windows: "computer",
  computer_read_ui: "computer",
  computer_screenshot: "computer",
  computer_open_app: "computer",
  computer_click: "computer",
  computer_type: "computer",
  computer_key: "computer",
  computer_scroll: "computer",
};

const FILE_KEYS = [
  "file_path",
  "filePath",
  "notebook_path",
  "notebookPath",
  "target_file",
  "targetFile",
  "path",
  "filename",
  "fileName",
];

const AGENT_NAME_KEYS = ["subagent_type", "subagentType", "agent_type", "agentType", "agent", "model"];
const DESCRIPTION_KEYS = ["description", "task", "prompt", "summary", "title", "instructions"];

function pickString(record: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return null;
}

function clip(text: string, max: number): string {
  const single = text.replace(/\s+/g, " ").trim();
  return single.length <= max ? single : `${single.slice(0, max - 1)}...`;
}

export function baseName(path: string): string {
  const clean = path.replace(/[\\/]+$/, "");
  const slash = Math.max(clean.lastIndexOf("/"), clean.lastIndexOf("\\"));
  return slash >= 0 ? clean.slice(slash + 1) : clean;
}

export function parseToolInput(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function normalizeToolName(raw: string): { base: string; display: string } {
  const original = raw.trim() || "tool";
  let display = original;
  const mcp = original.match(/^mcp__([^_]+)__(.+)$/i);
  if (mcp) {
    display = `mcp:${mcp[1]}/${mcp[2]}`;
  }
  const base = (mcp ? mcp[2]! : original).toLowerCase().replace(/[\s-]+/g, "_");
  return { base, display };
}

const COMMAND_KEYS = ["command", "cmd", "script", "commands"];
const SEARCH_KEYS = ["pattern", "query", "glob"];
const EDIT_KEYS = ["old_string", "old_str", "new_string", "new_str", "edits", "diff"];
const WRITE_KEYS = ["content"];

function hasAny(record: Record<string, unknown>, keys: string[]): boolean {
  return keys.some((key) => record[key] !== undefined && record[key] !== null);
}

/**
 * Some agents (ZCode over ACP) report a tool call with neither a name nor a title, only its
 * arguments. The shape of those arguments tells a file read from a shell command.
 */
function inferCategoryFromInput(input: Record<string, unknown> | null): ToolCategory {
  if (!input) return "other";
  if (hasAny(input, AGENT_NAME_KEYS)) return "agent";
  if (hasAny(input, COMMAND_KEYS)) return "shell";
  if (typeof input.url === "string" && /^https?:\/\//i.test(input.url)) return "web";
  if (hasAny(input, SEARCH_KEYS)) return "search";
  if (Array.isArray(input.todos ?? input.items)) return "todo";
  if (hasAny(input, FILE_KEYS)) {
    if (hasAny(input, EDIT_KEYS)) return "edit";
    if (hasAny(input, WRITE_KEYS)) return "write";
    return "read";
  }
  return "other";
}

function subjectFor(category: ToolCategory, name: string, input: Record<string, unknown> | null): string {
  // A call whose arguments have not arrived yet shows a placeholder rather than the raw tool name.
  if (!input) return category === "agent" ? "" : name;
  switch (category) {
    case "read":
    case "edit":
    case "write": {
      const files: string[] = [];
      for (const key of FILE_KEYS) {
        const value = input[key];
        if (typeof value === "string" && value.trim() && !files.includes(value.trim())) {
          files.push(value.trim());
        }
      }
      if (files.length === 1) return baseName(files[0]!);
      if (files.length > 1) return `${baseName(files[0]!)} +${files.length - 1}`;
      return pickString(input, DESCRIPTION_KEYS) ?? name;
    }
    case "shell":
      return (
        pickString(input, ["command", "cmd", "script", "commands"]) ??
        pickString(input, DESCRIPTION_KEYS) ??
        name
      );
    case "search":
      return pickString(input, ["pattern", "query", "q", "search", "glob"]) ?? pickString(input, DESCRIPTION_KEYS) ?? name;
    case "web":
      return pickString(input, ["url", "query", "q"]) ?? name;
    case "agent":
      return pickString(input, AGENT_NAME_KEYS) ?? pickString(input, DESCRIPTION_KEYS) ?? name;
    case "todo": {
      const todos = input.todos ?? input.items ?? input.tasks;
      if (Array.isArray(todos)) return `${todos.length}`;
      // A call that changes a task by its number ("#1 completed") has no subject of its own.
      const number = pickString(input, ["taskId", "task_id", "id"]);
      const named = pickString(input, ["subject", "content", "title"]);
      if (number) return named ? `#${number} ${named}` : `#${number} ${pickString(input, ["status"]) ?? ""}`.trim();
      const text = pickString(input, ["subject", "content", "title", "status", "activeForm"]);
      return text ? clip(text, 60) : name;
    }
    case "mission":
      return pickString(input, ["goal", "prompt", "task"]) ?? name;
    case "computer": {
      const named = pickString(input, ["url", "query", "text", "combo", "app", "label"]);
      if (named) return named;
      // A click or a scroll at coordinates: the point is its subject.
      return typeof input.x === "number" && typeof input.y === "number" ? `${input.x}, ${input.y}` : name;
    }
    default:
      return (
        pickString(input, ["command", "file_path", "filePath", "path", "url", "pattern", "query", "skill", "command_name"]) ??
        pickString(input, DESCRIPTION_KEYS) ??
        name
      );
  }
}

export function describeTool(
  toolName: string | null | undefined,
  toolInput?: string | null,
  filePaths?: string[] | null
): ToolPresentation {
  const { base, display } = normalizeToolName(toolName ?? "");
  const input = parseToolInput(toolInput);
  let category = CATEGORY_ALIASES[base] ?? inferCategoryFromInput(input);
  // A tool named only by the ACP bridge ("tool") keeps the raw name out of the card.
  const genericName = base === "tool" || base === "";

  // str_replace_editor and similar take a verb: the same tool reads, writes or edits.
  const command = typeof input?.command === "string" ? input.command.toLowerCase() : "";
  if (category === "edit" && command) {
    if (command === "view") category = "read";
    else if (command === "create") category = "write";
  }

  const files = Array.isArray(filePaths)
    ? filePaths.filter((p): p is string => typeof p === "string" && p.length > 0)
    : [];
  const inferredSubject = subjectFor(category, display, input);
  const subject = genericName && inferredSubject === display ? "" : inferredSubject;
  const agentName = category === "agent" ? (pickString(input ?? {}, AGENT_NAME_KEYS) ?? null) : null;

  return { category, name: display, subject: clip(subject, 120), files, agentName, input };
}

/** Formats a tool input for the expanded card: indented JSON when it parsed, raw text otherwise. */
export function formatToolInput(input: Record<string, unknown> | null, raw: string | null | undefined): string | null {
  if (input) {
    try {
      return JSON.stringify(input, null, 2);
    } catch {
      return raw ?? null;
    }
  }
  const text = raw?.trim();
  return text && text.length > 0 ? text : null;
}
