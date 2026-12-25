import { describe, expect, test } from "bun:test";
import type { ScheduleRecord, ScheduleRun, SessionMessage } from "@thinnytt/shared";
import { formatCost, formatTokens } from "../src/components/chat/ContextView";
import { commandMatches, looksLikeCommand } from "../src/components/chat/commands";
import { describeCommand } from "../src/components/chat/FollowUpComposer";
import { cleanDiffPath, summarizeDiff } from "../src/components/chat/diffSummary";
import { buildTaskBoard, createdTaskId, normalizeTaskStatus, readPlan } from "../src/components/chat/tasks";
import { tr } from "../src/i18n";
import { describeNextRun, describeRun, describeTarget, describeTiming, runStatusClass, shortWeekday } from "../src/scheduleLabels";
import { localInputToIso, timingFromForm } from "../src/scheduleForm";
import { splitSnippet } from "../src/searchHighlight";

const at = "2026-12-03T10:00:00.000Z";

function tool(
  id: string,
  name: string | null,
  input: unknown,
  status: "running" | "success" | "failed" | null = "success",
  output: string | null = null
): SessionMessage {
  return {
    id,
    sessionId: "s1",
    role: "assistant",
    kind: "tool_call",
    content: "",
    toolName: name,
    toolInput: input === undefined ? null : JSON.stringify(input),
    toolOutput: output,
    toolStatus: status,
    toolCallId: id,
    createdAt: at,
  };
}

const plain = (id: string, content: string, status: "pending" | "in_progress" | "completed") => ({
  id,
  content,
  status,
  activeForm: null,
  description: null,
  agentId: null,
});

