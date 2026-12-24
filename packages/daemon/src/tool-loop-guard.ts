/**
 * Stops a model that repeats itself, on the model of the loop guard of OpenJarvis
 * (`agents/loop_guard.py`): an action called again with the same arguments is refused. Two
 * limits, because all repeats are not alike: an order is never wanted twice, while a screen
 * action may be repeated on purpose. Tools that only read stay free: asking again for a state
 * that changes is how a model waits.
 */

/** Tools that change nothing by themselves; `list_actions` only aligns a card on its session. */
const READING_TOOLS: ReadonlySet<string> = new Set([
  "list_projects",
  "list_sessions",
  "read_session_progress",
  "get_git_diff",
  "get_weather",
  "computer_status",
  "computer_list_apps",
  "computer_list_windows",
  "computer_read_ui",
  "computer_find_elements",
  "computer_screenshot",
  "list_schedules",
  "list_hooks",
  "list_commands",
  "list_actions",
]);

/** Identical calls of a screen action that still run; the one after is refused. */
export const MAX_IDENTICAL_ACTION_CALLS = 3;

/**
 * The tools that give an order, and how many identical calls are wanted: one. Sending the same
 * order twice, starting the same session twice or creating the same task twice is a model gone
 * round in circles.
 */
export const ORDER_TOOLS: Readonly<Record<string, number>> = {
  create_session: 1,
  delegate: 1,
  save_skill: 1,
  promote_learned_skill: 1,
  create_subagent: 1,
  set_goal: 1,
  continue_session: 1,
  send_order: 1,
  approve_request: 1,
  deny_request: 1,
  close_session: 1,
  archive_session: 1,
  create_schedule: 1,
  create_hook: 1,
  delete_hook: 1,
  create_command: 1,
  delete_command: 1,
  create_action: 1,
  set_schedule_enabled: 1,
  delete_schedule: 1,
};

export interface LoopVerdict {
  blocked: boolean;
  reason: string;
}

/** The arguments in a fixed order, so two calls with the same ones are the same call. */
function callKey(toolName: string, args: Record<string, unknown>): string {
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(args ?? {}).sort()) sorted[key] = args[key];
  return `${toolName}:${JSON.stringify(sorted)}`;
}

export class ToolLoopGuard {
  private readonly counts = new Map<string, number>();

  /** Starts counting again, as each message of the user must. */
  reset(): void {
    this.counts.clear();
  }

  /** Counts the call, and says whether it may run. */
  check(toolName: string, args: Record<string, unknown>): LoopVerdict {
    if (READING_TOOLS.has(toolName)) return { blocked: false, reason: "" };
    const wanted = ORDER_TOOLS[toolName] ?? MAX_IDENTICAL_ACTION_CALLS;
    const key = callKey(toolName, args);
    const count = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, count);
    if (count <= wanted) return { blocked: false, reason: "" };
    return {
      blocked: true,
      reason: `Refused: "${toolName}" was already called ${wanted} time${wanted > 1 ? "s" : ""} with these arguments. Do not call it again: answer the user with what you have.`,
    };
  }
}
