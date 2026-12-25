/**
 * The administration of the daemon the built-in agent carries on its channel: the handlers of
 * the tools of `THINNY_ADMIN_TOOL_SCHEMAS`. Every handler goes through the same base and the
 * same executor the assistant of the supervisor uses, so the rules of the owner, the guard of
 * repeated calls and the cards of proposal apply unchanged. The context is given, never
 * reached: the supervisor constructor wires the base, the executor and the connectors, and the
 * tests give doubles. Every error message is static: no text the caller gave is built into any
 * string.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { normalizeThinnyMcpServers, THINNY_MCP_RESERVED_NAME, THINNY_MCP_SERVERS_MAX } from "@thinnytt/shared";
import type { ThinnySettings } from "@thinnytt/shared";
import type { ThinnyDatabase } from "./db";

/** What a handler of the channel answers, as `handleThinnyTool` carries it to the socket. */
export interface ThinnyToolReply {
  ok: boolean;
  result?: unknown;
  error?: string;
}

/** What a handler needs to reach: nothing else. */
export interface ThinnyAdminContext {
  db: ThinnyDatabase;
  /** The names of the tools the outside services lend today: empty when none is configured. */
  connectorToolNames: () => string[];
  /** The matrix of the agents, as `GET /api/agents` serves it. */
  agentMatrix: () => Promise<unknown>;
}

/** The agents an order may be given to: Codex reads alone and takes no order. */
const AGENTS_FOR_ORDERS: ReadonlySet<string> = new Set(["thinny", "claude", "zcode", "hermes", "acp"]);

/** The keys `thinny_set_settings` accepts, kept in one list for the refusal message. */
const SETTINGS_KEYS: readonly string[] = [
  "thinnyApprovals",
  "thinnyModel",
  "thinnyMcpServers",
  "defaultAgent",
  "autoCompactPercent",
  "turnIdleTimeoutMinutes",
  "assistantMemory",
  "projectMemory",
  "hooksEnabled",
  "autoRetryFailedTurns",
  "routineWakes",
  "monthlyBudgetUsd",
  "taskCheckInUsd",
  "standingInstruction",
  "writingStyle",
];

/** A fact of the memory: no longer than this, whatever the tool was given. */
const MEMORY_TEXT_MAX_CHARS = 400;

/** A whole number within a range; null when the value is not such a number. */
function wholeInRange(value: unknown, min: number, max: number): number | null {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) && n >= min && n <= max ? Math.round(n) : null;
}

function textArg(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  return typeof value === "string" ? value.trim() : "";
}

function projectOf(db: ThinnyDatabase, id: string) {
  const project = db.getProject(id);
  if (!project) throw new Error("No project has this id. thinny_list_projects gives the ids.");
  return project;
}