describe("Task board", () => {
  test("follows the task list the agent writes, list after list", () => {
    const board = buildTaskBoard([
      tool("t1", "TodoWrite", {
        todos: [
          { content: "Read the config", status: "completed", activeForm: "Reading the config" },
          { content: "Fix the parser", status: "in_progress", activeForm: "Fixing the parser" },
          { content: "Run the tests", status: "pending" },
        ],
      }),
    ]);
    expect(board.tasks).toEqual([
      { ...plain("t1-0", "Read the config", "completed"), activeForm: "Reading the config" },
      { ...plain("t1-1", "Fix the parser", "in_progress"), activeForm: "Fixing the parser" },
      plain("t1-2", "Run the tests", "pending"),
    ]);
    expect(board.tasksSourceId).toBe("t1");

    // A newer full list replaces the previous one: a task the agent dropped is gone.
    const next = buildTaskBoard([
      tool("t1", "TodoWrite", { todos: [{ content: "Old", status: "completed" }] }),
      tool("t2", "TodoWrite", { todos: [{ content: "New", status: "pending" }] }),
    ]);
    expect(next.tasks.map((task) => task.content)).toEqual(["New"]);
    expect(next.tasksSourceId).toBe("t2");
  });

  test("follows the tasks Claude Code numbers itself (TaskCreate, then TaskUpdate)", () => {
    // The calls and their answers exactly as the Claude adapter stored them.
    const board = buildTaskBoard([
      tool("c1", "TaskCreate", { activeForm: "Lecture de notes.md", description: "Lire le fichier notes.md", subject: "Lire notes.md" }, "success", "Task #1 created successfully: Lire notes.md"),
      tool("c2", "TaskCreate", { activeForm: "Affichage du README", description: "Exécuter la commande shell cat", subject: "Afficher le README via cat" }, "success", "Task #2 created successfully: Afficher le README via cat"),
      tool("u1", "TaskUpdate", { status: "in_progress", taskId: "1" }, "success", "Updated task #1 status"),
      tool("u2", "TaskUpdate", { status: "completed", taskId: "1" }, "success", "Updated task #1 status"),
      tool("u3", "TaskUpdate", { status: "in_progress", taskId: "9" }, "success", "Updated task #9 status"),
      tool("r1", "Read", { file_path: "notes.md" }),
    ]);
    expect(board.tasks).toEqual([
      { id: "c1", content: "Lire notes.md", status: "completed", activeForm: "Lecture de notes.md", description: "Lire le fichier notes.md", agentId: "1" },
      { id: "c2", content: "Afficher le README via cat", status: "pending", activeForm: "Affichage du README", description: "Exécuter la commande shell cat", agentId: "2" },
    ]);
    expect(board.tasksSourceId).toBe("u2");
    expect(createdTaskId("Task #12 created successfully: x")).toBe("12");
    expect(createdTaskId("Task #7 created: y")).toBe("7");
    expect(createdTaskId("Updated task #1 status")).toBeNull();
    expect(createdTaskId(null)).toBeNull();
  });

  test("merges a single task by its wording", () => {
    const board = buildTaskBoard([
      tool("a", "task_create", { subject: "Write the docs", status: "pending" }),
      tool("b", "task_create", { subject: "Ship it", status: "pending" }),
      tool("c", "task_update", { subject: "Write the docs", status: "completed" }),
      tool("d", "task_update", { id: 7, status: "done" }),
    ]);
    expect(board.tasks).toEqual([
      plain("a", "Write the docs", "completed"),
      plain("b", "Ship it", "pending"),
    ]);
  });

  test("reads the plan, the questions and the invoked agents", () => {
    const board = buildTaskBoard([
      { id: "p1", sessionId: "s1", role: "assistant", kind: "tool_call", content: "", toolName: "ExitPlanMode", toolInput: JSON.stringify({ plan: "## Overview\n\nRewrite the parser." }), toolStatus: "success", toolCallId: "p1", createdAt: at },
      tool("q1", "AskUserQuestion", {
        questions: [
          {
            question: "Which format?",
            header: "Format",
            multiSelect: false,
            options: [
              { label: "JSON", description: "Simple" },
              { label: "YAML" },
              { label: "" },
              "nope",
            ],
          },
          { header: "Broken" },
        ],
      }),
      tool("ag1", "Task", { subagent_type: "code-reviewer", description: "Review the parser" }, "running"),
      tool("ag2", "mcp__tools__spawn_agent", { description: "Explore the repo" }, "failed"),
      tool("r1", "Read", { file_path: "src/a.ts" }),
    ]);
    expect(board.plan).toEqual({ id: "p1", markdown: "## Overview\n\nRewrite the parser.", status: "success" });
    expect(board.questions).toEqual([
      {
        id: "q1-q0",
        question: "Which format?",
        header: "Format",
        multiSelect: false,
        options: [
          { label: "JSON", description: "Simple" },
          { label: "YAML", description: null },
        ],
      },
    ]);
    expect(board.agents).toEqual([
      { id: "ag1", name: "code-reviewer", description: "Review the parser", status: "running" },
      { id: "ag2", name: null, description: "Explore the repo", status: "failed" },
    ]);
  });

  test("keeps the outcome of a plan whose result comes as its own entry", () => {
    const board = buildTaskBoard([
      tool("p1", "ExitPlanMode", { plan: "1. Do it" }, "running"),
      { id: "p1r", sessionId: "s1", role: "tool", kind: "tool_result", content: "", toolName: "ExitPlanMode", toolInput: null, toolStatus: "failed", toolCallId: "p1", createdAt: at },
    ]);
    expect(board.plan).toEqual({ id: "p1", markdown: "1. Do it", status: "failed" });
  });

  test("turns a structured plan into a numbered list and reads every status spelling", () => {
    expect(
      readPlan({
        plan: {
          steps: [
            { step: "Read", description: "everything" },
            { title: "Fix" },
            "Plain step",
            42,
          ],
        },
      })
    ).toBe("1. Read: everything\n2. Fix\n3. Plain step");
    expect(readPlan({ plan: { steps: [] } })).toBeNull();
    expect(readPlan({})).toBeNull();
    expect(["completed", "COMPLETE", "done", "Done"].map(normalizeTaskStatus)).toEqual(["completed", "completed", "completed", "completed"]);
    expect(["in_progress", "in-progress", "RUNNING", "active", "", undefined, 3].map(normalizeTaskStatus)).toEqual([
      "in_progress",
      "in_progress",
      "in_progress",
      "in_progress",
      "pending",
      "pending",
      "pending",
    ]);
  });
});

