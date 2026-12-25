import type {
  ComputerUseActionName,
  ComputerUseActionRequest,
  ComputerUseGuideInk,
  ComputerUseRect,
} from "@thinnytt/shared";

export interface ComputerUseToolSchema {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

/**
 * The Computer Use tools, as the assistant and the MCP server given to the agents both expose them.
 * A tool call ends in `ComputerUseService.executeAction`, which checks and clamps every field.
 * `vision` false for a model that cannot read an image (the assistant): the screenshot then says
 * what it is worth to it, instead of telling it to look at a file it will never see.
 */
export function computerUseToolSchemas(options: { vision?: boolean; command?: boolean } = {}): ComputerUseToolSchema[] {
  const seesImages = options.vision !== false;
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
      description: seesImages
        ? "Capture a screenshot of the display or of a specific windowId. Returns the PNG file path with its size: read that file as an image to see it."
        : "Save a screenshot of the display as a PNG file, for the user to open. You cannot see images, so this tells you nothing: to read what is on screen use computer_read_ui.",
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
      description:
        "Find and click an interactive UI element by label/text/role in one fast native call (~50ms). " +
        "The press goes through Accessibility first; pass press \"mouse\" for a real click when a press did nothing.",
      input_schema: {
        type: "object",
        properties: {
          app: { type: "string" },
          query: { type: "string" },
          role: { type: "string" },
          index: { type: "number" },
          press: { type: "string", enum: ["auto", "mouse"], description: "auto presses through Accessibility first (the default); mouse clicks with the pointer." },
        },
        required: ["query"],
      },
    },
    {
      name: "computer_guide",
      description:
        "Shows where a thing is on the screen with a mark, without acting: a point, a circle, a highlight, " +
        "an arrow or a label. Use it to guide the owner instead of clicking. ink \"clear\" erases every mark.",
      input_schema: {
        type: "object",
        properties: {
          ink: { type: "string", enum: ["point", "circle", "highlight", "arrow", "label", "clear"] },
          rect: {
            type: "object",
            description: "The rect the mark frames, in points of the screen (top-left origin).",
            properties: {
              x: { type: "number" },
              y: { type: "number" },
              width: { type: "number" },
              height: { type: "number" },
            },
            required: ["x", "y", "width", "height"],
          },
          x: { type: "number", description: "The point of a mark ink point, or the tip of an arrow." },
          y: { type: "number" },
          fromX: { type: "number", description: "Where the tail of an arrow starts." },
          fromY: { type: "number" },
          caption: { type: "string", description: "The words of a label, 60 characters at most." },
        },
        required: ["ink"],
      },
    },
    {
      name: "computer_batch",
      description:
        "Execute a sequence of Computer Use actions in one fast call with live progress streamed to ThinnyTT. " +
        "Each step names its \"action\" and carries the fields of that action.",
      input_schema: {
        type: "object",
        properties: {
          steps: {
            type: "array",
            description:
              'Each step is an object with "action" and the fields of that action: open_app (app), open_url (url, app), ' +
              "wait (delayMs), click_element (query, role, index, app), click (x, y, button, clicks), move (x, y), " +
              'type (text, pressEnter, clear), key (combo, as "return" or "cmd+c"), scroll (x, y, dx, dy). ' +
              'Example: [{"action":"type","text":"ls -la","pressEnter":true},{"action":"wait","delayMs":800},{"action":"key","combo":"return"}]',
            items: {
              type: "object",
              properties: {
                action: {
                  type: "string",
                  enum: [
                    "open_app",
                    "open_url",
                    "wait",
                    "click_element",
                    "click",
                    "move",
                    "type",
                    "key",
                    "scroll",
                    "guide",
                  ],
                },
                app: { type: "string" },
                url: { type: "string" },
                query: { type: "string" },
                role: { type: "string" },
                index: { type: "number" },
                x: { type: "number" },
                y: { type: "number" },
                button: { type: "string", enum: ["left", "right"] },
                clicks: { type: "number" },
                text: { type: "string" },
                clear: { type: "boolean" },
                pressEnter: { type: "boolean" },
                combo: { type: "string" },
                dx: { type: "number" },
                dy: { type: "number" },
                delayMs: { type: "number" },
                ink: { type: "string", enum: ["point", "circle", "highlight", "arrow", "label", "clear"] },
                rect: {
                  type: "object",
                  properties: {
                    x: { type: "number" },
                    y: { type: "number" },
                    width: { type: "number" },
                    height: { type: "number" },
                  },
                  required: ["x", "y", "width", "height"],
                },
                fromX: { type: "number" },
                fromY: { type: "number" },
                caption: { type: "string" },
                press: { type: "string", enum: ["auto", "mouse"] },
              },
              required: ["action"],
            },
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
    // The assistant has no shell of its own: this is how it knows what a command printed. The
    // agents have one, so the tool is lent only when asked for.
    ...(options.command
      ? [
          {
            name: "computer_run_command",
            description:
              "Run a shell command in the Terminal, in front of the user, and return what it printed. " +
              "Use this instead of typing in the Terminal yourself whenever the answer is in what a command prints " +
              "(sizes, listings, versions, the result of a script). One line only, and nothing interactive " +
              "(no editor, no password prompt). When the command has not ended when the wait runs out, " +
              "the result says that it runs still.",
            input_schema: {
              type: "object",
              properties: {
                command: { type: "string", description: "The command, on one line (400 characters at most)." },
                app: { type: "string", description: "The terminal application that runs it (Terminal by default)." },
                waitMs: {
                  type: "number",
                  description: "How long to wait for its end, in milliseconds (60000 by default, 300000 at most).",
                },
              },
              required: ["command"],
            },
          },
        ]
      : []),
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
  computer_guide: "guide",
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
  "guide",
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
  return Object.hasOwn(TOOL_ACTIONS, toolName) || toolName === "computer_batch" || toolName === "computer_run_command";
}

function optionalText(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** The combo a key asks for: a string, or tokens given as a list. */
function comboOf(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    const tokens = value.filter((token): token is string => typeof token === "string" && token.trim().length > 0);
    return tokens.length > 0 ? tokens.join("+") : undefined;
  }
  return undefined;
}

const GUIDE_INKS = new Set(["point", "circle", "highlight", "arrow", "label", "clear"]);

/** The mark a guide action asks for: anything else is dropped. */
function guideInkOf(value: unknown): ComputerUseGuideInk | undefined {
  return typeof value === "string" && GUIDE_INKS.has(value) ? (value as ComputerUseGuideInk) : undefined;
}

/** The rect of a guide mark: four finite numbers, or nothing. */
function rectOf(value: unknown): ComputerUseRect | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const num = (key: string) => {
    const raw = record[key];
    return typeof raw === "number" && Number.isFinite(raw) ? raw : undefined;
  };
  const x = num("x");
  const y = num("y");
  const width = num("width");
  const height = num("height");
  return x !== undefined && y !== undefined && width !== undefined && height !== undefined
    ? { x, y, width, height }
    : undefined;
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
    // The key comes under whatever name the model gave it: a combo left empty pressed nothing.
    combo:
      comboOf(record.combo) ?? comboOf(record.key) ?? comboOf(record.keys) ?? comboOf(record.shortcut),
    delayMs: optionalNumber(record.delayMs),
    maxDepth: optionalNumber(record.maxDepth),
    maxNodes: optionalNumber(record.maxNodes),
    // The fields of a guide action (D12), and the press of a click by element (D18).
    ink: guideInkOf(record.ink),
    rect: rectOf(record.rect),
    fromX: optionalNumber(record.fromX),
    fromY: optionalNumber(record.fromY),
    caption: optionalText(record.caption),
    press: record.press === "mouse" ? "mouse" : record.press === "auto" ? "auto" : undefined,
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

/**
 * The batch behind a `computer_batch` call. A step that is not a valid action is left out, and
 * said in `dropped` with the fields it came with: before 2026-12-18 a model that sent its steps
 * in another shape only read "Batch steps array is empty", three times in a row.
 */
export function computerBatchFromTool(args: unknown): {
  steps: ComputerUseActionRequest[];
  dropped: string[];
  stopOnError: boolean;
  defaultDelayMs?: number;
} {
  const record = recordOf(args);
  const rawSteps = Array.isArray(record.steps) ? record.steps : [];
  const steps: ComputerUseActionRequest[] = [];
  const dropped: string[] = [];
  for (const raw of rawSteps) {
    const step = computerUseActionRequest(raw);
    if (step) {
      steps.push(step);
      continue;
    }
    const record = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
    if (!record) dropped.push("a step that is not an object");
    else if (typeof record.action === "string" && record.action.trim()) {
      dropped.push(`a step with an unknown action "${record.action.trim().slice(0, 40)}"`);
    } else {
      const fields = Object.keys(record).join(", ");
      dropped.push(fields ? `a step without "action" (fields: ${fields})` : 'a step without "action"');
    }
  }
  return {
    steps,
    dropped,
    stopOnError: record.stopOnError !== false,
    defaultDelayMs: optionalNumber(record.defaultDelayMs),
  };
}
