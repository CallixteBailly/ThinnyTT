const text = { type: "string" } as const;
const texts = { type: "array", items: text } as const;
const number = { type: "number" } as const;

export const SKILL_AUTHOR_SCHEMA = {
  type: "object",
  properties: { name: text, description: text, body: text },
  required: ["name", "body"],
};

export const SUBAGENT_AUTHOR_SCHEMA = {
  type: "object",
  properties: { name: text, description: text, instructions: text, tools: texts, model: text, skills: texts },
  required: ["name"],
};

export const THINNY_TOOL_SCHEMAS = [
  {
    name: "thinny_save_skill",
    description: "Save a skill in the ThinnyTT skill store.",
    inputSchema: SKILL_AUTHOR_SCHEMA,
  },
  {
    name: "thinny_save_subagent",
    description: "Save a subagent definition in ThinnyTT.",
    inputSchema: SUBAGENT_AUTHOR_SCHEMA,
  },
  {
    name: "thinny_install_skill",
    description: "Ask the owner to approve installation of a marketplace skill or plugin.",
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["skill", "plugin"] },
        marketplace: text,
        source: text,
        name: text,
        pathInRepo: text,
        targets: texts,
      },
      required: ["kind", "source", "name"],
    },
  },
  {
    name: "thinny_save_command",
    description: "Save a reusable slash command template in ThinnyTT.",
    inputSchema: {
      type: "object",
      properties: { name: text, description: text, template: text },
      required: ["name", "template"],
    },
  },
];

export const THINNY_TOOL_NAMES: ReadonlySet<string> = new Set(THINNY_TOOL_SCHEMAS.map((tool) => tool.name));

/**
 * The administration of the daemon, carried by its channel to the built-in agent alone: memory,
 * knowledge, projects, scheduled tasks, actions, settings, servers of MCP and the outside
 * services. Every one runs through the handlers of the supervisor, so the rules of the owner, the
 * guard of repeated calls and the cards of proposal apply as they do for the assistant. A tool
 * that proposes (a schedule, a deletion) creates nothing until `thinny_confirm_action` runs on a
 * proposal the owner has seen.
 */
