/**
 * The tool of shell for the thinny agent: bash. The classifier of commands
 * decides before anything runs, and `run` classifies again and refuses what
 * no approval lifts: a command the classifier denies never runs, even with
 * the approval of the owner. The environment is the allowlist of the policy,
 * so no key of the daemon reaches the shell. The process runs detached in
 * its own group: a timeout or a cancellation stops the whole group with
 * SIGTERM, then SIGKILL two seconds later, so no child survives. No failure
 * ever throws: it is a result with `ok: false` and a line that says why.
 */
import { spawnShellCommand } from "../../shell";
import { statSync } from "node:fs";
import type { ChildProcess } from "node:child_process";
import { classifyCommand, runtimeLinkRefusal, runtimeWildcardGate, shellEnvironment } from "../command-policy";
import type { AgentTool, AgentToolContext, AgentToolDecision, AgentToolResult } from "../types";

/** The characters of the output that reach the model. */
export const BASH_OUTPUT_CHARS = 30_000;
/** The characters of the output held for the page. */
export const BASH_OUTPUT_FULL_CHARS = 200_000;
/** The characters held for the page, counted in bytes while the pipes run. */
const BASH_OUTPUT_FULL_BYTES = BASH_OUTPUT_FULL_CHARS;
/** The timeout of a command that gives none. */
export const BASH_DEFAULT_TIMEOUT_MS = 120_000;
/** The most a timeout argument may ask for. */
export const BASH_MAX_TIMEOUT_MS = 600_000;
/** The characters kept free for the line that says how much was cut. */
const CUT_NOTE_RESERVE = 200;
/** The wait after SIGTERM before SIGKILL, in milliseconds. */
const KILL_GRACE_MS = 2_000;
/** The characters of the command shown on the card. */
const SUMMARY_MAX_CHARS = 120;

// ---------------------------------------------------------------------------
// Small helpers.
// ---------------------------------------------------------------------------

type ArgResult<T> = { ok: true; value: T } | { ok: false; why: string };

/** A required string argument. `allowEmpty` says whether "" is a value. */
function requiredString(args: Record<string, unknown>, key: string, allowEmpty: boolean): ArgResult<string> {
  const raw = args[key];
  if (raw === undefined) {
    return { ok: false, why: `The argument "${key}" is missing.` };
  }
  if (typeof raw !== "string") {
    return { ok: false, why: `The argument "${key}" is not a string.` };
  }
  if (!allowEmpty && raw.length === 0) {
    return { ok: false, why: `The argument "${key}" is empty.` };
  }
  return { ok: true, value: raw };
}

/** How long the command may run, in milliseconds: the default, cut to the cap. */
function timeoutArg(args: Record<string, unknown>): ArgResult<number> {
  const raw = args["timeout"];
  if (raw === undefined) return { ok: true, value: BASH_DEFAULT_TIMEOUT_MS };
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) {
    return { ok: false, why: `The argument "timeout" is not a number of milliseconds over 0.` };
  }
  return { ok: true, value: Math.min(raw, BASH_MAX_TIMEOUT_MS) };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function failWhy(tool: string, why: string): AgentToolResult {
  return { ok: false, output: why, summary: `${tool}: ${why}` };
}

/** The command on the card, cut to one line that stays short. */
function summaryCommand(command: string): string {
  return command.length > SUMMARY_MAX_CHARS ? `${command.slice(0, SUMMARY_MAX_CHARS - 3)}...` : command;
}

/** The seconds of a timeout, shown without trailing zeros: 200 ms is 0.2 s. */
function secondsOf(ms: number): string {
  return String(Math.round((ms / 1000) * 1000) / 1000);
}

// ---------------------------------------------------------------------------
// The cut of an answer for the model, shared with the tools of MCP.
// ---------------------------------------------------------------------------

/** What a cut of an answer gives: what the model reads, and the whole held for the page. */
export interface ClippedOutput {
  /** What the model reads: the head, the line that says how much was cut, the tail. */
  output: string;
  /** The whole held for the page, when the answer was cut. */
  outputFull?: string;
}

