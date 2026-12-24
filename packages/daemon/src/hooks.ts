import type {
  AgentType, HookAction, HookEventName, HookFireOutcome, HookRecord, ScheduleRecord, ScheduleRun, ServerEvent, SessionRecord,
} from "@thinnytt/shared";
import type { ThinnyDatabase } from "./db";
import { maskSecrets } from "./harness-inventory";
import { runLocalCommand } from "./local-command";
import { commandProblem } from "./computer-use-command";

export interface HookContext {
  session: SessionRecord | null;
  projectId: string | null;
  agentType: AgentType;
  summary: string;
  key: string;
}

type Order = Extract<HookAction, { kind: "order" }>;

interface HookHost {
  db: ThinnyDatabase;
  now(): number;
  workspace(): string;
  order(action: Order, context: HookContext, title: string, active: () => boolean): Promise<string>;
}

const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function matches(hook: HookRecord, context: HookContext) {
  const { projectId, agentType, summaryContains } = hook.conditions;
  return (!projectId || projectId === context.projectId) && (!agentType || agentType === context.agentType) &&
    (!summaryContains || fold(context.summary).includes(fold(summaryContains)));
}

export class HookRunner {
  notify?: (text: string) => Promise<number>;
  private readonly statuses = new Map<string, SessionRecord["status"]>();
  private readonly pending = new Set<Promise<void>>();
  private readonly controller = new AbortController();

  constructor(private readonly host: HookHost) {}

  async settle() {
    while (this.pending.size) await Promise.all([...this.pending]);
  }

  async stop() {
    this.controller.abort();
    await this.settle();
  }

  onDaemonEvent(event: ServerEvent) {
    if (event.type === "session.deleted") this.statuses.delete(event.payload.id);
    if (event.type !== "session.updated") return;
    const session = event.payload;
    const previous = this.statuses.get(session.id);
    this.statuses.set(session.id, session.status);
    // Initial discovery, metadata refreshes and a return from approval are not new turns.
    if (!previous || previous === session.status) return;
    if (session.status === "running" && session.origin === "managed" && previous !== "waiting_approval") {
      this.sessionEvent("session.started", session);
    } else if (session.status === "waiting_approval") {
      this.sessionEvent("session.waiting", session);
    } else if (session.status === "completed" || session.status === "error") {
      this.sessionEvent(session.status === "completed" ? "session.completed" : "session.failed", session);
      if (session.parentSessionId) {
        const parent = this.host.db.getSession(session.parentSessionId);
        if (parent?.origin === "managed") {
          this.sessionEvent("subagent.done", { ...session, hookDepth: parent.hookDepth });
        }
      }
    }
  }

  sessionEvent(event: HookEventName, session: SessionRecord) {
    const { id, agentType, projectId, lastSummary: summary } = session;
    this.trigger(event, { session, agentType, projectId, summary, key: [event, id, session.statusSince ?? session.updatedAt].join(":") });
  }

  scheduleEvent(schedule: ScheduleRecord, run: ScheduleRun) {
    if (run.reason !== "missed" && run.status !== "completed") return;
    const event = run.status === "completed" ? "schedule.done" : "schedule.missed";
    this.trigger(event, {
      session: run.sessionId ? this.host.db.getSession(run.sessionId) : null,
      summary: schedule.title, projectId: schedule.projectId, agentType: schedule.agentType,
      key: [event, schedule.id, run.scheduledFor].join(":"),
    });
  }

  trigger(event: HookEventName, context: HookContext) {
    const { db } = this.host;
    if (this.controller.signal.aborted) return;
    const hooks = db.automations.hooks(event);
    if (!hooks.length || !db.getSettings().hooksEnabled) return;
    for (const hook of hooks) {
      if (!hook.enabled || !matches(hook, context)) continue;
      const { action } = hook;
      if (action.kind === "order" && ((context.session?.hookDepth ?? 0) >= 2 ||
          (action.target === "same" && !context.session))) continue;
      const id = db.automations.reserve(hook, context.key, context.session?.id ?? null, this.host.now());
      if (!id) continue;
      const work = Promise.resolve().then(() => this.execute(hook, context))
        .catch((error: unknown) => ({
          kind: action.kind,
          ok: false,
          detail: maskSecrets(error instanceof Error ? error.message : "Action failed").slice(-500) || "Action failed",
        }))
        .then(outcome => db.automations.finish(id, outcome))
        .catch(() => { /* The daemon may already be closing its store. */ })
        .finally(() => this.pending.delete(work));
      this.pending.add(work);
    }
  }

  private async execute(hook: HookRecord, context: HookContext): Promise<HookFireOutcome> {
    const { db } = this.host;
    const { signal } = this.controller;
    const active = () => !signal.aborted && db.getSettings().hooksEnabled &&
      db.automations.hook(hook.id)?.updatedAt === hook.updatedAt && !!db.automations.hook(hook.id)?.enabled;
    const { action } = hook;
    const { kind } = action;
    if (!active()) return { kind, ok: false, detail: "Disabled before delivery" };
    switch (action.kind) {
      case "notify": {
        if (!this.notify) return { kind, ok: false, detail: "No notification channel" };
        const sent = await this.notify(action.text);
        return { kind, ok: true, detail: sent ? "Assistant and Telegram" : "Assistant" };
      }
      case "note":
        db.addAssistantFactItem({ text: action.text, projectId: context.projectId, source: "auto", stage: "observed" });
        return { kind, ok: true };
      case "order": {
        const sessionId = await this.host.order(action, context, hook.name, active);
        return { kind, ok: true, sessionId };
      }
      case "command": {
        const cwd = context.projectId ? db.getProject(context.projectId)?.path : this.host.workspace();
        if (!cwd) return { kind, ok: false, detail: "Project folder missing" };
        return runHookCommand(action.command, cwd, signal);
      }
    }
  }
}

export async function runHookCommand(command: string, cwd: string, signal?: AbortSignal, timeoutMs = 120_000): Promise<HookFireOutcome> {
  const problem = commandProblem(command);
  if (problem || signal?.aborted) return { kind: "command", ok: false, detail: problem ?? "Stopped" };
  const deadline = Number.isFinite(timeoutMs) ? Math.max(1, Math.min(120_000, timeoutMs)) : 120_000;
  const result = await runLocalCommand(command, cwd, deadline, signal);
  return {
    kind: "command", ok: result.code === 0 && !result.timedOut, exitCode: result.code,
    output: maskSecrets(result.output).slice(-2000),
    detail: result.timedOut ? "Command timed out" : signal?.aborted ? "Stopped" : undefined,
  };
}
