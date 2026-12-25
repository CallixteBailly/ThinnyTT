import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DEFAULT_SETTINGS,
  buildSlimeState,
  type ApprovalRequest,
  type AssistantFact,
  type AssistantRule,
  type LearnedSkill,
  type PendingProposal,
  type ScheduleIdea,
  type ScheduleRecord,
  type UsageReport,
} from "@thinnytt/shared";
import type { UiSession } from "../src/api";
import { LangProvider } from "../src/i18n";
import { buildStarterCards, chatSlashCommands, ntr, RULE_PRESETS } from "../src/nodStrings";
import { ConsoleShell } from "../src/components/ConsoleShell";
import { LiveLine } from "../src/components/LiveLine";
import { MemoryRulesPanel } from "../src/components/MemoryRulesPanel";
import { InlineApprovalCard, ProposalCard } from "../src/components/ProposalCard";
import { SchedulesPanel } from "../src/components/SchedulesPanel";
import { SessionPage } from "../src/components/SessionPage";
import { SimpleWorkspace } from "../src/components/SimpleWorkspace";
import { TaskStack } from "../src/components/TaskStack";
import { UsagePanel } from "../src/components/UsagePanel";

const sampleSession: UiSession = {
  id: "sess-1",
  nativeSessionId: "nat-1",
  projectId: null,
  agentType: "claude",
  title: "Revue de la boite mail",
  cwd: "/tmp/demo",
  status: "running",
  origin: "managed",
  useWorktree: false,
  worktreePath: null,
  lastSummary: "Lecture des messages recents",
  recapAt: null,
  pinnedSkills: [],
  createdAt: "2026-12-13T09:00:00.000Z",
  updatedAt: "2026-12-13T09:05:00.000Z",
  closedAt: null,
  archivedAt: null,
};

const sampleUsage: UsageReport = {
  month: "2026-12",
  monthlyBudgetUsd: 10.0,
  taskCheckInUsd: 2.5,
  spentUsd: 4.5,
  projectedMonthUsd: 12.0,
  remainingUsd: 5.5,
  budgetReached: false,
  todayUsd: 3.0,
  totalTurns: 6,
  totalInputTokens: 20000,
  totalOutputTokens: 8000,
  daysElapsed: 13,
  daysInMonth: 31,
  dailySeries: [
    { day: "2026-12-01", spentUsd: 1.5, cumulativeUsd: 1.5, turns: 2 },
    { day: "2026-12-13", spentUsd: 3.0, cumulativeUsd: 4.5, turns: 4 },
  ],
  entries: [
    {
      id: "entry-1",
      kind: "session",
      sessionId: "sess-1",
      title: "Revue de la boite mail",
      agentType: "claude",
      costUsd: 3.0,
      inputTokens: 12000,
      outputTokens: 4000,
      cacheReadTokens: 2000,
      cacheWriteTokens: 0,
      model: "claude-sonnet",
      status: "completed",
      summary: "Boite mail resumee",
      createdAt: "2026-12-13T10:15:00.000Z",
      day: "2026-12-13",
    },
  ],
};

