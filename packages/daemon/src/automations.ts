import {
  HOOK_EVENTS, type HookRecord, type HookAction, type HookConditions, type HookEventName,
  type AgentType, type CommandRecord,
} from "@thinnytt/shared";
import { BUILTIN_COMMAND_NAMES, normalizeCommandName } from "./commands";
import { commandProblem } from "./computer-use-command";
import type { ThinnyDatabase } from "./db";

export function objectInput(input: unknown): Record<string, unknown> {
  if (typeof input !== "object" || !input || Array.isArray(input)) throw new Error("Expected an object");
  return input as Record<string, unknown>;
}

function required(value: unknown, label: string, limit: number) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > limit) {
    throw new Error(`${label} must contain 1 to ${limit} characters`);
  }
  return value.trim();
}

function enabled(value: unknown) {
  if (value === undefined) return true;
  if (typeof value !== "boolean") throw new Error("Expected a boolean switch");
  return value;
}

function metadata(source: string, previous?: HookRecord | CommandRecord) {
  const now = new Date().toISOString();
  return {
    id: previous?.id ?? crypto.randomUUID(),
    createdFrom: previous?.createdFrom ?? source,
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
  };
}

/**
 * The agent an automation names, or null. An automation runs with nobody watching, so it takes
 * the agents a scheduled task may run: the same walk the schedules read from the orchestrator
 * (`agentTypeOrThrow` of schedule.ts, on `host.unattendedAgents()`), the built-in agent among
 * them. The list is never written here; an unknown name is refused.
 */
function automationAgent(value: unknown, unattendedAgents: readonly string[]): AgentType | null {
  if (value == null) return null;
  if (typeof value !== "string" || !unattendedAgents.includes(value)) throw new Error("Unknown agent type");
  return value as AgentType;
}

function scope(db: ThinnyDatabase, input: Record<string, unknown>, unattendedAgents: readonly string[]) {
  const projectId = input.projectId == null ? null : required(input.projectId, "Project", 200);
  if (projectId && !db.getProject(projectId)) throw new Error("Project not found");
  return { projectId, agentType: automationAgent(input.agentType, unattendedAgents) };
}

function pins(db: ThinnyDatabase, input: Record<string, unknown>, unattendedAgents: readonly string[]) {
  const specialistId = input.specialistId == null ? null : required(input.specialistId, "Specialist", 200);
  if (specialistId && !db.getSpecialist(specialistId)) throw new Error("Specialist not found");
  return { ...scope(db, input, unattendedAgents), specialistId };
}

function normalizeAction(db: ThinnyDatabase, value: unknown, unattendedAgents: readonly string[]): HookAction {
  const input = objectInput(value);
  switch (input.kind) {
    case "notify":
    case "note":
      return { kind: input.kind, text: required(input.text, "Text", 2000) };
    case "command": {
      const command = required(input.command, "Command", 400);
      const error = commandProblem(command);
      if (error) throw new Error(error);
      if (/\b(?:sudo|su|ssh|scp|curl|wget|publish|merge|push|deploy|payment|pay|stripe)\b/i.test(command)) {
        throw new Error("Publishing, merging, payments and remote operations are unavailable to hooks");
      }
      return { kind: "command", command };
    }
    case "order": {
      const target = input.target;
      if (target !== "same" && target !== "new") throw new Error("Choose the same session or a new one");
      return { kind: input.kind, target, order: required(input.order, "Order", 4000),
        ...(target === "new" && pins(db, input, unattendedAgents)) };
    }
    default:
      throw new Error("Choose a notification, a note, an order or a local command");
  }
}

export function hookDraft(
  db: ThinnyDatabase, value: unknown, source: string, previous: HookRecord | undefined, unattendedAgents: readonly string[],
): HookRecord {
  const input = { ...previous, ...objectInput(value) };
  const event = input.event as HookEventName;
  if (!HOOK_EVENTS.includes(event)) throw new Error("Unknown hook event");
  const filter = objectInput(input.conditions ?? {});
  const conditions: HookConditions = { ...scope(db, filter, unattendedAgents) };
  if (filter.summaryContains != null && typeof filter.summaryContains !== "string") {
    throw new Error("The summary filter must be text");
  }
  if (filter.summaryContains) conditions.summaryContains = filter.summaryContains.trim().slice(0, 200);
  return {
    ...metadata(source, previous), name: required(input.name, "Name", 80), enabled: enabled(input.enabled),
    event, conditions, action: normalizeAction(db, input.action, unattendedAgents),
    firedCount: previous?.firedCount ?? 0, lastFiredAt: previous?.lastFiredAt ?? null,
  };
}

export function commandDraft(
  db: ThinnyDatabase, value: unknown, source: string, previous: CommandRecord | undefined, unattendedAgents: readonly string[],
): CommandRecord {
  const input = { ...previous, ...objectInput(value) };
  const name = previous?.name ?? normalizeCommandName(required(input.name, "Name", 100));
  if (!name) throw new Error("Use up to 32 letters, numbers or dashes, starting with a letter");
  if (BUILTIN_COMMAND_NAMES.has(name)) throw new Error("Reserved commands: " + [...BUILTIN_COMMAND_NAMES].join(", "));
  if (!previous && db.automations.namedCommand(name)) throw new Error(`Command /${name} already exists`);
  return {
    ...metadata(source, previous), ...pins(db, input, unattendedAgents), name, enabled: enabled(input.enabled),
    description: typeof input.description === "string" ? input.description.trim().slice(0, 500) : "",
    template: required(input.template, "Template", 4000),
  };
}
