import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  afterLine,
  capOutput,
  commandEnd,
  commandLine,
  commandProblem,
  freshText,
  textOfTree,
} from "./computer-use-command";
import type {
  ComputerUseActionName,
  ComputerUseActionRequest,
  ComputerUseActionResult,
  ComputerUseBatchRequest,
  ComputerUseBatchResult,
  ComputerUseStatus,
  ComputerUseStepEvent,
} from "@thinnytt/shared";

export type ComputerUseRunner = (args: string[]) => Promise<{ exitCode: number; stdout: string; stderr: string }>;

/** A command to run in a terminal. */
export interface ComputerUseCommandRequest {
  /** The command, on one line. */
  command: string;
  /** The terminal application that runs it (Terminal when not given). */
  app?: string;
  /** How long to wait for its end, in milliseconds: 60 000 by default, 300 000 at most. */
  waitMs?: number;
}

/** How a command run in a terminal went. */
export interface ComputerUseCommandResult {
  ok: boolean;
  /** What the command printed: from its line to the mark of its end, or so far. */
  output: string;
  truncated: boolean;
  totalChars: number;
  /** The status the shell gave the command, when its end was read. */
  exitCode: number | null;
  /** True when the command had not ended when the wait ran out. */
  stillRunning: boolean;
  /** The line typed in the terminal, the closing echo included. */
  typed: string;
  durationMs: number;
  error?: string;
}

/** How often the text of the terminal is read while a command runs. */
const COMMAND_POLL_MS = 400;

const MUTATING_ACTIONS = new Set<ComputerUseActionName>([
  "open_app",
  "open_url",
  "click",
  "click_element",
  "move",
  "scroll",
  "type",
  "key",
]);

const ALLOWED_SUBCOMMANDS = new Set<string>([
  "status",
  "request-permissions",
  "apps",
  "windows",
  "ax-tree",
  "find-elements",
  "click-element",
  "screenshot",
  "open-app",
  "open-url",
  "click",
  "move",
  "scroll",
  "type",
  "key",
]);