describe("Nod-inspired strings, components, and dual-mode UI", () => {
  test("starter cards, slash commands, and rule presets cover both FR and EN cleanly", () => {
    for (const lang of ["fr", "en"] as const) {
      expect(buildStarterCards(lang, [{ id: "p1", name: "ThinnyTT", path: "/tmp/t", defaultAgent: "claude", createdAt: "" }]).length).toBe(4);
      expect(chatSlashCommands(lang).length).toBeGreaterThanOrEqual(7);
      expect(RULE_PRESETS[lang].length).toBeGreaterThanOrEqual(4);
      expect(ntr(lang, "modeSimple").length).toBeGreaterThan(0);
      expect(ntr(lang, "modeExpert").length).toBeGreaterThan(0);
    }
  });

  test("SimpleWorkspace renders welcome hero, starter cards, sidebar, task stack, live line, and proposal card", () => {
    const proposal: PendingProposal = {
      id: "prop-1",
      kind: "create",
      title: "Brief matinal a 08:30",
      detail: "Resumer les sessions ouvertes",
      proposedAt: Date.now(),
      expiresAt: Date.now() + 600_000,
    };
    const approval: ApprovalRequest = {
      id: "apr-1",
      sessionId: "sess-1",
      agentType: "claude",
      toolName: "Bash",
      description: "Run git status",
      status: "pending",
      createdAt: "2026-12-13T09:01:00.000Z",
      resolvedAt: null,
    };

    const html = renderToStaticMarkup(
      createElement(
        LangProvider,
        { lang: "fr" },
        createElement(SimpleWorkspace, {
          lang: "fr",
          settings: { ...DEFAULT_SETTINGS, experienceMode: "simple" },
          slimeState: buildSlimeState({ voiceState: "idle", sessions: [sampleSession], approvals: [approval] }),
          projects: [],
          sessions: [sampleSession],
          approvals: [approval],
          missions: [],
          assistantMessages: [],
          schedules: [],
          computerUseSteps: [],
          pendingProposal: proposal,
          usageReport: sampleUsage,
          sendingAssistant: true,
          resumingMissions: {},
          section: "chat",
          selectedSessionId: null,
          tasksContent: createElement("div", null, "TasksSlot"),
          usageContent: createElement("div", null, "UsageSlot"),
          memoryContent: createElement("div", null, "MemorySlot"),
          projectsContent: createElement("div", null, "ProjectsSlot"),
          settingsContent: createElement("div", null, "SettingsSlot"),
          sessionContent: null,
          onChangeSection: () => undefined,
          onChangeMode: () => undefined,
          onToggleLanguage: () => undefined,
          onSendAssistant: async () => undefined,
          onDecideProposal: async () => undefined,
          onResolveApproval: async () => undefined,
          onOpenSession: () => undefined,
          onBackFromSession: () => undefined,
          onCancelSession: async () => undefined,
          onRetrySession: async () => undefined,
          onStopMission: async () => undefined,
          onResumeMission: async () => undefined,
        })
      )
    );

    expect(html).toContain("nod-shell");
    expect(html).toContain("nod-starter-grid");
    // The Expert is closed: the Simple no longer draws its switch (expert-mode-closed.test.tsx).
    expect(html).not.toContain("nod-mode-switch");
    // The projects have their entry in the sidebar, right after the chat.
    expect(html.indexOf('<span>Discuter</span>')).toBeGreaterThan(-1);
    expect(html.indexOf('<span>Projets</span>')).toBeGreaterThan(html.indexOf('<span>Discuter</span>'));
    expect(html.indexOf('<span>Projets</span>')).toBeLessThan(html.indexOf('<span>Tâches</span>'));
    expect(html).toContain("Brief matinal a 08:30");
    expect(html).toContain("Run git status");
    expect(html).toContain("nod-task-bar");
    expect(html).toContain("nod-live");
    expect(html).toContain("nod-budget-pill");
  });

  test("the card of a task says how many subagents its session has", () => {
    const withCount = (count?: number): UiSession => ({ ...sampleSession, subagentCount: count });
    const renderTasks = (list: UiSession[]) =>
      renderToStaticMarkup(
        createElement(
          LangProvider,
          { lang: "fr" },
          createElement(SimpleWorkspace, {
            lang: "fr",
            settings: { ...DEFAULT_SETTINGS, experienceMode: "simple" },
            slimeState: buildSlimeState({ voiceState: "idle", sessions: list, approvals: [] }),
            projects: [],
            sessions: list,
            approvals: [],
            missions: [],
            assistantMessages: [],
            schedules: [],
            computerUseSteps: [],
            pendingProposal: null,
            usageReport: null,
            sendingAssistant: false,
            resumingMissions: {},
            section: "tasks",
            selectedSessionId: null,
            tasksContent: null,
            usageContent: null,
            memoryContent: null,
            projectsContent: null,
            settingsContent: null,
            sessionContent: null,
            onChangeSection: () => undefined,
            onChangeMode: () => undefined,
            onToggleLanguage: () => undefined,
            onSendAssistant: async () => undefined,
            onDecideProposal: async () => undefined,
            onResolveApproval: async () => undefined,
            onOpenSession: () => undefined,
            onBackFromSession: () => undefined,
            onCancelSession: async () => undefined,
            onRetrySession: async () => undefined,
            onStopMission: async () => undefined,
            onResumeMission: async () => undefined,
          }),
        ),
      );

    const html = renderTasks([withCount(3), withCount(1)]);
    expect(html).toContain("3 sous-agents");
    // The closing tag pins the singular: "1 sous-agents" would else meet the assertion too.
    expect(html).toContain("1 sous-agent</span>");
    expect(html).not.toContain("2 sous-agents");

    // Nothing to say when the session carries none.
    const quiet = renderTasks([withCount(0), withCount()]);
    expect(quiet).not.toContain("sous-agent");
  });

  test("UsagePanel renders plain summary, 4 KPIs, SVG chart, and day-grouped ledger", () => {
    const html = renderToStaticMarkup(
      createElement(
        LangProvider,
        { lang: "fr" },
        createElement(UsagePanel, {
          lang: "fr",
          report: { ...sampleUsage, budgetReached: true },
          month: "2026-12",
          onChangeMonth: () => undefined,
          onSaveLimits: async () => undefined,
          onExportCsv: async () => undefined,
          onOpenSession: () => undefined,
        })
      )
    );
    expect(html).toContain("nod-summary-sentence");
    expect(html).toContain("nod-budget-alert");
    expect(html).toContain("nod-chart-svg");
    expect(html).toContain("Revue de la boite mail");
  });

  test("MemoryRulesPanel renders areas, stages, and controls cleanly", () => {
    const facts: AssistantFact[] = [
      {
        id: "f1",
        text: "Travaille surtout en TypeScript",
        source: "user",
        area: "about",
        stage: "stated",
        expiresAt: null,
        archiveReason: null,
        mentionCount: 2,
        createdAt: "2026-12-10T09:00:00.000Z",
        updatedAt: "2026-12-13T09:00:00.000Z",
      },
    ];
    const rules: AssistantRule[] = [
      {
        id: "r1",
        text: "Demander avant de pousser",
        category: "ask_first",
        enabled: true,
        createdAt: "2026-12-10T09:00:00.000Z",
        updatedAt: "2026-12-10T09:00:00.000Z",
      },
    ];
    const skills: LearnedSkill[] = [
      {
        id: "sk1",
        name: "Brief du matin",
        description: "Resume matinal",
        body: "1. Verifier les taches",
        version: 2,
        history: [{ version: 1, body: "1. Ancien", updatedAt: "2026-12-09T09:00:00.000Z" }],
        stale: false,
        createdAt: "2026-12-09T09:00:00.000Z",
        updatedAt: "2026-12-12T09:00:00.000Z",
      },
    ];
    const html = renderToStaticMarkup(
      createElement(
        LangProvider,
        { lang: "fr" },
        createElement(MemoryRulesPanel, {
          lang: "fr",
          facts,
          rules,
          learnedSkills: skills,
          settings: DEFAULT_SETTINGS,
          importPrompt: "Prompt test",
          onAddFact: async () => undefined,
          onUpdateFact: async () => undefined,
          onDeleteFact: async () => undefined,
          onImportFacts: async () => ({ added: 1, skipped: 0 }),
          onExportMarkdown: async () => undefined,
          onUpdateSettings: async () => undefined,
          onAddRule: async () => undefined,
          onToggleRule: async () => undefined,
          onDeleteRule: async () => undefined,
          onSaveLearnedSkill: async () => undefined,
          onRollbackLearnedSkill: async () => undefined,
          onDeleteLearnedSkill: async () => undefined,
        })
      )
    );
    expect(html).toContain("Travaille surtout en TypeScript");
    expect(html).toContain("nod-filter-bar");
  });

  test("SchedulesPanel renders schedule ideas and edit action on existing schedules", () => {
    const schedule: ScheduleRecord = {
      id: "sc-1",
      title: "Veille matinale",
      prompt: "Faire le point",
      agentType: "claude",
      projectId: null,
      cwd: null,
      timing: { kind: "daily", time: "08:30" },
      target: "reuse",
      sessionId: null,
      enabled: true,
      nextRunAt: "2026-12-14T08:30:00.000Z",
      lastRunAt: null,
      lastSessionId: null,
      lastStatus: null,
      lastError: null,
      runCount: 0,
      createdAt: "2026-12-13T09:00:00.000Z",
      updatedAt: "2026-12-13T09:00:00.000Z",
    };
    const ideas: ScheduleIdea[] = [
      {
        id: "idea-1",
        title: "Point projet ThinnyTT",
        description: "Synthese quotidienne des changements",
        prompt: "Resumer git status",
        timing: { kind: "daily", time: "09:00" },
        agentType: "claude",
        projectId: null,
        source: "project",
        estimatedMonthlyRuns: 30,
        estimatedMonthlyCostUsd: 3.6,
      },
    ];
    const html = renderToStaticMarkup(
      createElement(
        LangProvider,
        { lang: "fr" },
        createElement(SchedulesPanel, {
          schedules: [schedule],
          projects: [],
          defaultAgent: "claude",
          onChanged: () => undefined,
          onError: () => undefined,
          ideas,
        })
      )
    );
    expect(html).toContain("Modifier");
    expect(html).toContain("Point projet ThinnyTT");
    expect(html).toContain("~30/mois");
    expect(html).toContain("Activer");
  });

  test("ConsoleShell renders Expert mode with Simple|Expert toggle and Usage/Memory rail entries", () => {
    const html = renderToStaticMarkup(
      createElement(
        LangProvider,
        { lang: "fr" },
        createElement(ConsoleShell, {
          projectGroups: [],
          sessions: [sampleSession],
          selectedProjectKey: null,
          selectedSessionId: null,
          streamBySession: {},
          slimeState: buildSlimeState({ voiceState: "idle", sessions: [sampleSession], approvals: [] }),
          messagesBySession: {},
          approvals: [],
          diffBySession: {},
          retryingSessions: {},
          sendingAssistant: false,
          lang: "fr",
          experienceMode: "expert",
          onExperienceMode: () => undefined,
          onSelectUsage: () => undefined,
          onSelectMemory: () => undefined,
          onSelectProject: () => undefined,
          onSelectSession: () => undefined,
          onRetrySession: () => undefined,
          onCloseSession: () => undefined,
          onArchiveSession: () => undefined,
          onReopenSession: () => undefined,
          onCancelSession: () => undefined,
          onResolveApproval: () => undefined,
          onOpenNewSession: () => undefined,
          onSelectSettings: () => undefined,
          onSubmitAssistant: () => undefined,
          onDiscoverSessions: () => undefined,
        })
      )
    );
    expect(html).toContain("nod-mode-switch");
    expect(html).toContain("Simple");
    expect(html).toContain("Expert");
    expect(html).toContain("Activité et budget");
    expect(html).toContain("Mémoire et règles");
  });

  test("Standalone LiveLine, TaskStack, ProposalCard, and InlineApprovalCard render cleanly in EN", () => {
    const liveHtml = renderToStaticMarkup(
      createElement(LiveLine, {
        active: true,
        lang: "en",
        sending: true,
        runningSessions: [sampleSession],
        activeMissions: [],
        computerUseSteps: [],
      })
    );
    expect(liveHtml).toContain("nod-live");

    const stackHtml = renderToStaticMarkup(
      createElement(TaskStack, {
        lang: "en",
        sessions: [sampleSession],
        approvals: [],
        missions: [],
        onOpenSession: () => undefined,
        onCancelSession: async () => undefined,
        onStopMission: async () => undefined,
        onViewAllTasks: () => undefined,
      })
    );
    expect(stackHtml).toContain("1 task running");

    const propHtml = renderToStaticMarkup(
      createElement(ProposalCard, {
        proposal: {
          id: "p2",
          kind: "mission",
          title: "Check repo health",
          detail: "Run tests and lint",
          proposedAt: Date.now(),
          expiresAt: Date.now() + 600_000,
        },
        lang: "en",
        onDecide: async () => undefined,
      })
    );
    expect(propHtml).toContain("Confirm");
    expect(propHtml).toContain("Decline");

    const aprHtml = renderToStaticMarkup(
      createElement(InlineApprovalCard, {
        approval: {
          id: "a2",
          sessionId: "sess-1",
          agentType: "claude",
          toolName: "Write",
          description: "Update README",
          status: "pending",
          createdAt: "2026-12-13T09:00:00.000Z",
          resolvedAt: null,
        },
        lang: "en",
        onResolve: async () => undefined,
      })
    );
    expect(aprHtml).toContain("Allow");
    expect(aprHtml).toContain("Deny");
  });

  test("SessionPage renders Planifier cette tache / Schedule this task when onScheduleSession is provided", () => {
    const frHtml = renderToStaticMarkup(
      createElement(
        LangProvider,
        { lang: "fr" },
        createElement(SessionPage, {
          session: sampleSession,
          messages: [],
          approvals: [],
          diff: "",
          streamingText: "",
          onCancelSession: () => undefined,
          onRetrySession: () => undefined,
          onCloseSession: () => undefined,
          onReopenSession: () => undefined,
          onArchiveSession: () => undefined,
          onResolveApproval: () => undefined,
          onScheduleSession: () => undefined,
        })
      )
    );
    expect(frHtml).toContain("Planifier cette tâche");

    const enHtml = renderToStaticMarkup(
      createElement(
        LangProvider,
        { lang: "en" },
        createElement(SessionPage, {
          session: sampleSession,
          messages: [],
          approvals: [],
          diff: "",
          streamingText: "",
          onCancelSession: () => undefined,
          onRetrySession: () => undefined,
          onCloseSession: () => undefined,
          onReopenSession: () => undefined,
          onArchiveSession: () => undefined,
          onResolveApproval: () => undefined,
          onScheduleSession: () => undefined,
        })
      )
    );
    expect(enHtml).toContain("Schedule this task");

    const withoutHandlerHtml = renderToStaticMarkup(
      createElement(
        LangProvider,
        { lang: "fr" },
        createElement(SessionPage, {
          session: sampleSession,
          messages: [],
          approvals: [],
          diff: "",
          streamingText: "",
          onCancelSession: () => undefined,
          onRetrySession: () => undefined,
          onCloseSession: () => undefined,
          onReopenSession: () => undefined,
          onArchiveSession: () => undefined,
          onResolveApproval: () => undefined,
        })
      )
    );
    expect(withoutHandlerHtml).not.toContain("Planifier cette tâche");
  });

  test("MemoryRulesPanel displays source provenance, ProposalCard renders tool-rule gate, and SchedulesPanel renders onlyWhenChanged", () => {
    const factWithSource: AssistantFact = {
      id: "f-src",
      text: "Préfère Bun pour les scripts rapides",
      source: "auto",
      area: "preferences",
      stage: "observed",
      sourceMessageId: "jm-42",
      sourceExcerpt: "Je préfère Bun plutôt que Node",
      createdAt: "2026-12-14T08:00:00.000Z",
      updatedAt: "2026-12-14T08:00:00.000Z",
    };
    const memHtml = renderToStaticMarkup(
      createElement(
        LangProvider,
        { lang: "fr" },
        createElement(MemoryRulesPanel, {
          lang: "fr",
          facts: [factWithSource],
          rules: [],
          learnedSkills: [],
          settings: DEFAULT_SETTINGS,
          importPrompt: "Prompt",
          onAddFact: async () => undefined,
          onUpdateFact: async () => undefined,
          onDeleteFact: async () => undefined,
          onImportFacts: async () => ({ added: 0, skipped: 0 }),
          onExportMarkdown: async () => undefined,
          onUpdateSettings: async () => undefined,
          onAddRule: async () => undefined,
          onToggleRule: async () => undefined,
          onDeleteRule: async () => undefined,
          onSaveLearnedSkill: async () => undefined,
          onRollbackLearnedSkill: async () => undefined,
          onDeleteLearnedSkill: async () => undefined,
          onJumpToChat: () => undefined,
        }),
      ),
    );
    expect(memHtml).toContain("nod-fact-source");
    expect(memHtml).toContain("Je préfère Bun plutôt que Node");
    expect(memHtml).toContain("Voir dans le chat");

    const toolPropHtml = renderToStaticMarkup(
      createElement(ProposalCard, {
        proposal: {
          id: "p-tool",
          kind: "tool",
          title: "close_session: Audit",
          what: "run close_session (Audit)",
          detail: "Toujours demander avant de fermer une session",
          ruleText: "Toujours demander avant de fermer une session",
          proposedAt: Date.now(),
          expiresAt: Date.now() + 600_000,
        },
        lang: "fr",
        onDecide: async () => undefined,
      }),
    );
    expect(toolPropHtml).toContain("Confirmer cette action");
    expect(toolPropHtml).toContain("Règle appliquée");
    expect(toolPropHtml).toContain("Toujours demander avant de fermer une session");

    const quietSchedule: ScheduleRecord = {
      id: "sc-quiet",
      title: "Veille silencieuse",
      prompt: "Vérifier les alertes",
      agentType: "claude",
      projectId: null,
      cwd: null,
      timing: { kind: "daily", time: "08:30" },
      target: "reuse",
      enabled: true,
      onlyWhenChanged: true,
      lastOutputHash: "abc123",
      sessionId: null,
      nextRunAt: "2026-12-15T08:30:00.000Z",
      lastRunAt: null,
      runCount: 0,
      createdAt: "2026-12-14T08:00:00.000Z",
      updatedAt: "2026-12-14T08:00:00.000Z",
    };
    const schedHtml = renderToStaticMarkup(
      createElement(
        LangProvider,
        { lang: "fr" },
        createElement(SchedulesPanel, {
          schedules: [quietSchedule],
          projects: [],
          defaultAgent: "claude",
          onChanged: () => undefined,
          onError: () => undefined,
          prefill: { prompt: "Test watch" },
        }),
      ),
    );
    expect(schedHtml).toContain("Si changement");
    expect(schedHtml).toContain("Notifier seulement si le résultat change");
  });
});