describe("Deliverables of a diff", () => {
  const diff = [
    "diff --git a/src/app.ts b/src/app.ts",
    "index 1111111..2222222 100644",
    "--- a/src/app.ts",
    "+++ b/src/app.ts",
    "@@ -1,4 +1,5 @@",
    " keep",
    "-old line",
    "+new line",
    "+another",
    " context",
    "diff --git a/README.md b/README.md",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/README.md",
    "@@ -0,0 +1,2 @@",
    "+# Title",
    "+Text",
    "diff --git a/old/poem.txt b/old/poem.txt",
    "deleted file mode 100644",
    "--- a/old/poem.txt",
    "+++ /dev/null",
    "@@ -1 +0,0 @@",
    "-gone",
    "\\ No newline at end of file",
    'diff --git "a/with space\\303\\251.png" "b/with space\\303\\251.png"',
    "Binary files a/with space\\303\\251.png and b/with space\\303\\251.png differ",
    "diff --git a/src/deep/nested/file.ts b/src/deep/nested/file.ts",
    "--- a/src/deep/nested/file.ts",
    "+++ b/src/deep/nested/file.ts",
    "@@ -3 +3 @@",
    "-let a = --not-a-header",
    "+++ not a header",
  ].join("\n");

  test("lists each file with its gained and lost lines", () => {
    const summary = summarizeDiff(diff);
    expect(summary.files).toEqual([
      { path: "src/app.ts", additions: 2, deletions: 1, binary: false, created: false, deleted: false },
      { path: "README.md", additions: 2, deletions: 0, binary: false, created: true, deleted: false },
      { path: "old/poem.txt", additions: 0, deletions: 1, binary: false, created: false, deleted: true },
      { path: "with spaceé.png", additions: 0, deletions: 0, binary: true, created: false, deleted: false },
      { path: "src/deep/nested/file.ts", additions: 1, deletions: 1, binary: false, created: false, deleted: false },
    ]);
    // Inside a hunk a line is content whatever it starts with: "+++ not a header" is an added line.
    expect(summary.additions).toBe(5);
    expect(summary.deletions).toBe(3);
  });

  test("reads nothing from an empty or foreign text", () => {
    expect(summarizeDiff("")).toEqual({ files: [], additions: 0, deletions: 0 });
    expect(summarizeDiff("+ not a diff\n- at all").files).toEqual([]);
    expect(cleanDiffPath('"a b/c.png"')).toBe("a b/c.png");
    expect(cleanDiffPath("plain.ts")).toBe("plain.ts");
  });
});

describe("Slash commands of the composer", () => {
  test("tells a command from an order", () => {
    expect(looksLikeCommand("/pause")).toBe(true);
    expect(looksLikeCommand(" /goal fix the login ")).toBe(true);
    expect(looksLikeCommand("/a/b")).toBe(false);
    expect(looksLikeCommand("look at /tmp/x")).toBe(false);
    expect(looksLikeCommand("hello")).toBe(false);
    expect(looksLikeCommand("/")).toBe(false);
  });

  test("suggests the commands whose name starts with what is typed", () => {
    const commands = [
      { name: "goal", usage: "/goal <objective>", description: "Give the session an objective" },
      { name: "pause", usage: "/pause", description: "Pause the objective" },
      { name: "resume", usage: "/resume", description: "Resume the objective" },
      { name: "retry", usage: "/retry [order]", description: "Retry the failed turn" },
    ];
    expect(commandMatches("/", commands).map((command) => command.name)).toEqual(["goal", "pause", "resume", "retry"]);
    expect(commandMatches("/re", commands).map((command) => command.name)).toEqual(["resume", "retry"]);
    expect(commandMatches("/RE", commands).map((command) => command.name)).toEqual(["resume", "retry"]);
    // A fully typed name closes the list: Enter runs it. Once anything follows, the list is gone too.
    expect(commandMatches("/pause", commands)).toEqual([]);
    expect(commandMatches("/PAUSE", commands)).toEqual([]);
    expect(commandMatches("/retry now", commands)).toEqual([]);
    expect(commandMatches("fix /it", commands)).toEqual([]);
    expect(commandMatches("/zzz", commands)).toEqual([]);
  });

  test("names the commands in the language of the interface", () => {
    const t = (key: Parameters<typeof tr>[2]) => tr("fr", key);
    expect(describeCommand({ name: "goal", usage: "/goal <objective>", description: "English" }, t)).toEqual({
      usage: "/goal <objectif>",
      description: "Donner un objectif à la session : elle y travaille par tours jusqu'à l'atteindre.",
    });
    expect(describeCommand({ name: "stop", usage: "/stop", description: "English" }, t).description).toBe(
      "Interrompre le tour en cours."
    );
    // A command the interface does not know keeps what the daemon says.
    expect(describeCommand({ name: "custom", usage: "/custom", description: "From the daemon" }, (key) => tr("en", key))).toEqual({
      usage: "/custom",
      description: "From the daemon",
    });
  });
});

