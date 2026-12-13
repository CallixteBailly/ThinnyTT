import type { SessionMessage, ToolStatus } from "@thinnytt/shared";
import { describeTool } from "./toolPresentation";
import { isToolMessage } from "./transcript";

/**
 * Task board view model: what the agent has planned, asked and delegated, read from the tool
 * calls of a session. Pure functions, so they stay easy to test.
 *
 * Three ways of writing tasks are read:
 * - a whole list in one call (TodoWrite and its cousins): the newest list replaces the older;
 * - one task per call, found again by its wording (task_create / task_update of other agents);
 * - one task per call with a number the tool gives back (Claude Code's TaskCreate / TaskUpdate).
 */

export type TaskStatus = "pending" | "in_progress" | "completed";

export interface TaskItem {
  id: string;
  content: string;
  status: TaskStatus;
  /** Present continuous form shown while the task runs ("Running the tests"). */
  activeForm: string | null;
  /** Description written when the task was created. */
  description: string | null;
  /** Number the agent's tool gave the task, when it works with numbers ("1"). */
  agentId: string | null;
}

export interface TaskAgentCall {
  id: string;
  /** Sub-agent or model named by the call, when the input carries it. */
  name: string | null;
  description: string | null;
  status: ToolStatus | null;
}

export interface TaskQuestionOption {
  label: string;
  description: string | null;
}

export interface TaskQuestion {
  id: string;
  question: string;
  header: string | null;
  multiSelect: boolean;
  options: TaskQuestionOption[];
}

export interface TaskPlan {
  id: string;
  /** The plan as the agent wrote it (Markdown). */
  markdown: string;
  status: ToolStatus | null;
}

export interface TaskBoard {
  /** The current list, in the order the agent gave it. */
  tasks: TaskItem[];
  /** Id of the call that last changed the list. */
  tasksSourceId: string | null;
  plan: TaskPlan | null;
  questions: TaskQuestion[];
  agents: TaskAgentCall[];
}

export const EMPTY_TASK_BOARD: TaskBoard = {
  tasks: [],
  tasksSourceId: null,
  plan: null,
  questions: [],
  agents: [],
};

function text(value: unknown): string {
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

const CREATED_TASK = /Task #(\S+?) created/i;

/** The number a creating call gave its task, read from what the tool answered. */
export function createdTaskId(output: string | null | undefined): string | null {
  const match = (output ?? "").match(CREATED_TASK);
  return match ? match[1]!.replace(/[.:,;]+$/, "") : null;
}

export function normalizeTaskStatus(value: unknown): TaskStatus {
  const raw = typeof value === "string" ? value.trim().toLowerCase().replace(/[\s-]+/g, "_") : "";
  if (raw === "completed" || raw === "complete" || raw === "done") return "completed";
  if (raw === "in_progress" || raw === "inprogress" || raw === "running" || raw === "active" || raw === "doing") {
    return "in_progress";
  }
  return "pending";
}

/** One task out of a TodoWrite item or a task_create / task_update argument. */
function readTask(raw: unknown, id: string, agentId: string | null = null): TaskItem | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const content = text(record.content) || text(record.subject) || text(record.title) || text(record.task);
  if (!content) return null;
  return {
    id,
    content,
    status: normalizeTaskStatus(record.status),
    activeForm: text(record.activeForm) || text(record.active_form) || null,
    description: text(record.description) || null,
    agentId,
  };
}

/** Tool name without its case, spaces or dashes: ExitPlanMode and exit_plan_mode read the same. */
function toolKey(name: string | null | undefined): string {
  return (name ?? "").trim().toLowerCase().replace(/^mcp__[^_]+__/, "").replace(/[\s-]+/g, "_");
}

function readQuestions(input: Record<string, unknown> | null, id: string): TaskQuestion[] {
  if (!input || !Array.isArray(input.questions)) return [];
  const questions: TaskQuestion[] = [];
  for (const [index, raw] of input.questions.entries()) {
    if (!raw || typeof raw !== "object") continue;
    const record = raw as Record<string, unknown>;
    const question = text(record.question);
    if (!question) continue;
    const options: TaskQuestionOption[] = [];
    for (const option of Array.isArray(record.options) ? record.options : []) {
      // An option is an object with a label; anything else is not one.
      if (!option || typeof option !== "object") continue;
      const item = option as Record<string, unknown>;
      const label = text(item.label);
      if (label) options.push({ label, description: text(item.description) || null });
    }
    questions.push({
      id: `${id}-q${index}`,
      question,
      header: text(record.header) || null,
      multiSelect: record.multiSelect === true,
      options,
    });
  }
  return questions;
}

