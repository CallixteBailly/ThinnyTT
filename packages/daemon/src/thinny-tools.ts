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