describe("Search extracts", () => {
  test("splits an extract into plain and matched stretches", () => {
    expect(splitSnippet("the [[weekly]] report and the [[date filter]] fail")).toEqual([
      { type: "text", value: "the " },
      { type: "match", value: "weekly" },
      { type: "text", value: " report and the " },
      { type: "match", value: "date filter" },
      { type: "text", value: " fail" },
    ]);
    expect(splitSnippet("[[start]]")).toEqual([{ type: "match", value: "start" }]);
    expect(splitSnippet("a [[ lone marker")).toEqual([{ type: "text", value: "a [[ lone marker" }]);
    expect(splitSnippet("an ]] orphan")).toEqual([{ type: "text", value: "an ]] orphan" }]);
    expect(splitSnippet("")).toEqual([]);
    expect(splitSnippet("[[]] empty")).toEqual([
      { type: "match", value: "" },
      { type: "text", value: " empty" },
    ]);
  });
});

describe("Scheduled tasks in words", () => {
  test("names each rhythm in both languages", () => {
    expect(describeTiming({ kind: "every", everyMinutes: 30 }, "fr")).toBe("Toutes les 30 min");
    expect(describeTiming({ kind: "every", everyMinutes: 120 }, "en")).toBe("Every 2 h");
    expect(describeTiming({ kind: "every", everyMinutes: 60 * 48 }, "fr")).toBe("Tous les 2 j");
    expect(describeTiming({ kind: "daily", time: "09:00" }, "en")).toBe("Every day at 09:00");
    expect(describeTiming({ kind: "daily", time: "09:00" }, "fr")).toBe("Chaque jour à 09:00");
    expect(describeTiming({ kind: "weekly", weekdays: [1, 5], time: "18:30" }, "fr")).toBe(
      `Le ${shortWeekday(1, "fr")} et ${shortWeekday(5, "fr")} à 18:30`
    );
    expect(shortWeekday(1, "en")).toBe("Mon");
    expect(shortWeekday(7, "en")).toBe("Sun");
    expect(describeTiming({ kind: "once", at: "2026-12-03T18:30:00.000Z" }, "en")).toMatch(/^On \d{1,2} Dec at \d{2}:\d{2}$/);
    expect(describeTiming({ kind: "once", at: "not a date" }, "en")).toBe("Once");
    expect(describeTarget("new", "fr")).toBe("Une nouvelle session à chaque exécution");
    expect(describeTarget("reuse", "en")).toBe("The same session on each run");
  });

  test("says when the next run is, and why there is none", () => {
    const now = Date.parse("2026-12-03T10:00:00.000Z");
    const base: ScheduleRecord = {
      id: "s1",
      title: "Nightly",
      prompt: "Run",
      agentType: "claude",
      projectId: null,
      cwd: "/tmp",
      timing: { kind: "every", everyMinutes: 60 },
      target: "reuse",
      enabled: true,
      sessionId: null,
      lastRunAt: null,
      nextRunAt: "2026-12-03T11:30:00.000Z",
      runCount: 0,
      createdAt: at,
      updatedAt: at,
    };
    // The comma after the weekday is the glue of ICU (none on a Mac, one on the Linux of the
    // continuous integration): the promise is the day and the hour in the words of the language.
    expect(describeNextRun(base, "en", now)).toMatch(/^Today at \d{2}:\d{2}$/);
    expect(describeNextRun({ ...base, nextRunAt: "2026-12-05T11:30:00.000Z" }, "en", now)).toMatch(
      /^(Fri|Sat),? \d{1,2} Dec at \d{2}:\d{2}$/,
    );
    expect(describeNextRun({ ...base, nextRunAt: "2026-12-03T09:59:40.000Z" }, "en", now)).toBe("Now");
    expect(describeNextRun({ ...base, nextRunAt: "2026-12-03T08:00:00.000Z" }, "en", now)).toMatch(/^Overdue \(.*\)$/);
    expect(describeNextRun({ ...base, enabled: false }, "en", now)).toBe("Paused");
    expect(describeNextRun({ ...base, nextRunAt: null }, "fr", now)).toBe("Terminée");
  });

  test("names the outcome of a run", () => {
    const run = { id: "r", scheduleId: "s1", scheduledFor: at, sessionId: null, error: null, createdAt: at } as ScheduleRun;
    expect(describeRun({ ...run, status: "completed" } as ScheduleRun, "fr")).toBe("Exécutée");
    expect(describeRun({ ...run, status: "skipped" } as ScheduleRun, "en")).toBe("Skipped");
    expect(describeRun({ ...run, status: "failed" } as ScheduleRun, "fr")).toBe("Échec");
    expect(runStatusClass({ ...run, status: "failed" } as ScheduleRun)).toBe("t-error");
    expect(runStatusClass({ ...run, status: "skipped" } as ScheduleRun)).toBe("t-idle");
    expect(runStatusClass({ ...run, status: "completed" } as ScheduleRun)).toBe("t-completed");
  });
});

