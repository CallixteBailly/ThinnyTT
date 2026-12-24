import { HOOK_EVENTS } from "@thinnytt/shared";
import type { ThinnyDatabase } from "./db";
import { commandDraft, hookDraft } from "./automations";

const text = { type: "string" };
const pins = { projectId: text, agentType: text, specialistId: text };
const schema = (properties: object, ...required: string[]) => ({ type: "object", properties, required });
const hook = schema({
  name: text, event: { ...text, enum: HOOK_EVENTS },
  conditions: schema({ projectId: text, agentType: text, summaryContains: text }),
  action: schema({ kind: { ...text, enum: ["notify", "note", "command", "order"] },
    text, command: text, order: text, target: { ...text, enum: ["same", "new"] }, ...pins }, "kind"),
}, "name", "event", "action");

export const AUTOMATION_SCHEMAS = [
  { name: "create_hook", description: "Save a note or notification rule. Propose order and local command rules.", input_schema: hook },
  { name: "create_command", description: "Propose a slash order template with {args} or {1} to {9}.",
    input_schema: schema({ name: text, description: text, template: text, project: text, ...pins }, "name", "template") },
  ...["hook", "command"].flatMap(kind => [
    { name: "list_" + kind + "s", description: "List custom " + kind + "s.", input_schema: schema({}) },
    { name: "delete_" + kind, description: "Propose removal by ID or exact name.", input_schema: schema({ [kind]: text }, kind) },
  ]),
];

function findByName<T extends { id: string; name: string }>(items: T[], key: unknown): T {
  const match = items.find(row => row.id === key);
  if (match) return match;
  const named = items.filter(row => row.name === key);
  if (named.length !== 1) throw new Error("Provide an existing, unambiguous name or ID");
  return named[0]!;
}

/** Proposals capture the normalized values, including the exact ID of a deletion. */
export function prepareAutomationTool(
  db: ThinnyDatabase, tool: string, args: Record<string, unknown>, unattendedAgents: readonly string[],
) {
  const store = db.automations;
  switch (tool) {
    case "list_commands":
      return { title: "Custom commands", run: () => store.commands() };
    case "list_hooks":
      return { title: "Hooks", run: () => store.hooks() };
    case "create_hook": {
      const row = hookDraft(db, args, "voice", undefined, unattendedAgents);
      const action = row.action;
      const title = `Save hook "${row.name}" on ${row.event}`;
      const what = action.kind === "order" || action.kind === "command"
        ? `${title} with ${JSON.stringify(row.conditions)} and ${JSON.stringify(action)}` : undefined;
      return { title, what, args: { ...row }, run: () => ({ hook: store.saveHook(row) }) };
    }
    case "create_command": {
      const row = commandDraft(db, args, "voice", undefined, unattendedAgents);
      const title = "Save /" + row.name;
      return { title, what: title + "\n" + row.template, args: { ...row },
        run: () => ({ command: store.saveCommand(row) }) };
    }
    case "delete_hook": {
      const row = findByName(store.hooks(), args.hook);
      const title = `Delete hook "${row.name}" on ${row.event}`;
      return { title, what: title, args: { hook: row.id }, run: () => ({ hook: store.deleteHook(row.id) }) };
    }
    case "delete_command": {
      const row = findByName(store.commands(), args.command);
      const title = "Delete /" + row.name;
      return { title, what: title, args: { command: row.id }, run: () => ({ command: store.deleteCommand(row.id) }) };
    }
    default:
      return null;
  }
}