export const THINNY_ADMIN_TOOL_SCHEMAS = [
  {
    name: "thinny_list_projects",
    description: "List the projects ThinnyTT knows: id, name, path, default agent.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "thinny_project_details",
    description: "Read one project whole: path, branch, instructions, knowledge, default agent.",
    inputSchema: { type: "object", properties: { projectId: text }, required: ["projectId"] },
  },
  {
    name: "thinny_read_knowledge",
    description: "Read what a project does (its business logic) and its data schema.",
    inputSchema: { type: "object", properties: { projectId: text }, required: ["projectId"] },
  },
  {
    name: "thinny_save_knowledge",
    description: "Write what a project does (kind businessLogic) or its schema (kind dataSchema).",
    inputSchema: {
      type: "object",
      properties: { projectId: text, kind: { type: "string", enum: ["businessLogic", "dataSchema"] }, text: text },
      required: ["projectId", "kind", "text"],
    },
  },
  {
    name: "thinny_save_memory",
    description: "Keep one durable fact in the memory of ThinnyTT (never ages out, source: the agent).",
    inputSchema: { type: "object", properties: { text: text, projectId: { type: "string", description: "Left out for a fact about the owner." } }, required: ["text"] },
  },
  {
    name: "thinny_recall_memory",
    description: "Search the durable memory of ThinnyTT for facts matching words.",
    inputSchema: { type: "object", properties: { query: text, projectId: { type: "string", description: "Left out to search the facts of the owner and of every project." } }, required: ["query"] },
  },
  {
    name: "thinny_forget_memory",
    description: "Archive one fact of the memory by id (thinny_recall_memory gives the ids).",
    inputSchema: { type: "object", properties: { id: text }, required: ["id"] },
  },
  {
    name: "thinny_save_memory_note",
    description: "Keep one note in the memory of a project (the notes the console shows on the project).",
    inputSchema: { type: "object", properties: { projectId: text, text: text }, required: ["projectId", "text"] },
  },
  {
    name: "thinny_list_schedules",
    description: "List the scheduled tasks: id, title, agent, timing, enabled, last run.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "thinny_create_schedule",
    description:
      "Propose a scheduled task. Nothing is created until the owner agrees: it lands as a proposal " +
      "in the console, and thinny_confirm_action runs it after. Timing kinds: once with at (ISO), " +
      "every with everyMinutes, daily with time (HH:mm), weekly with weekdays (1 Monday) and time.",
    inputSchema: {
      type: "object",
      properties: {
        title: text,
        prompt: text,
        timing: { type: "object", description: "When the task runs, in one of the four kinds." },
        agentType: { type: "string", enum: ["thinny", "claude", "zcode", "hermes", "acp"] },
        project: { type: "string", description: "Name of a known project." },
        target: { type: "string", enum: ["reuse", "new"] },
      },
      required: ["prompt", "timing"],
    },
  },
  {
    name: "thinny_set_schedule_enabled",
    description: "Pause (enabled false) or resume (enabled true) a scheduled task, by id or exact title.",
    inputSchema: { type: "object", properties: { id: text, enabled: { type: "boolean" } }, required: ["id", "enabled"] },
  },
  {
    name: "thinny_delete_schedule",
    description: "Propose to delete a scheduled task: it lands as a proposal, thinny_confirm_action runs it after.",
    inputSchema: { type: "object", properties: { id: text }, required: ["id"] },
  },
  {
    name: "thinny_confirm_action",
    description: "Run a proposal of this conversation the owner has agreed to (a schedule, a deletion).",
    inputSchema: { type: "object", properties: { id: { type: "string", description: "The id the proposal carries." } }, required: ["id"] },
  },
  {
    name: "thinny_list_actions",
    description: "List the actions of a project: id, title, status, stage, branch.",
    inputSchema: { type: "object", properties: { project: text }, required: ["project"] },
  },
  {
    name: "thinny_create_action",
    description: "Write an action to do later on the board of a project. Nothing is launched by it.",
    inputSchema: {
      type: "object",
      properties: { project: text, title: text, details: text, stage: { type: "string", enum: ["plan", "implementation", "tests", "review", "docs"] }, branch: text },
      required: ["project", "title"],
    },
  },
  {
    name: "thinny_get_settings",
    description: "Read the settings of ThinnyTT (the ones the console keeps, without a secret).",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "thinny_set_settings",
    description:
      "Change a few settings of ThinnyTT at once: agentApprovals (full: the agents are asked nothing; ask: a card waits for the owner), thinnyModel, thinnyMcpServers, " +
      "defaultAgent, autoCompactPercent, turnIdleTimeoutMinutes, assistantMemory, projectMemory, " +
      "hooksEnabled, autoRetryFailedTurns, routineWakes, monthlyBudgetUsd, taskCheckInUsd, standingInstruction, writingStyle. " +
      "Anything else is refused. They apply at once, as the console does.",
    inputSchema: { type: "object", properties: { patch: { type: "object" } }, required: ["patch"] },
  },
  {
    name: "thinny_daemon_health",
    description:
      "Read how ThinnyTT itself is: the eight checks of readiness, what each agent answers, the " +
      "sessions running and the ones that failed last, and the version of the bundle in service.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "thinny_list_mcp_servers",
    description: "List the servers of MCP the built-in agent carries on its turns.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "thinny_save_mcp_server",
    description:
      "Add a server of MCP (a program and its arguments) to every turn of the built-in agent, as " +
      "the servers of docs or search a CLI carries: name without spaces, command without shell " +
      "characters, at most eight servers. It rides with the next turn.",
    inputSchema: { type: "object", properties: { name: text, command: text, args: texts }, required: ["name", "command"] },
  },
  {
    name: "thinny_delete_mcp_server",
    description: "Remove one server of MCP of the built-in agent, by name.",
    inputSchema: { type: "object", properties: { name: text }, required: ["name"] },
  },
  {
    name: "thinny_list_connectors",
    description: "List the outside services configured (Linear, Notion, n8n, OpenConnector...) and the tools they lend now.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "thinny_run_connector",
    description: "Run one tool of an outside service (tool, params). A write asks the owner first, as for the assistant.",
    inputSchema: { type: "object", properties: { tool: text, params: { type: "object" } }, required: ["tool"] },
  },
  {
    name: "thinny_list_commands",
    description: "List the reusable orders (the slash commands) saved in ThinnyTT.",
    inputSchema: { type: "object", properties: {} },
  },
];

export const THINNY_CHANNEL_TOOL_NAMES: ReadonlySet<string> = new Set(
  [...THINNY_TOOL_SCHEMAS, ...THINNY_ADMIN_TOOL_SCHEMAS].map((tool) => tool.name),
);

export const ASSISTANT_AUTHOR_SCHEMAS = [
  {
    name: "save_skill",
    description: "Write a skill that can brief future orders.",
    input_schema: SKILL_AUTHOR_SCHEMA,
  },
  {
    name: "promote_learned_skill",
    description: "Copy a learned skill into the ThinnyTT skill store.",
    input_schema: { type: "object", properties: { name: text }, required: ["name"] },
  },
  {
    name: "create_subagent",
    description: "Save a subagent definition for delegation and Claude Code sessions.",
    input_schema: SUBAGENT_AUTHOR_SCHEMA,
  },
  {
    name: "set_goal",
    description: "Give a session an objective it keeps working on, with caps and an optional verifier.",
    input_schema: {
      type: "object",
      properties: {
        sessionId: text,
        objective: text,
        verifyCommand: { type: "string", description: "A command in the session folder whose zero exit status ends the loop." },
        maxRounds: number,
        maxCostUsd: number,
        maxMinutes: number,
      },
      required: ["sessionId", "objective"],
    },
  },
];