describe("Rhythm form", () => {
  const fields = { everyMinutes: "90", time: "09:30", onceAt: "2026-12-31T23:00", weekdays: [5, 1] };

  test("builds the timing of each rhythm", () => {
    expect(timingFromForm("every", fields)).toEqual({ kind: "every", everyMinutes: 90 });
    expect(timingFromForm("daily", fields)).toEqual({ kind: "daily", time: "09:30" });
    expect(timingFromForm("weekly", fields)).toEqual({ kind: "weekly", weekdays: [1, 5], time: "09:30" });
    expect(timingFromForm("once", fields)?.kind).toBe("once");
    // The field of a datetime-local is read in the local time zone: the same instant comes back.
    expect(timingFromForm("once", fields)).toEqual({ kind: "once", at: new Date("2026-12-31T23:00").toISOString() });
  });

  test("waits for the field a rhythm needs", () => {
    expect(timingFromForm("every", { ...fields, everyMinutes: " " })).toBeNull();
    expect(timingFromForm("daily", { ...fields, time: "" })).toBeNull();
    expect(timingFromForm("weekly", { ...fields, weekdays: [] })).toBeNull();
    expect(timingFromForm("once", { ...fields, onceAt: "" })).toBeNull();
    expect(localInputToIso("garbage")).toBeNull();
  });
});

describe("Consumption figures", () => {
  test("writes token counts and costs the way the interface shows them", () => {
    expect(formatTokens(1234567, "fr")).toBe("1\u202f234\u202f567");
    expect(formatTokens(1234567, "en")).toBe("1,234,567");
    expect(formatTokens(12.6, "en")).toBe("13");
    expect(formatCost(null, "en")).toBeNull();
    expect(formatCost(Number.NaN, "en")).toBeNull();
    expect(formatCost(0.012345, "en")).toBe("$0.0123");
    expect(formatCost(1.5, "fr")).toBe("$1,50");
    expect(formatCost(0, "en")).toBe("$0.00");
  });
});