/** The health of the daemon: what it reads of itself, without a secret. */
function readReadiness(): unknown {
  const file = join(homedir(), ".thinnytt", "readiness.json");
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** The characters a command of a server of MCP never carries. */
const FORBIDDEN_COMMAND_CHARS = /[;&|<>]/;

/** True when the command of a server of MCP would reach a shell one day. */
function commandReachesShell(command: string): boolean {
  if (FORBIDDEN_COMMAND_CHARS.test(command)) return true;
  for (const ch of ["$", "\u0060", '"', "'"]) {
    if (command.includes(ch)) return true;
  }
  return false;
}

/** Applies one setting of the whitelist after checking it; refuses a key with a static word. */
function checkedPatch(patch: Record<string, unknown>): Partial<ThinnySettings> {
  const clean: Record<string, unknown> = {};
  const unknown = Object.keys(patch).filter((key) => !SETTINGS_KEYS.includes(key));
  if (unknown.length > 0) throw new Error("Some of the keys are refused. The list of accepted keys is on the tool.");
  const asString = (value: unknown, max: number): string | null =>
    typeof value === "string" && value.length <= max ? value : null;
  const asBool = (value: unknown): boolean | null => (typeof value === "boolean" ? value : null);
  if (patch.thinnyApprovals !== undefined) {
    const v = patch.thinnyApprovals;
    if (v !== "ask" && v !== "never") throw new Error("thinnyApprovals keeps ask or never.");
    clean.thinnyApprovals = v;
  }
  if (patch.thinnyModel !== undefined) {
    const v = asString(patch.thinnyModel, 4000);
    if (v === null) throw new Error("thinnyModel is a text of 4000 characters at most.");
    clean.thinnyModel = v;
  }
  if (patch.standingInstruction !== undefined) {
    const v = asString(patch.standingInstruction, 4000);
    if (v === null) throw new Error("standingInstruction is a text of 4000 characters at most.");
    clean.standingInstruction = v;
  }
  if (patch.writingStyle !== undefined) {
    const v = asString(patch.writingStyle, 4000);
    if (v === null) throw new Error("writingStyle is a text of 4000 characters at most.");
    clean.writingStyle = v;
  }
  if (patch.defaultAgent !== undefined) {
    const v = patch.defaultAgent;
    if (typeof v !== "string" || !AGENTS_FOR_ORDERS.has(v)) {
      throw new Error("defaultAgent keeps thinny, claude, zcode, hermes or acp.");
    }
    clean.defaultAgent = v;
  }
  if (patch.thinnyMcpServers !== undefined) clean.thinnyMcpServers = normalizeThinnyMcpServers(patch.thinnyMcpServers);
  if (patch.autoCompactPercent !== undefined) {
    const v = wholeInRange(patch.autoCompactPercent, 0, 90);
    if (v === null) throw new Error("autoCompactPercent is a whole number from 0 to 90.");
    clean.autoCompactPercent = v;
  }
  if (patch.turnIdleTimeoutMinutes !== undefined) {
    const v = wholeInRange(patch.turnIdleTimeoutMinutes, 0, 1440);
    if (v === null) throw new Error("turnIdleTimeoutMinutes is a whole number from 0 to 1440.");
    clean.turnIdleTimeoutMinutes = v;
  }
  for (const key of ["monthlyBudgetUsd", "taskCheckInUsd"] as const) {
    const value = patch[key];
    if (value === undefined) continue;
    if (value === null) {
      clean[key] = null;
      continue;
    }
    const v = wholeInRange(value, 0, 1000000);
    if (v === null) throw new Error("A budget is a whole number of dollars, or null.");
    clean[key] = v;
  }
  for (const key of ["assistantMemory", "projectMemory", "hooksEnabled", "autoRetryFailedTurns", "routineWakes"] as const) {
    if (patch[key] === undefined) continue;
    const v = asBool(patch[key]);
    if (v === null) throw new Error("That setting keeps true or false.");
    clean[key] = v;
  }
  if (Object.keys(clean).length === 0) throw new Error("Nothing to change: give at least one setting of the list.");
  return clean as Partial<ThinnySettings>;
}

/**
 * One call of the administration. The throws of the handlers come back as errors of the tool,
 * never as rejections of the socket call. The tools that ride on the executor of the assistant
 * (the schedules, the actions, the commands, the runs of the outside services) are answered by
 * the supervisor itself, not here.
 */
export async function handleThinnyAdminTool(
  ctx: ThinnyAdminContext,
  name: string,
  args: Record<string, unknown>,
): Promise<ThinnyToolReply> {
  try {
    switch (name) {
      // Projects and knowledge -------------------------------------------------------------
      case "thinny_list_projects": {
        const projects = ctx.db.listProjects().map((project) => ({
          id: project.id, name: project.name, path: project.path, defaultAgent: project.defaultAgent,
        }));
        return { ok: true, result: { projects } };
      }
      case "thinny_project_details": {
        const project = projectOf(ctx.db, textArg(args, "projectId"));
        return {
          ok: true,
          result: {
            id: project.id, name: project.name, path: project.path, defaultAgent: project.defaultAgent,
            gitBranch: project.gitBranch, productionBranch: project.productionBranch,
            instructions: project.instructions ?? "", businessLogic: project.businessLogic ?? "",
            dataSchema: project.dataSchema ?? "", actions: ctx.db.listProjectActions(project.id).length,
          },
        };
      }
      case "thinny_read_knowledge": {
        const project = projectOf(ctx.db, textArg(args, "projectId"));
        return {
          ok: true,
          result: {
            projectId: project.id,
            businessLogic: project.businessLogic ?? "",
            dataSchema: project.dataSchema ?? "",
            instructions: project.instructions ?? "",
          },
        };
      }
      case "thinny_save_knowledge": {
        const projectId = textArg(args, "projectId");
        projectOf(ctx.db, projectId);
        const kind = args.kind;
        if (kind !== "businessLogic" && kind !== "dataSchema") {
          throw new Error('kind must be "businessLogic" or "dataSchema".');
        }
        const text = textArg(args, "text");
        if (!text) throw new Error("An empty text writes nothing.");
        const updated = ctx.db.setProjectKnowledge(projectId, kind, text);
        return { ok: true, result: { projectId: updated?.id ?? null, kind, saved: true } };
      }

      // Memory -----------------------------------------------------------------------------
      case "thinny_save_memory": {
        const text = textArg(args, "text").slice(0, MEMORY_TEXT_MAX_CHARS);
        if (!text) throw new Error("An empty fact is kept by nothing.");
        const projectId = textArg(args, "projectId");
        if (projectId) projectOf(ctx.db, projectId);
        const fact = ctx.db.addAssistantFactItem({ text, projectId: projectId || null, source: "user" });
        return { ok: true, result: { id: fact?.id ?? null, text, projectId: projectId || null } };
      }
      case "thinny_save_memory_note": {
        const projectId = textArg(args, "projectId");
        projectOf(ctx.db, projectId);
        const text = textArg(args, "text").slice(0, MEMORY_TEXT_MAX_CHARS);
        if (!text) throw new Error("An empty note is kept by nothing.");
        const fact = ctx.db.addAssistantFactItem({ text, projectId, source: "user" });
        return { ok: true, result: { id: fact?.id ?? null, text, projectId } };
      }
      case "thinny_recall_memory": {
        const query = textArg(args, "query");
        if (!query) throw new Error("Give words to search for.");
        const projectId = textArg(args, "projectId");
        const facts = ctx.db
          .searchAssistantFacts(query, 24)
          .filter((fact) => (projectId ? fact.projectId === projectId : true))
          .map((fact) => ({ id: fact.id, text: fact.text, projectId: fact.projectId, area: fact.area, stage: fact.stage }));
        return { ok: true, result: { facts } };
      }
      case "thinny_forget_memory": {
        const id = textArg(args, "id");
        const forgotten = ctx.db.archiveAssistantFact(id, "forgotten by the built-in agent");
        if (!forgotten) throw new Error("No fact has this id. thinny_recall_memory gives the ids.");
        return { ok: true, result: { id, forgotten: true } };
      }

      // Settings, health, servers of MCP, outside services ----------------------------------
      case "thinny_get_settings": {
        const settings = ctx.db.getSettings();
        return { ok: true, result: settings };
      }
      case "thinny_set_settings": {
        const patch = args.patch;
        if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
          throw new Error("patch must be an object of settings names and values.");
        }
        const applied = ctx.db.saveSettingsPatch(checkedPatch(patch as Record<string, unknown>));
        return { ok: true, result: { applied: true, defaultAgent: applied.defaultAgent } };
      }
      case "thinny_daemon_health": {
        const sessions = ctx.db.listSessions({ activeOnly: true });
        const failed = sessions.filter((session) => session.status === "error");
        return {
          ok: true,
          result: {
            readiness: readReadiness(),
            agents: await ctx.agentMatrix(),
            defaultAgent: ctx.db.getSettings().defaultAgent,
            sessions: {
              total: sessions.length,
              running: sessions.filter((session) => session.status === "running").length,
              failedCount: failed.length,
              failedRecent: failed.slice(-5).map((session) => ({ id: session.id, title: session.title, agentType: session.agentType })),
            },
            uptimeSeconds: Math.round(process.uptime()),
          },
        };
      }
      case "thinny_list_mcp_servers": {
        const servers = ctx.db.getSettings().thinnyMcpServers;
        return { ok: true, result: { servers } };
      }
      case "thinny_save_mcp_server": {
        const serverName = textArg(args, "name");
        const command = textArg(args, "command");
        if (!/^[A-Za-z0-9._-]{1,64}$/.test(serverName)) {
          throw new Error("The name keeps letters, digits, dots, dashes, underscores. 64 at most.");
        }
        if (serverName === THINNY_MCP_RESERVED_NAME) {
          throw new Error("That name is kept for the server of Computer Use: choose another.");
        }
        if (commandReachesShell(command) || command.trim().length === 0 || command.length > 500) {
          throw new Error("The command is a program path or name, without a shell, without spaces.");
        }
        const argsIn = Array.isArray(args.args) ? args.args : [];
        const argsBad = argsIn.some((arg) => typeof arg !== "string" || arg.length > 500);
        if (argsBad || argsIn.length > 24) {
          throw new Error("The arguments are strings of 500 characters at most, 24 of them at most.");
        }
        const current = ctx.db.getSettings().thinnyMcpServers;
        const merged = normalizeThinnyMcpServers([
          ...current.filter((server) => server.name !== serverName),
          { name: serverName, command, args: argsIn as string[] },
        ]);
        if (!merged.some((server) => server.name === serverName)) {
          throw new Error("Eight servers of MCP ride with a turn at most.");
        }
        ctx.db.saveThinnyMcpServers(merged);
        return { ok: true, result: { servers: merged } };
      }
      case "thinny_delete_mcp_server": {
        const serverName = textArg(args, "name");
        const before = ctx.db.getSettings().thinnyMcpServers;
        const merged = before.filter((server) => server.name !== serverName);
        if (merged.length === before.length) {
          throw new Error("No server has this name. thinny_list_mcp_servers gives the names.");
        }
        ctx.db.saveThinnyMcpServers(merged);
        return { ok: true, result: { servers: merged } };
      }
      case "thinny_list_connectors": {
        const tools = ctx.connectorToolNames();
        return { ok: true, result: { tools } };
      }

      default:
        return { ok: false, error: "Unknown administration tool." };
    }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
