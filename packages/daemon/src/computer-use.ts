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
  ComputerUseHandoverKind,
  ComputerUseStatus,
  ComputerUseStepEvent,
  ComputerUseStopReason,
} from "@thinnytt/shared";
import {
  changedCells,
  decodeScreenSignature,
  inputKindOf,
  parseActivity,
  shouldLookAtScreen,
  stopsWhenNothingChanged,
  TakeoverWatch,
} from "./computer-use-guard";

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
  // Read only probes of the handover guard (D7) and of the screen response (D10). They answer
  // without the Accessibility permission and are never exposed as actions of the model.
  "activity",
  "screen-signature",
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
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly nowFn: () => number;
  /** D7: the readiness refresh asked before an acting run; bounded and swallowed by the caller. */
  private readonly onActingRunStart: (() => Promise<void>) | null;
  /**
   * The batches in progress, each with its own cancel token, keyed by the id `executeBatch` gave
   * it (D12). One flag for the whole instance lost a stop: batch B starting before A read the
   * flag erased it, and a batch ending reset it while another still ran. A batch that starts
   * after a stop was asked is a new run: that older stop never touches it.
   */
  private activeBatches = new Map<string, { cancelled: boolean }>();
  private stepListeners = new Set<(event: ComputerUseStepEvent) => void>();

  constructor(options: {
    getConfig: () => { enabled: boolean; requireApproval: boolean };
    getHelperPath?: () => string | null;
    runner?: ComputerUseRunner;
    onStep?: (event: ComputerUseStepEvent) => void;
    sleep?: (ms: number) => Promise<void>;
    now?: () => number;
    /**
     * D7: called before an acting run (a mutating action alone, a batch holding one) so the
     * readiness asks the helper again. The caller bounds it and swallows its failures.
     */
    onActingRunStart?: () => Promise<void>;
  }) {
    this.getConfig = options.getConfig;
    this.getHelperPath = options.getHelperPath ?? resolveCuaHelperPath;
    this.customRunner = options.runner;
    this.sleepFn = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.nowFn = options.now ?? Date.now;
    this.onActingRunStart = options.onActingRunStart ?? null;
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

  /** The path of the helper as this service resolves it, or null when none: the readiness check
   * `helper` reads it (D7). A custom runner stands for an installed helper. */
  public resolvedHelperPath(): string | null {
    return this.customRunner ? "mock://thinny-cua" : this.getHelperPath();
  }

  /** The readiness refresh before an acting run; a failure here never fails the run. */
  private async noteActingRunStart(): Promise<void> {
    if (!this.onActingRunStart) return;
    try {
      await this.onActingRunStart();
    } catch {
      // The readiness never blocks a run (D7).
    }
  }

  /** Asks every batch in progress to stop; true when one was running (D12). */
  public cancelRun(): boolean {
    if (this.activeBatches.size === 0) return false;
    for (const token of this.activeBatches.values()) {
      token.cancelled = true;
    }
    return true;
  }

  /** True while a batch is in progress. */
  public isRunning(): boolean {
    return this.activeBatches.size > 0;
  }

  /** The pointer in global coordinates, or null when the helper answers nothing. */
  public async pointerLocation(): Promise<{ x: number; y: number } | null> {
    const probe = parseActivity(await this.runHelper("activity"));
    return probe ? { ...probe.pointer } : null;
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
    meta?: {
      batchId?: string | null;
      stepIndex?: number;
      stepTotal?: number;
      silent?: boolean;
      /** A step of a composite tool (`runCommand`): the screen response is not for it (D10). */
      internal?: boolean;
    },
  ): Promise<ComputerUseActionResult> {
    const startedAtMs = this.nowFn();
    const createdAt = new Date(startedAtMs).toISOString();
    const stepId = crypto.randomUUID();
    const desc = describeAction(req);
    const shouldEmit = !meta?.silent && req.action !== "status";

    // D7: before an acting action alone, the readiness asks the helper again.
    if (this.isMutatingAction(req.action)) {
      await this.noteActingRunStart();
    }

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
      const durationMs = this.nowFn() - startedAtMs;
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
      let waitedMs = ms;
      if (ms > 0) {
        // Inside a batch the wait is sliced against the cancel token of that batch (D12), so a
        // spoken stop or the button lands at once; alone, or with an id no batch holds, the
        // action keeps its plain sleep (D9).
        const token = meta?.batchId ? this.activeBatches.get(meta.batchId) : undefined;
        if (token) {
          waitedMs = await this.sleepUntil(ms, token);
        } else {
          await new Promise((r) => setTimeout(r, ms));
        }
      }
      const durationMs = this.nowFn() - startedAtMs;
      // The time really waited: a wait cut by a stop does not claim the delay it was given.
      emitUpdate({ status: "ok", durationMs, detail: `${waitedMs} ms` });
      return { ok: true, action: "wait", data: { ok: true, waitedMs }, durationMs, stepId };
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

    // D10: the miniature of the screen before an action that should change it. A capture that
    // cannot be read leaves the flag absent: a check that cannot run never counts as a change,
    // and never as "nothing changed".
    let screenBefore: Uint8Array | null = null;
    if (shouldLookAtScreen(req) && !meta?.internal) {
      screenBefore = decodeScreenSignature(await this.runHelper("screen-signature"));
    }

    const raw = await this.runHelper(subcommand, extraArgs);
    const durationMs = this.nowFn() - startedAtMs;

    // D8: the helper stops typing when the owner moves the pointer. That is the owner taking the
    // pointer back, inside a batch and outside one.
    if (req.action === "type" && raw.interrupted === true) {
      const typedCount = typeof raw.typed === "number" && Number.isFinite(raw.typed) ? Math.max(0, Math.floor(raw.typed)) : 0;
      const ownerError = `Typing stopped after ${typedCount} characters: the owner moved the pointer. Look at the screen again before going on.`;
      emitUpdate({ status: "error", error: ownerError, durationMs, stopped: "owner", handover: "pointer" });
      return { ok: false, action: req.action, error: ownerError, durationMs, stepId, stopped: "owner", handover: "pointer" };
    }

    if (raw.ok === true) {
      const summary = summarizeResult(req.action, raw);
      const result: ComputerUseActionResult = { ok: true, action: req.action, data: raw, durationMs, stepId };
      if (screenBefore) {
        const visibleChange = await this.visibleChangeAfter(screenBefore);
        if (visibleChange !== undefined) {
          raw.visibleChange = visibleChange;
          if (!visibleChange) {
            raw.note = "The screen did not change after this action.";
          }
          result.visibleChange = visibleChange;
        }
      }
      emitUpdate({ status: "ok", durationMs, detail: summary ?? desc.detail });
      return result;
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

  /**
   * D10: the signature 250 ms after the action and, when no cell moved, one 450 ms later. True
   * when a cell moved, false when none did, undefined when a capture could not be read (the flag
   * then stays absent).
   */
  private async visibleChangeAfter(before: Uint8Array): Promise<boolean | undefined> {
    await this.sleepFn(250);
    let after = decodeScreenSignature(await this.runHelper("screen-signature"));
    if (!after) return undefined;
    if (changedCells(before, after) > 0) return true;
    await this.sleepFn(450);
    after = decodeScreenSignature(await this.runHelper("screen-signature"));
    if (!after) return undefined;
    return changedCells(before, after) > 0;
  }

  public async executeBatch(req: ComputerUseBatchRequest): Promise<ComputerUseBatchResult> {
    const batchId = crypto.randomUUID();
    const startedAt = this.nowFn();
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
    let stopped: ComputerUseStopReason | null = null;
    const watch = new TakeoverWatch({ now: this.nowFn });
    let watchStarted = false;

    // D7: a batch that holds an acting action asks the readiness once, before its first step.
    if (steps.some((step) => this.isMutatingAction(step.action))) {
      await this.noteActingRunStart();
    }

    // The token of this batch, in the map from the synchronous start to the finally: a stop asked
    // of the service marks it, whatever other batches come and go meanwhile.
    const token = { cancelled: false };
    this.activeBatches.set(batchId, token);
    try {
      // D7: the first reading of the owner, before the first step.
      const startProbe = parseActivity(await this.runHelper("activity"));
      if (startProbe) {
        watch.start(startProbe);
        watchStarted = true;
      }

      for (let i = 0; i < steps.length; i++) {
        const step = steps[i]!;
        const position = `${i + 1}/${steps.length}`;
        const meta = { batchId, stepIndex: i + 1, stepTotal: steps.length };

        // D12: the owner asked to stop; the step does not run.
        if (token.cancelled) {
          stopped = "cancelled";
          const error = `Stopped before step ${position} (${describeAction(step).label}): the owner asked to stop.`;
          results.push({ ok: false, action: step.action, error, stopped, durationMs: 0 });
          this.emitStoppedStep(step, meta, error, stopped);
          firstError = firstError ?? error;
          break;
        }

        // D7: the owner took an input or the pointer back since the last step; the step does not
        // run. A first reading that failed is tried again here, so a transient failure of the
        // first probe costs one step of guard, not the whole run.
        const probe = parseActivity(await this.runHelper("activity"));
        if (probe && !watchStarted) {
          watch.start(probe);
          watchStarted = true;
        }
        const taken = probe && watchStarted ? watch.check(probe) : null;
        if (taken) {
          stopped = "owner";
          const reason =
            taken === "keyboard"
              ? "the owner typed on the keyboard"
              : taken === "mouse"
                ? "the owner used the mouse or the trackpad"
                : "the owner moved the pointer";
          const error = `Stopped before step ${position} (${describeAction(step).label}): ${reason}. Look at the screen again before going on.`;
          results.push({ ok: false, action: step.action, error, stopped, handover: taken, durationMs: 0 });
          this.emitStoppedStep(step, meta, error, stopped, taken);
          firstError = firstError ?? error;
          break;
        }

        const res = await this.executeAction(step, meta);
        results.push(res);
        if (res.ok) {
          completed++;
          const kind = inputKindOf(step);
          if (kind) watch.agentInput(kind, this.nowFn());
          this.watchPointerAfter(step, res, watch);
          // D10, R17: in a batch, an action that should change the screen and changed nothing
          // stops the run. The text names the step that changed nothing; the extra result stays
          // attached to the step that did not run.
          if (res.visibleChange === false && stopsWhenNothingChanged(step)) {
            stopped = "no_change";
            const error =
              `Stopped at step ${position} (${describeAction(step).label}): nothing changed on screen. ` +
              (steps[i + 1] ? "The next step did not run. " : "") +
              "Look at the screen again (computer_screenshot or computer_read_ui) before going on.";
            const next = steps[i + 1];
            if (next) {
              const nextMeta = { batchId, stepIndex: i + 2, stepTotal: steps.length };
              results.push({ ok: false, action: next.action, error, stopped, durationMs: 0 });
              this.emitStoppedStep(next, nextMeta, error, stopped);
            }
            firstError = firstError ?? error;
            break;
          }
        } else {
          firstError = firstError ?? res.error;
          if (res.stopped) {
            // D8: the owner took the pointer back while the agent typed.
            stopped = res.stopped;
            break;
          }
          if (stopOnError) break;
        }

        const nextStep = steps[i + 1];
        if (nextStep && step.action !== "wait" && nextStep.action !== "wait" && defaultDelayMs > 0) {
          await this.sleepUntil(defaultDelayMs, token);
        }
      }
    } finally {
      this.activeBatches.delete(batchId);
    }

    return {
      ok: completed === steps.length,
      batchId,
      completed,
      total: steps.length,
      durationMs: this.nowFn() - startedAt,
      results,
      error: firstError,
      ...(stopped ? { stopped } : {}),
    };
  }

  /**
   * The step event of a step that did not run (D7, D12): an error that says why the run stopped.
   */
  private emitStoppedStep(
    req: ComputerUseActionRequest,
    meta: { batchId?: string | null; stepIndex?: number; stepTotal?: number },
    error: string,
    stopped: ComputerUseStopReason,
    handover?: ComputerUseHandoverKind,
  ): void {
    if (req.action === "status") return;
    const desc = describeAction(req);
    const at = new Date().toISOString();
    this.emitStep({
      id: crypto.randomUUID(),
      batchId: meta.batchId ?? null,
      stepIndex: meta.stepIndex,
      stepTotal: meta.stepTotal,
      action: req.action,
      label: desc.label,
      detail: desc.detail,
      status: "error",
      error,
      stopped,
      ...(handover ? { handover } : {}),
      createdAt: at,
      updatedAt: at,
    });
  }

  /**
   * Tells the watch where the agent left the pointer: `click` and `move` place it at their
   * coordinates, `scroll` only when it carries some, `click_element` through what the helper
   * answered (D7).
   */
  private watchPointerAfter(req: ComputerUseActionRequest, res: ComputerUseActionResult, watch: TakeoverWatch): void {
    if (req.action === "click" || req.action === "move" || req.action === "scroll") {
      if (typeof req.x === "number" && Number.isFinite(req.x) && typeof req.y === "number" && Number.isFinite(req.y)) {
        watch.agentPointer(req.x, req.y);
      }
      return;
    }
    if (req.action === "click_element") {
      const data = res.data as Record<string, unknown> | undefined;
      const x = typeof data?.x === "number" && Number.isFinite(data.x) ? data.x : null;
      const y = typeof data?.y === "number" && Number.isFinite(data.y) ? data.y : null;
      if (x !== null && y !== null) watch.agentPointer(x, y);
    }
  }

  /**
   * Waits the delay between two steps, ending at once when the batch is cancelled (D12), and
   * returns the time it really waited: a wait cut by a stop does not claim its full delay.
   */
  private async sleepUntil(ms: number, token: { cancelled: boolean }): Promise<number> {
    const slice = 50;
    let waited = 0;
    while (waited < ms && !token.cancelled) {
      const wait = Math.min(slice, ms - waited);
      await this.sleepFn(wait);
      waited += wait;
    }
    return waited;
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
    const opened = await this.executeAction({ action: "open_app", app }, { internal: true });
    if (!opened.ok) {
      return { ...this.emptyCommand(line), durationMs: Date.now() - startedAt, error: opened.error ?? "The terminal could not be opened" };
    }
    const typed = await this.executeAction({ action: "type", text: line, pressEnter: true, keepSpaces: true }, { internal: true });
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
