import type { ComputerUseActionName, ComputerUseActionRequest } from "@thinnytt/shared";

export interface ComputerUseToolSchema {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

/**
 * The Computer Use tools, as Jarvis and the MCP server given to the agents both expose them.
 * A tool call ends in `ComputerUseService.executeAction`, which checks and clamps every field.
 */
export function computerUseToolSchemas(): ComputerUseToolSchema[] {
  return [
    {
      name: "computer_status",
      description: "Check macOS Accessibility and Screen Recording permissions for Computer Use.",
      input_schema: { type: "object", properties: {} },
    },
    {
      name: "computer_list_apps",
      description: "List running macOS applications.",
      input_schema: { type: "object", properties: {} },
    },
    {
      name: "computer_list_windows",
      description: "List visible macOS windows, optionally filtered by app name.",
      input_schema: {
        type: "object",
        properties: { app: { type: "string" }, pid: { type: "number" } },
      },
    },
    {
      name: "computer_read_ui",
      description: "Read the macOS Accessibility UI tree of an application window.",
      input_schema: {
        type: "object",
        properties: {
          app: { type: "string" },
          pid: { type: "number" },
          maxDepth: { type: "number" },
          maxNodes: { type: "number" },
        },
      },
    },
    {
      name: "computer_screenshot",
      description:
        "Capture a screenshot of the display or of a specific windowId. Returns the PNG file path with its size: read that file as an image to see it.",
      input_schema: {
        type: "object",
        properties: { windowId: { type: "number" } },
      },
    },
    {
      name: "computer_open_url",
      description: "Fast direct navigation: open an http/https URL directly in the user's browser (defaults to Google Chrome) in ~60ms.",
      input_schema: {
        type: "object",
        properties: {
          url: { type: "string" },
          app: { type: "string" },
        },
        required: ["url"],
      },
    },
    {
      name: "computer_find_elements",
      description: "Fast AX search returning only interactive UI elements (buttons, inputs, links, comboboxes) with exact center coordinates (cx, cy). Prefer this over computer_read_ui.",
      input_schema: {
        type: "object",
        properties: {
          app: { type: "string" },
          query: { type: "string" },
          role: { type: "string" },
          maxNodes: { type: "number" },
        },
      },
    },
    {
      name: "computer_click_element",
      description: "Find and click an interactive UI element by label/text/role in one fast native call (~50ms).",
      input_schema: {
        type: "object",
        properties: {
          app: { type: "string" },
          query: { type: "string" },
          role: { type: "string" },
          index: { type: "number" },
        },
        required: ["query"],
      },
    },
    {
      name: "computer_batch",
      description: "Execute a sequence of Computer Use actions (open_url, wait, click_element, click, type, key, scroll) in one fast call with live progress streamed to ThinnyTT.",
      input_schema: {
        type: "object",
        properties: {
          steps: {
            type: "array",
            items: { type: "object" },
          },
          defaultDelayMs: { type: "number" },
          stopOnError: { type: "boolean" },
        },
        required: ["steps"],
      },
    },
    {
      name: "computer_open_app",
      description: "Open or activate a macOS application by name or bundle ID.",
      input_schema: {
        type: "object",
        properties: { app: { type: "string" } },
        required: ["app"],
      },
    },
    {
      name: "computer_click",
      description: "Click at screen coordinates (x, y).",
      input_schema: {
        type: "object",
        properties: {
          x: { type: "number" },
          y: { type: "number" },
          button: { type: "string", enum: ["left", "right"] },
          clicks: { type: "number" },
        },
        required: ["x", "y"],
      },
    },
    {
      name: "computer_type",
      description: "Type text into the focused macOS application. Optionally clear existing text or press Enter after.",
      input_schema: {
        type: "object",
        properties: {
          text: { type: "string" },
          clear: { type: "boolean" },
          pressEnter: { type: "boolean" },
        },
        required: ["text"],
      },
    },
    {
      name: "computer_key",
      description: "Press a key or keyboard shortcut (e.g. cmd+c, return, escape).",
      input_schema: {
        type: "object",
        properties: { combo: { type: "string" } },
        required: ["combo"],
      },
    },
    {
      name: "computer_scroll",
      description: "Scroll at optional screen coordinates (x, y) by lines dy/dx.",
      input_schema: {
        type: "object",
        properties: {
          x: { type: "number" },
          y: { type: "number" },
          dy: { type: "number" },
          dx: { type: "number" },
        },
      },
    },
  ];
}

/** The action each single-action tool stands for. */
const TOOL_ACTIONS: Record<string, ComputerUseActionName> = {
  computer_status: "status",
  computer_list_apps: "list_apps",
  computer_list_windows: "list_windows",
  computer_read_ui: "ax_tree",
  computer_find_elements: "find_elements",
  computer_click_element: "click_element",
  computer_screenshot: "screenshot",
  computer_open_app: "open_app",
  computer_open_url: "open_url",
  computer_click: "click",
  computer_type: "type",
  computer_key: "key",
  computer_scroll: "scroll",
};

// The actions a tool call may ask for. Asking macOS for its permissions is not one of them: it
// opens system dialogs, and only the user asks for that.
const CALLABLE_ACTIONS = new Set<ComputerUseActionName>([
  "status",
  "list_apps",
  "list_windows",
  "ax_tree",
  "find_elements",
  "click_element",
  "screenshot",
  "open_app",
  "open_url",
  "click",
  "move",
  "scroll",
  "type",
  "key",
  "wait",
]);

export function isComputerUseTool(toolName: string): boolean {
  return Object.hasOwn(TOOL_ACTIONS, toolName) || toolName === "computer_batch";
}

function optionalText(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/**
 * The request of one Computer Use action from unchecked fields. A field of the wrong type is
 * dropped and an action a tool call may not ask for is refused as a whole, so only what the
 * service accepts goes through.
 */
export function computerUseActionRequest(input: unknown): ComputerUseActionRequest | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const record = input as Record<string, unknown>;
  // A step of a batch may name the bare action ("open_url") or the tool ("computer_open_url").
  const asked = optionalText(record.action);
  const action = asked && Object.hasOwn(TOOL_ACTIONS, asked) ? TOOL_ACTIONS[asked] : asked;
  if (!action || !CALLABLE_ACTIONS.has(action as ComputerUseActionName)) return null;
  return {
    action: action as ComputerUseActionName,
    app: optionalText(record.app),
    pid: optionalNumber(record.pid),
    windowId: optionalNumber(record.windowId),
    url: optionalText(record.url),
    query: optionalText(record.query),
    role: optionalText(record.role),
    index: optionalNumber(record.index),
    x: optionalNumber(record.x),
    y: optionalNumber(record.y),
    button: record.button === "right" ? "right" : "left",
    clicks: optionalNumber(record.clicks),
    dx: optionalNumber(record.dx),
    dy: optionalNumber(record.dy),
    text: optionalText(record.text),
    clear: record.clear === true,
    pressEnter: record.pressEnter === true,
    combo: optionalText(record.combo),
    delayMs: optionalNumber(record.delayMs),
    maxDepth: optionalNumber(record.maxDepth),
    maxNodes: optionalNumber(record.maxNodes),
  };
}

function recordOf(args: unknown): Record<string, unknown> {
  return args && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
}

/** The request behind a Computer Use tool call, or null when the tool is not one of them. */
export function computerRequestFromTool(toolName: string, args: unknown): ComputerUseActionRequest | null {
  const action = Object.hasOwn(TOOL_ACTIONS, toolName) ? TOOL_ACTIONS[toolName] : undefined;
  if (!action) return null;
  return computerUseActionRequest({ ...recordOf(args), action });
}

/** The batch behind a `computer_batch` call. A step that is not a valid action is left out. */
export function computerBatchFromTool(args: unknown): { steps: ComputerUseActionRequest[]; stopOnError: boolean; defaultDelayMs?: number } {
  const record = recordOf(args);
  const rawSteps = Array.isArray(record.steps) ? record.steps : [];
  const steps: ComputerUseActionRequest[] = [];
  for (const raw of rawSteps) {
    const step = computerUseActionRequest(raw);
    if (step) steps.push(step);
  }
  return {
    steps,
    stopOnError: record.stopOnError !== false,
    defaultDelayMs: optionalNumber(record.defaultDelayMs),
  };
}