/**
 * Cuts an answer for the model: the head, the line that says how much was cut,
 * the tail, and the whole held for the page in `outputFull`. The cut is
 * counted from `sourceChars`, the length of the answer the text came from
 * (the answer of a server, or the pipes of a command, what went past the page
 * cap included), so the note counts what was truly dropped from what the
 * model reads. Left out, the count is taken from the text given, which is
 * then the whole answer. `truncated` says the answer went past the page cap,
 * for the wording of the note; left out, it is read from `sourceChars`. An
 * answer at or under what the model can use is given back whole, untouched.
 */
export function clipOutputForModel(
  text: string,
  options: { sourceChars?: number; truncated?: boolean } = {},
): ClippedOutput {
  const full = text.slice(0, BASH_OUTPUT_FULL_CHARS);
  const half = Math.floor((BASH_OUTPUT_CHARS - CUT_NOTE_RESERVE) / 2);
  if (full.length <= half * 2) return { output: full };
  const sourceChars = options.sourceChars ?? full.length;
  const cut = Math.max(0, sourceChars - half * 2);
  const truncated = options.truncated ?? sourceChars > BASH_OUTPUT_FULL_CHARS;
  const note = truncated
    ? `(... ${cut} characters cut; the output is longer than the ${BASH_OUTPUT_FULL_CHARS}-character page cap ...)`
    : `(... ${cut} characters cut ...)`;
  return { output: `${full.slice(0, half)}\n${note}\n${full.slice(-half)}`, outputFull: full };
}

// ---------------------------------------------------------------------------
// Running the command.
// ---------------------------------------------------------------------------

/**
 * Spawns the shell of the machine through `spawnShellCommand`, detached in
 * its own group, gathers both pipes into one buffer cut at the cap of the
 * page, and resolves on close. A timeout or the signal of the context stops
 * the group: SIGTERM, then SIGKILL two seconds later if it still stands.
 */
function runShell(
  command: string,
  ctx: AgentToolContext,
  timeoutMs: number,
  envSource: Record<string, string | undefined>,
): Promise<AgentToolResult> {
  return new Promise((resolve) => {
    let timedOut = false;
    let cancelled = false;
    let truncated = false;
    let bytes = 0;
    /** The bytes that arrived once the cap of the page was full: the note of the cut counts them. */
    let droppedBytes = 0;
    let settled = false;
    const parts: Buffer[] = [];
    let graceTimer: ReturnType<typeof setTimeout> | undefined;

    let child: ChildProcess;
    try {
      child = spawnShellCommand(command, {
        cwd: ctx.cwd,
        env: shellEnvironment(envSource),
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      resolve(failWhy("bash", `The command failed: ${messageOf(error)}.`));
      return;
    }

    // A signal to the group of the detached process reaches the command and
    // every child it started.
    const killGroup = (name: NodeJS.Signals): void => {
      const pid = child.pid;
      if (pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
      try {
        process.kill(-pid, name);
      } catch {
        try {
          child.kill(name);
        } catch {
          // Already gone.
        }
      }
    };
    const stopGroup = (): void => {
      killGroup("SIGTERM");
      clearTimeout(graceTimer);
      graceTimer = setTimeout(() => {
        // The shell may be dead while a grandchild of the group still
        // stands: probe the group, not the child, and end what remains.
        const pid = child.pid;
        if (pid === undefined) return;
        try {
          process.kill(-pid, 0);
        } catch {
          return; // Nothing remains in the group.
        }
        try {
          process.kill(-pid, "SIGKILL");
        } catch {
          // It died between the probe and the kill.
        }
      }, KILL_GRACE_MS);
      // The grace never holds the runner on its own: it fires while the turn
      // waits for the pipes, and it must not delay a finished suite.
      (graceTimer as unknown as { unref?: () => void }).unref?.();
    };

    const onChunk = (chunk: Buffer): void => {
      if (bytes >= BASH_OUTPUT_FULL_BYTES) {
        truncated = true;
        droppedBytes += chunk.length;
        return;
      }
      parts.push(chunk);
      bytes += chunk.length;
      if (bytes >= BASH_OUTPUT_FULL_BYTES) truncated = true;
    };
    child.stdout?.on("data", onChunk);
    child.stderr?.on("data", onChunk);

    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      stopGroup();
    }, timeoutMs);

    const onAbort = (): void => {
      if (!timedOut) cancelled = true;
      stopGroup();
    };
    if (ctx.signal.aborted) {
      cancelled = true;
    } else {
      ctx.signal.addEventListener("abort", onAbort, { once: true });
    }

    const finish = (code: number | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);
      // A stop keeps its grace armed: the shell can be gone while a
      // grandchild of the group still holds the pipes or the machine.
      if (!timedOut && !cancelled) clearTimeout(graceTimer);
      ctx.signal.removeEventListener("abort", onAbort);
      const held = Buffer.concat(parts)
        .toString("utf8")
        .replace(/\0/g, "");
      const firstLine = timedOut
        ? `Stopped after ${secondsOf(timeoutMs)} s`
        : cancelled
          ? "Cancelled"
          : `Exit code: ${code ?? 0}`;
      const ok = !timedOut && !cancelled && code === 0;
      // The pipes stopped at the cap of the page, in bytes: the dropped bytes
      // ride in the count of the source, so the note counts what was truly
      // dropped from what the model reads. Bytes stand for characters there,
      // which is exact for ASCII and an upper bound for multibyte text.
      const clipped = clipOutputForModel(held, { sourceChars: held.length + droppedBytes, truncated });
      const output = `${firstLine}\n${clipped.output}`;
      const commandSummary = summaryCommand(command);
      const summary = timedOut
        ? `${commandSummary}: stopped after ${secondsOf(timeoutMs)} s`
        : cancelled
          ? `${commandSummary}: cancelled`
          : ok
            ? commandSummary
            : `${commandSummary}: exit code ${code ?? 0}`;
      const result: AgentToolResult = { ok, output, summary };
      if (clipped.outputFull !== undefined) result.outputFull = clipped.outputFull;
      resolve(result);
    };

    if (cancelled) {
      stopGroup();
    }
    child.on("close", (code) => finish(code));
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);
      clearTimeout(graceTimer);
      ctx.signal.removeEventListener("abort", onAbort);
      resolve(failWhy("bash", `The shell could not be started: ${messageOf(error)}.`));
    });
  });
}