export function resolveCuaHelperPath(): string | null {
  const candidates = [
    join(dirname(process.execPath), "thinny-cua"),
    join(dirname(process.execPath), "..", "Resources", "thinny-cua"),
    resolve(process.cwd(), "dist", "thinny-cua"),
    resolve(import.meta.dir, "..", "..", "..", "dist", "thinny-cua"),
  ];
  for (const candidate of candidates) {
    if (basename(candidate) === "thinny-cua" && existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function sanitizeShortArg(raw: string, maxLen = 200): string {
  return raw.replace(/\0/g, "").trim().slice(0, maxLen);
}

function validateNavigationUrl(raw: string): string {
  const trimmed = raw.replace(/\0/g, "").trim();
  if (!trimmed || trimmed.length > 2048) {
    throw new Error("URL is required");
  }
  const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error("Invalid URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http and https URLs are allowed");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Credentials in URL are not allowed");
  }
  return parsed.toString();
}

function describeAction(req: ComputerUseActionRequest): { label: string; detail?: string } {
  if (req.label && req.label.trim().length > 0) {
    return { label: sanitizeShortArg(req.label, 120) };
  }
  switch (req.action) {
    case "open_app":
      return { label: `Ouverture ${req.app ?? "application"}` };
    case "open_url": {
      const raw = req.url ?? "";
      try {
        const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
        return { label: `Navigation ${u.hostname}`, detail: u.toString() };
      } catch {
        return { label: `Navigation ${raw.slice(0, 48)}` };
      }
    }
    case "click_element":
      return {
        label: `Clic "${(req.query ?? req.role ?? "element").slice(0, 48)}"`,
        detail: req.app ? `App: ${req.app}` : undefined,
      };
    case "find_elements":
      return {
        label: req.query ? `Recherche UI "${req.query.slice(0, 40)}"` : "Inspection UI",
        detail: req.app ? `App: ${req.app}` : undefined,
      };
    case "click":
      return { label: `Clic (${Math.round(req.x ?? 0)}, ${Math.round(req.y ?? 0)})` };
    case "move":
      return { label: `Curseur (${Math.round(req.x ?? 0)}, ${Math.round(req.y ?? 0)})` };
    case "type": {
      const snippet = (req.text ?? "").slice(0, 36);
      return { label: `Saisie "${snippet}${(req.text?.length ?? 0) > 36 ? "..." : ""}"` };
    }
    case "key":
      return { label: `Touche ${req.combo ?? ""}` };
    case "scroll":
      return { label: `Defilement (${req.dx ?? 0}, ${req.dy ?? -3})` };
    case "wait":
      return { label: `Pause ${Math.max(0, Math.min(10_000, Math.round(req.delayMs ?? 300)))} ms` };
    case "screenshot":
      return { label: "Capture d'ecran" };
    case "list_apps":
      return { label: "Liste des applications" };
    case "list_windows":
      return { label: `Fenetres${req.app ? ` (${req.app})` : ""}` };
    case "ax_tree":
      return { label: `Arbre UI${req.app ? ` (${req.app})` : ""}` };
    case "status":
      return { label: "Statut Computer Use" };
    case "request_permissions":
      return { label: "Demande de permissions macOS" };
    default:
      return { label: String(req.action) };
  }
}

function summarizeResult(action: ComputerUseActionName, data: Record<string, unknown>): string | undefined {
  switch (action) {
    case "open_app":
      return data.name ? `${String(data.name)} actif` : undefined;
    case "open_url":
      return data.app ? `Ouvert dans ${String(data.app)}` : undefined;
    case "click_element": {
      const matched = data.matched as Record<string, unknown> | undefined;
      const title = matched?.title ? String(matched.title) : "";
      const x = typeof data.x === "number" ? data.x : null;
      const y = typeof data.y === "number" ? data.y : null;
      return [title, x !== null && y !== null ? `(${x}, ${y})` : ""].filter(Boolean).join(" ");
    }
    case "find_elements":
      return `${Number(data.count ?? 0)} element(s)`;
    case "list_apps": {
      const apps = Array.isArray(data.apps) ? data.apps.length : 0;
      return `${apps} app(s)`;
    }
    case "list_windows": {
      const wins = Array.isArray(data.windows) ? data.windows.length : 0;
      return `${wins} fenetre(s)`;
    }
    case "type":
      return `${Number(data.length ?? 0)} car.`;
    case "key":
      return data.combo ? String(data.combo) : undefined;
    default:
      return undefined;
  }
}

function execHelperFile(
  binaryPath: string,
  argv: string[],
  timeoutMs = 15_000,
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  return new Promise((resolvePromise) => {
    execFile(
      binaryPath,
      argv,
      { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        const exitCode =
          error && typeof (error as { code?: unknown }).code === "number"
            ? Number((error as { code?: number }).code)
            : error
              ? 1
              : 0;
        resolvePromise({
          exitCode,
          stdout: typeof stdout === "string" ? stdout : String(stdout ?? ""),
          stderr: typeof stderr === "string" ? stderr : String(stderr ?? ""),
        });
      },
    );
  });
}

export class ComputerUseService {
  private readonly getHelperPath: () => string | null;
  private readonly getConfig: () => { enabled: boolean; requireApproval: boolean };
  private readonly customRunner?: ComputerUseRunner;
  private stepListeners = new Set<(event: ComputerUseStepEvent) => void>();

  constructor(options: {
    getConfig: () => { enabled: boolean; requireApproval: boolean };
    getHelperPath?: () => string | null;
    runner?: ComputerUseRunner;
    onStep?: (event: ComputerUseStepEvent) => void;
  }) {
    this.getConfig = options.getConfig;
    this.getHelperPath = options.getHelperPath ?? resolveCuaHelperPath;
    this.customRunner = options.runner;
    if (options.onStep) {
      this.stepListeners.add(options.onStep);
    }
  }

  public onStep(listener: (event: ComputerUseStepEvent) => void): () => void {
    this.stepListeners.add(listener);
    return () => {
      this.stepListeners.delete(listener);
    };
  }

  private emitStep(event: ComputerUseStepEvent): void {
    for (const listener of this.stepListeners) {
      try {
        listener(event);
      } catch {
        // Isolate listener failures
      }
    }
  }

  public isMutatingAction(action: ComputerUseActionName): boolean {
    return MUTATING_ACTIONS.has(action);
  }

  private async runHelper(subcommand: string, extraArgs: string[] = []): Promise<Record<string, unknown>> {
    if (!ALLOWED_SUBCOMMANDS.has(subcommand)) {
      return { ok: false, error: `Unsupported subcommand: ${subcommand}` };
    }
    const argv = [subcommand, ...extraArgs];

    if (this.customRunner) {
      const res = await this.customRunner(argv);
      const parsed = this.parseJson(res.stdout);
      if (parsed) return parsed;
      return { ok: false, error: res.stderr.trim() || `Helper exited with code ${res.exitCode}` };
    }

    const helper = this.getHelperPath();
    if (!helper || basename(helper) !== "thinny-cua" || !existsSync(helper)) {
      return { ok: false, error: "Native helper thinny-cua not found" };
    }

    const res = await execHelperFile(helper, argv, 15_000);
    const parsed = this.parseJson(res.stdout);
    if (parsed) return parsed;
    return {
      ok: false,
      error: res.stderr.trim() || `thinny-cua exited with code ${res.exitCode}`,
    };
  }

  private parseJson(raw: string): Record<string, unknown> | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      const val = JSON.parse(trimmed);
      return val && typeof val === "object" ? (val as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }

  public async getStatus(): Promise<ComputerUseStatus> {
    const cfg = this.getConfig();
    const helperPath = this.customRunner ? "mock://thinny-cua" : this.getHelperPath();
    if (!helperPath) {
      return {
        available: false,
        helperPath: null,
        accessibility: false,
        screenRecording: false,
        screenWidth: 0,
        screenHeight: 0,
        enabled: cfg.enabled,
        requireApproval: cfg.requireApproval,
        error: "thinny-cua helper not built",
      };
    }

    const raw = await this.runHelper("status");
    return {
      available: raw.ok === true,
      helperPath,
      accessibility: raw.accessibility === true,
      screenRecording: raw.screenRecording === true,
      screenWidth: Number(raw.screenWidth) || 0,
      screenHeight: Number(raw.screenHeight) || 0,
      enabled: cfg.enabled,
      requireApproval: cfg.requireApproval,
      error: raw.ok === true ? undefined : String(raw.error ?? "Status check failed"),
    };
  }

  public async requestPermissions(): Promise<ComputerUseStatus> {
    const cfg = this.getConfig();
    const helperPath = this.customRunner ? "mock://thinny-cua" : this.getHelperPath();
    if (!helperPath) {
      return this.getStatus();
    }
    const raw = await this.runHelper("request-permissions");
    return {
      available: raw.ok === true,
      helperPath,
      accessibility: raw.accessibility === true,
      screenRecording: raw.screenRecording === true,
      screenWidth: Number(raw.screenWidth) || 0,
      screenHeight: Number(raw.screenHeight) || 0,
      enabled: cfg.enabled,
      requireApproval: cfg.requireApproval,
      error: raw.ok === true ? undefined : String(raw.error ?? "Permission prompt failed"),
    };
  }

  public async executeAction(
    req: ComputerUseActionRequest,
    meta?: { batchId?: string | null; stepIndex?: number; stepTotal?: number; silent?: boolean },
  ): Promise<ComputerUseActionResult> {
    const startedAtMs = Date.now();
    const createdAt = new Date(startedAtMs).toISOString();
    const stepId = crypto.randomUUID();
    const desc = describeAction(req);
    const shouldEmit = !meta?.silent && req.action !== "status";

    const emitUpdate = (patch: Partial<ComputerUseStepEvent>) => {
      if (!shouldEmit) return;
      this.emitStep({
        id: stepId,
        batchId: meta?.batchId ?? null,
        stepIndex: meta?.stepIndex,
        stepTotal: meta?.stepTotal,
        action: req.action,
        label: desc.label,
        detail: desc.detail,
        status: "running",
        createdAt,
        updatedAt: new Date().toISOString(),
        ...patch,
      });
    };

    const fail = (error: string): ComputerUseActionResult => {
      const durationMs = Date.now() - startedAtMs;
      emitUpdate({ status: "error", error, durationMs });
      return { ok: false, action: req.action, error, durationMs, stepId };
    };

    emitUpdate({ status: "running" });

    const cfg = this.getConfig();
    if (this.isMutatingAction(req.action) && !cfg.enabled) {
      return fail("Computer Use is disabled in Settings");
    }

    if (req.action === "wait") {
      const ms = Math.max(0, Math.min(10_000, Math.round(Number(req.delayMs ?? 300))));
      if (ms > 0) {
        await new Promise((r) => setTimeout(r, ms));
      }
      const durationMs = Date.now() - startedAtMs;
      emitUpdate({ status: "ok", durationMs, detail: `${ms} ms` });
      return { ok: true, action: "wait", data: { ok: true, waitedMs: ms }, durationMs, stepId };
    }

    let subcommand = "";
    const extraArgs: string[] = [];

    switch (req.action) {
      case "status":
        subcommand = "status";
        break;
      case "request_permissions":
        subcommand = "request-permissions";
        break;
      case "list_apps":
        subcommand = "apps";
        break;
      case "list_windows": {
        subcommand = "windows";
        if (req.app) extraArgs.push("--app", sanitizeShortArg(req.app, 120));
        if (typeof req.pid === "number" && Number.isFinite(req.pid) && req.pid > 0) {
          extraArgs.push("--pid", String(Math.floor(req.pid)));
        }
        break;
      }
      case "ax_tree": {
        subcommand = "ax-tree";
        if (req.app) extraArgs.push("--app", sanitizeShortArg(req.app, 120));
        if (typeof req.pid === "number" && Number.isFinite(req.pid) && req.pid > 0) {
          extraArgs.push("--pid", String(Math.floor(req.pid)));
        }
        if (typeof req.maxDepth === "number" && Number.isFinite(req.maxDepth) && req.maxDepth > 0) {
          extraArgs.push("--max-depth", String(Math.min(12, Math.floor(req.maxDepth))));
        }
        if (typeof req.maxNodes === "number" && Number.isFinite(req.maxNodes) && req.maxNodes > 0) {
          extraArgs.push("--max-nodes", String(Math.min(300, Math.floor(req.maxNodes))));
        }
        break;
      }
      case "find_elements": {
        subcommand = "find-elements";
        if (req.app) extraArgs.push("--app", sanitizeShortArg(req.app, 120));
        if (typeof req.pid === "number" && Number.isFinite(req.pid) && req.pid > 0) {
          extraArgs.push("--pid", String(Math.floor(req.pid)));
        }
        if (req.query) extraArgs.push("--query", sanitizeShortArg(req.query, 120));
        if (req.role) extraArgs.push("--role", sanitizeShortArg(req.role, 60));
        if (typeof req.maxDepth === "number" && Number.isFinite(req.maxDepth) && req.maxDepth > 0) {
          extraArgs.push("--max-depth", String(Math.min(24, Math.floor(req.maxDepth))));
        }
        if (typeof req.maxNodes === "number" && Number.isFinite(req.maxNodes) && req.maxNodes > 0) {
          extraArgs.push("--max-nodes", String(Math.min(200, Math.floor(req.maxNodes))));
        }
        break;
      }
      case "click_element": {
        const cleanQuery = req.query ? sanitizeShortArg(req.query, 120) : "";
        const cleanRole = req.role ? sanitizeShortArg(req.role, 60) : "";
        if (!cleanQuery && !cleanRole) {
          return fail("query or role is required for click_element");
        }
        subcommand = "click-element";
        if (req.app) extraArgs.push("--app", sanitizeShortArg(req.app, 120));
        if (typeof req.pid === "number" && Number.isFinite(req.pid) && req.pid > 0) {
          extraArgs.push("--pid", String(Math.floor(req.pid)));
        }
        if (cleanQuery) extraArgs.push("--query", cleanQuery);
        if (cleanRole) extraArgs.push("--role", cleanRole);
        if (typeof req.index === "number" && Number.isFinite(req.index) && req.index >= 0) {
          extraArgs.push("--index", String(Math.floor(req.index)));
        }
        if (typeof req.clicks === "number" && Number.isFinite(req.clicks) && req.clicks >= 2) {
          extraArgs.push("--clicks", String(Math.min(3, Math.floor(req.clicks))));
        }
        break;
      }
      case "screenshot": {
        subcommand = "screenshot";
        if (typeof req.windowId === "number" && Number.isFinite(req.windowId) && req.windowId > 0) {
          extraArgs.push("--window-id", String(Math.floor(req.windowId)));
        }
        break;
      }
      case "open_app": {
        const cleanApp = req.app ? sanitizeShortArg(req.app, 120) : "";
        if (!cleanApp) {
          return fail("app name is required");
        }
        subcommand = "open-app";
        extraArgs.push("--app", cleanApp);
        break;
      }
      case "open_url": {
        let validUrl: string;
        try {
          validUrl = validateNavigationUrl(String(req.url ?? ""));
        } catch (err) {
          return fail(err instanceof Error ? err.message : "Invalid URL");
        }
        subcommand = "open-url";
        extraArgs.push("--url", validUrl);
        if (req.app) extraArgs.push("--app", sanitizeShortArg(req.app, 120));
        break;
      }
      case "click": {
        if (
          typeof req.x !== "number" ||
          typeof req.y !== "number" ||
          !Number.isFinite(req.x) ||
          !Number.isFinite(req.y)
        ) {
          return fail("x and y coordinates are required");
        }
        subcommand = "click";
        extraArgs.push("--x", String(Math.round(req.x)), "--y", String(Math.round(req.y)));
        if (req.button === "right") extraArgs.push("--button", "right");
        if (typeof req.clicks === "number" && Number.isFinite(req.clicks) && req.clicks >= 2) {
          extraArgs.push("--clicks", String(Math.min(3, Math.floor(req.clicks))));
        }
        break;
      }
      case "move": {
        if (
          typeof req.x !== "number" ||
          typeof req.y !== "number" ||
          !Number.isFinite(req.x) ||
          !Number.isFinite(req.y)
        ) {
          return fail("x and y coordinates are required");
        }
        subcommand = "move";
        extraArgs.push("--x", String(Math.round(req.x)), "--y", String(Math.round(req.y)));
        break;
      }
      case "scroll": {
        const dy = typeof req.dy === "number" && Number.isFinite(req.dy) ? Math.round(req.dy) : -3;
        const dx = typeof req.dx === "number" && Number.isFinite(req.dx) ? Math.round(req.dx) : 0;
        subcommand = "scroll";
        extraArgs.push("--dy", String(dy), "--dx", String(dx));
        if (
          typeof req.x === "number" &&
          typeof req.y === "number" &&
          Number.isFinite(req.x) &&
          Number.isFinite(req.y)
        ) {
          extraArgs.push("--x", String(Math.round(req.x)), "--y", String(Math.round(req.y)));
        }
        break;
      }
      case "type": {
        const cleanText =
          typeof req.text === "string"
            ? req.keepSpaces === true
              ? req.text.replace(/\0/g, "").slice(0, 500)
              : sanitizeShortArg(req.text, 500)
            : "";
        if (!cleanText) {
          return fail("text is required");
        }
        subcommand = "type";
        extraArgs.push("--text", cleanText);
        if (req.clear === true) extraArgs.push("--clear");
        if (req.pressEnter === true) extraArgs.push("--enter");
        break;
      }
      case "key": {
        const cleanCombo = req.combo ? sanitizeShortArg(req.combo, 64) : "";
        const parts = cleanCombo.split("+").map((p) => p.trim().toLowerCase()).filter(Boolean);
        const validToken = (tok: string) =>
          /^(?:cmd|command|meta|super|ctrl|control|alt|option|opt|shift|return|enter|tab|space|backspace|delete|forwarddelete|escape|esc|up|down|left|right|arrowup|arrowdown|arrowleft|arrowright|home|end|pageup|pagedown|f1[0-2]|f[1-9]|[a-z0-9\-=[\];',./\\`])$/.test(
            tok,
          );
        if (parts.length === 0 || parts.length > 5 || !parts.every(validToken)) {
          // The model learns the shape and the tokens: on 2026-12-18 it read "Invalid key combo"
          // and sent the same call again.
          return fail(
            `Invalid key combo "${cleanCombo.slice(0, 40)}": write tokens joined by "+", as "return", "cmd+c" or "ctrl+shift+z" ` +
              "(cmd, ctrl, alt, shift, return, enter, tab, escape, space, backspace, delete, up, down, left, right, home, end, " +
              "pageup, pagedown, f1 to f12, a letter or a digit).",
          );
        }
        subcommand = "key";
        extraArgs.push("--combo", parts.join("+"));
        break;
      }
      default:
        return fail(`Unsupported action: ${String(req.action)}`);
    }

    const raw = await this.runHelper(subcommand, extraArgs);
    const durationMs = Date.now() - startedAtMs;
    if (raw.ok === true) {
      const summary = summarizeResult(req.action, raw);
      emitUpdate({ status: "ok", durationMs, detail: summary ?? desc.detail });
      return { ok: true, action: req.action, data: raw, durationMs, stepId };
    }
    const errMsg = String(raw.error ?? "Computer Use action failed");
    emitUpdate({ status: "error", error: errMsg, durationMs });
    return {
      ok: false,
      action: req.action,
      error: errMsg,
      durationMs,
      stepId,
    };
  }

  public async executeBatch(req: ComputerUseBatchRequest): Promise<ComputerUseBatchResult> {
    const batchId = crypto.randomUUID();
    const startedAt = Date.now();
    const steps = Array.isArray(req.steps) ? req.steps.slice(0, 40) : [];
    const stopOnError = req.stopOnError !== false;
    const defaultDelayMs =
      typeof req.defaultDelayMs === "number" && Number.isFinite(req.defaultDelayMs)
        ? Math.max(0, Math.min(3000, Math.round(req.defaultDelayMs)))
        : 120;

    if (steps.length === 0) {
      return {
        ok: false,
        batchId,
        completed: 0,
        total: 0,
        durationMs: 0,
        results: [],
        // The shape of a step is said: a bare "empty" made the model send the same call again.
        error:
          "No step of the batch could run: each step is an object with an \"action\" " +
          "(open_app, open_url, wait, click_element, click, move, type, key, scroll) and the fields of that action, " +
          'as {"action":"key","combo":"return"} or {"action":"type","text":"ls","pressEnter":true}.',
      };
    }

    const results: ComputerUseActionResult[] = [];
    let completed = 0;
    let firstError: string | undefined;

    for (let i = 0; i < steps.length; i++) {
      const step = steps[i]!;
      const res = await this.executeAction(step, {
        batchId,
        stepIndex: i + 1,
        stepTotal: steps.length,
      });
      results.push(res);
      if (res.ok) {
        completed++;
      } else {
        firstError = firstError ?? res.error;
        if (stopOnError) break;
      }
      const nextStep = steps[i + 1];
      if (nextStep && step.action !== "wait" && nextStep.action !== "wait" && defaultDelayMs > 0) {
        await new Promise((r) => setTimeout(r, defaultDelayMs));
      }
    }

    return {
      ok: completed === steps.length,
      batchId,
      completed,
      total: steps.length,
      durationMs: Date.now() - startedAt,
      results,
      error: firstError,
    };
  }

  /**
   * The text written in the window an application has in front, whole: what its text areas hold
   * (a terminal, a document, a page). The tree of the interface alone cuts each at 200 characters.
   */
  public async readText(app?: string, pid?: number): Promise<{ ok: boolean; text: string; error?: string }> {
    const extraArgs: string[] = [];
    if (app) extraArgs.push("--app", sanitizeShortArg(app, 120));
    if (typeof pid === "number" && Number.isFinite(pid) && pid > 0) {
      extraArgs.push("--pid", String(Math.floor(pid)));
    }
    const raw = await this.runHelper("ax-tree", [...extraArgs, "--max-depth", "12", "--max-nodes", "300"]);
    if (raw.ok !== true) {
      return { ok: false, text: "", error: String(raw.error ?? "The text of the window could not be read") };
    }
    return { ok: true, text: textOfTree(raw) };
  }

  /**
   * Runs a command in a terminal, in front of the user, and returns what it printed. The line is
   * closed by an echo of the status the shell gives it: that mark, read in the whole text of the
   * window, says the command is over. One that has not ended when the wait runs out is said to
   * run still, with what it printed so far.
   */
  public async runCommand(
    req: ComputerUseCommandRequest,
    meta?: { pollMs?: number },
  ): Promise<ComputerUseCommandResult> {
    const startedAt = Date.now();
    const command = typeof req.command === "string" ? req.command : "";
    const problem = commandProblem(command);
    if (problem) {
      return {
        ok: false,
        output: "",
        truncated: false,
        totalChars: 0,
        exitCode: null,
        stillRunning: false,
        typed: "",
        durationMs: 0,
        error: problem,
      };
    }
    const { line, marked } = commandLine(command);
    const app = typeof req.app === "string" && req.app.trim() ? req.app.trim() : "Terminal";
    const asked = typeof req.waitMs === "number" && Number.isFinite(req.waitMs) ? req.waitMs : 60_000;
    const waitMs = Math.max(200, Math.min(300_000, Math.round(asked)));
    const pollMs = Math.max(5, Math.min(2000, Math.round(meta?.pollMs ?? COMMAND_POLL_MS)));

    const before = await this.readText(app);
    const opened = await this.executeAction({ action: "open_app", app });
    if (!opened.ok) {
      return { ...this.emptyCommand(line), durationMs: Date.now() - startedAt, error: opened.error ?? "The terminal could not be opened" };
    }
    const typed = await this.executeAction({ action: "type", text: line, pressEnter: true, keepSpaces: true });
    if (!typed.ok) {
      return { ...this.emptyCommand(line), durationMs: Date.now() - startedAt, error: typed.error ?? "The command could not be typed" };
    }

    const deadline = startedAt + waitMs;
    let lastSeen: string | null = null;
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, pollMs));
      const fresh = freshText((await this.readText(app)).text, before.text, line);
      if (marked) {
        const end = commandEnd(fresh, line);
        if (end) {
          return {
            ok: true,
            ...capOutput(end.output),
            exitCode: end.exitCode,
            stillRunning: false,
            typed: line,
            durationMs: Date.now() - startedAt,
          };
        }
      } else {
        // Nothing marks the end of a command started in the background: it is left alone once the
        // window stops changing.
        const seen = afterLine(fresh, line);
        if (seen === lastSeen) {
          return {
            ok: true,
            ...capOutput(seen),
            exitCode: null,
            stillRunning: false,
            typed: line,
            durationMs: Date.now() - startedAt,
          };
        }
        lastSeen = seen;
      }
      if (Date.now() >= deadline) break;
    }

    return {
      ok: true,
      ...capOutput(afterLine(freshText((await this.readText(app)).text, before.text, line), line)),
      exitCode: null,
      stillRunning: true,
      typed: line,
      durationMs: Date.now() - startedAt,
    };
  }

  private emptyCommand(typed: string): ComputerUseCommandResult {
    return { ok: false, output: "", truncated: false, totalChars: 0, exitCode: null, stillRunning: false, typed, durationMs: 0 };
  }
}