/** Reads the plan out of an ExitPlanMode call: a Markdown string, or a structured plan object. */
export function readPlan(input: Record<string, unknown> | null): string | null {
  if (!input) return null;
  const direct = text(input.plan) || text(input.plans) || text(input.markdown);
  if (direct) return direct;
  const plan = input.plan;
  if (plan && typeof plan === "object" && !Array.isArray(plan)) {
    const record = plan as Record<string, unknown>;
    const steps = Array.isArray(record.steps) ? record.steps : null;
    if (steps) {
      const lines = steps
        .map((step, index) => {
          if (typeof step === "string") return step.trim() ? `${index + 1}. ${step.trim()}` : null;
          if (step && typeof step === "object") {
            const item = step as Record<string, unknown>;
            const heading = text(item.step) || text(item.title) || text(item.name);
            const detail = text(item.description) || text(item.details);
            return heading ? `${index + 1}. ${heading}${detail ? `: ${detail}` : ""}` : null;
          }
          return null;
        })
        .filter((line): line is string => line !== null);
      return lines.length > 0 ? lines.join("\n") : null;
    }
  }
  return null;
}

/**
 * Builds the board from the transcript. A call that carries a whole list replaces the list;
 * a call that carries one task creates it or, when it names an existing task, updates it.
 */
export function buildTaskBoard(messages: SessionMessage[]): TaskBoard {
  let tasks: TaskItem[] = [];
  let tasksSourceId: string | null = null;
  // Held in an object: the plan is replaced and completed from inside the loop.
  const state: { plan: TaskPlan | null } = { plan: null };
  const questions: TaskQuestion[] = [];
  const agents: TaskAgentCall[] = [];

  for (const message of messages) {
    if (!isToolMessage(message)) continue;
    const presentation = describeTool(message.toolName, message.toolInput);
    const input = presentation.input;
    const key = toolKey(message.toolName);

    if (key === "exitplanmode" || key === "exit_plan_mode" || key === "propose_plan") {
      const markdown = readPlan(input);
      // The call and its result share a tool call id: keep the outcome of the result.
      if (markdown) {
        state.plan = { id: message.toolCallId ?? message.id, markdown, status: message.toolStatus ?? null };
      } else if (state.plan && message.toolStatus && message.toolCallId === state.plan.id) {
        state.plan = { ...state.plan, status: message.toolStatus };
      }
      continue;
    }

    if (key === "askuserquestion" || key === "ask_user_question" || key === "ask_question") {
      questions.push(...readQuestions(input, message.id));
      continue;
    }

    if (presentation.category !== "todo") {
      if (presentation.category === "agent" && input) {
        agents.push({
          id: message.id,
          name: presentation.agentName,
          description: text(input.description) || text(input.task) || text(input.prompt) || null,
          status: message.toolStatus ?? null,
        });
      }
      continue;
    }
    if (!input) continue;

    const list = input.todos ?? input.items ?? input.tasks;
    if (Array.isArray(list)) {
      const next: TaskItem[] = [];
      for (const [index, raw] of list.entries()) {
        const item = readTask(raw, `${message.id}-${index}`);
        if (item) next.push(item);
      }
      tasks = next;
      tasksSourceId = message.id;
      continue;
    }

    // What follows changes one task: by the number the agent's tool gave it, by its wording, or both.
    const taskId = text(input.taskId) || text(input.id) || null;
    const wording = text(input.subject) || text(input.content) || text(input.title) || text(input.task);
    const isUpdate = key === "task_update" || key === "taskupdate" || key === "update_task";
    const replace = (target: TaskItem, patch: Record<string, unknown>) => {
      const updated = readTask({ ...target, ...patch }, target.id, target.agentId);
      if (!updated) return;
      tasks = tasks.map((task) => (task.id === target.id ? updated : task));
      tasksSourceId = message.id;
    };

    if (!wording) {
      // A change that only names the task ("taskId", "status"): unknown numbers are ignored.
      const target = taskId === null ? undefined : tasks.find((task) => task.agentId === taskId);
      if (target) replace(target, input);
      continue;
    }

    if (isUpdate) {
      // An update with a wording: the task it changes is found by its number, else by what it says.
      const target =
        (taskId !== null ? tasks.find((task) => task.agentId === taskId) : undefined) ??
        tasks.find((task) => task.content === wording);
      if (target) {
        replace(target, input);
      } else {
        const added = readTask(input, message.id, null);
        if (added) {
          tasks = [...tasks, added];
          tasksSourceId = message.id;
        }
      }
      continue;
    }

    // A created task: its number comes from what the tool answered, on this row or the result's.
    const created = createdTaskId(message.toolOutput) ?? taskId;
    const item = readTask(input, message.id, created);
    if (!item) continue;
    const existing =
      created !== null
        ? tasks.findIndex((task) => task.agentId === created)
        : tasks.findIndex((task) => task.agentId === null && task.content === item.content);
    if (existing >= 0) {
      tasks = tasks.map((task, index) => (index === existing ? { ...item, id: task.id } : task));
    } else {
      tasks = [...tasks, item];
    }
    tasksSourceId = message.id;
  }

  return { tasks, tasksSourceId, plan: state.plan, questions, agents };
}

export function countCompleted(tasks: TaskItem[]): number {
  return tasks.filter((task) => task.status === "completed").length;
}