// ---------------------------------------------------------------------------
// The tool.
// ---------------------------------------------------------------------------

function bashTool(envSource: Record<string, string | undefined>, credentialFiles: readonly string[]): AgentTool {
  return {
    name: "bash",
    description:
      "Runs a shell command in the project folder with zsh. Every command is " +
      "sorted before it runs: safe commands run alone, some ask the owner, " +
      "some are never run. The environment holds only the names on the " +
      "allowlist, no key of the daemon. The output is cut for the model and " +
      "held for the page. A process the command puts in the background keeps " +
      "running after the command ends; a timeout or a cancellation stops the " +
      "whole group.",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "The command for zsh, run in the project folder." },
        timeout: {
          type: "number",
          description:
            "How long the command may run, in milliseconds. 120000 by default, at most 600000.",
        },
      },
      required: ["command"],
    },
    decide(args, ctx): AgentToolDecision {
      const command = requiredString(args, "command", false);
      if (!command.ok) return { decision: "deny", reason: command.why };
      const verdict = classifyCommand(command.value, ctx.cwd, ctx.home, credentialFiles);
      if (verdict.decision === "deny") return { decision: "deny", reason: verdict.reason };
      // Ruling P4-s: the run-time gates are functions of the command and of
      // the listing of the folder, and decide runs them too: a refusal is a
      // deny, a question raises the true card and an approval lifts it. `run`
      // keeps its own checks for what can change between the two calls.
      const link = runtimeLinkRefusal(command.value, ctx.cwd, ctx.home, credentialFiles);
      if (link !== null) return { decision: "deny", reason: link };
      const wildcard = runtimeWildcardGate(command.value, ctx.cwd, ctx.home, credentialFiles);
      if (wildcard !== null && wildcard.decision === "refuse") {
        return { decision: "deny", reason: wildcard.reason };
      }
      const gateAsks = wildcard !== null && wildcard.decision === "ask";
      if (verdict.decision === "ask" || gateAsks) {
        // Ruling P2-x: the owner sees what would run before the why. The whole command, cut
        // to 400 characters, then the reason: the gate's when the gate is the one that
        // asks, the reason of the classifier otherwise. Both come without their word
        // "Asks:" (the card says "Why:" already).
        const reason = (gateAsks ? wildcard.reason : verdict.reason).replace(/^Asks: /, "");
        const shown =
          command.value.length > 400 ? `${command.value.slice(0, 400)}...` : command.value;
        const description = `Asks to run: ${shown}. Why: ${reason}`;
        // The one question the mode that allows everything keeps (Ruling P2-r
        // and its exception): a file of credentials of another tool. Under
        // "full" the loop ends the call with `refusal` and no card; under
        // "ask" the card is raised, and the approval of the owner lifts it.
        if (verdict.agentKey === true) {
          return {
            decision: "ask",
            reason: description,
            refusal:
              "Refused: the command names a file of credentials of another tool. The built-in " +
              "agent never touches one, whatever the mode of authorization: the owner reads it himself.",
          };
        }
        // Ruling P2-z: decide answers ask always, the shape the tools of files
        // have. The loop applies P2-r: under the setting "never" it runs the
        // call on its own with approved = true, and no card is raised.
        return { decision: "ask", reason: description };
      }
      return { decision: "run", reason: verdict.reason };
    },
    async run(args, ctx, approved = false) {
      try {
        const command = requiredString(args, "command", false);
        if (!command.ok) return failWhy("bash", command.why);
        const timeout = timeoutArg(args);
        if (!timeout.ok) return failWhy("bash", timeout.why);
        // The classifier answers again at run time: no approval lifts a deny,
        // and an ask runs only with the approval of the owner.
        const verdict = classifyCommand(command.value, ctx.cwd, ctx.home, credentialFiles);
        if (verdict.decision === "deny") {
          return failWhy("bash", verdict.reason);
        }
        // Ruling P4-e, rule 5: a word that names a link of the workspace that
        // leads to a file of secrets refuses the command here, approval or
        // not: the read through the link would give the file without a
        // question. No approval lifts it, like a file of secrets itself.
        const link = runtimeLinkRefusal(command.value, ctx.cwd, ctx.home, credentialFiles);
        if (link !== null) {
          return failWhy("bash", link);
        }
        // The bare wildcard at run time: what a word the classifier was blind
        // to expands to is read from the folder listing, and a file of secrets
        // among the names refuses the command, approval or not. A folder that
        // cannot be read asks; the ask lifts like any other.
        const wildcard = runtimeWildcardGate(command.value, ctx.cwd, ctx.home, credentialFiles);
        if (wildcard !== null) {
          if (wildcard.decision === "refuse") {
            return failWhy("bash", wildcard.reason);
          }
          if (!approved) {
            const reason = wildcard.reason.replace(/^Asks: /, "");
            return failWhy("bash", `Refused: the owner did not approve this call. ${reason}`);
          }
        }
        if (verdict.decision === "ask" && !approved) {
          const reason = verdict.reason.replace(/^Asks: /, "");
          return failWhy("bash", `Refused: the owner did not approve this call. ${reason}`);
        }
        let stat;
        try {
          stat = statSync(ctx.cwd);
        } catch {
          return failWhy("bash", `Refused: the folder of the project is gone: ${ctx.cwd}.`);
        }
        if (!stat.isDirectory()) {
          return failWhy("bash", `Refused: the folder of the project is not a folder: ${ctx.cwd}.`);
        }
        if (ctx.signal.aborted) {
          return failWhy("bash", "Cancelled: the turn was stopped before the command ran.");
        }
        return await runShell(command.value, ctx, timeout.value, envSource);
      } catch (error) {
        return failWhy("bash", `The command failed: ${messageOf(error)}.`);
      }
    },
  };
}

/** The tool of shell: bash. */
export function createShellTool(options: {
  /**
   * Kept for the shape of the callers (the adapter of the built-in agent
   * passes the setting): the setting is read by the loop, which applies
   * P2-r under "never" with `approved = true` (Ruling P2-z). No reader here.
   */
  approvals?: () => "ask" | "never";
  env?: Record<string, string | undefined>;
  /** The files of credentials of the agents, answered by their adapters. */
  credentialFiles?: readonly string[];
}): AgentTool {
  void options.approvals;
  return bashTool(options.env ?? process.env, options.credentialFiles ?? []);
}
