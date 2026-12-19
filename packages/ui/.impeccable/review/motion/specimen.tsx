/**
 * The specimen of motion: the real components of the console (the Simple board, the usage, the
 * approval card, a segment, the switch of the workspace, the two rows of tabs) on a page of their
 * own, with a content of example and a bar that replays each change of state.
 *
 * The page is built twice from this same source: before the round (VITE_SPEC_SLIDE off, the
 * components untouched) and after it. From a script, window.__spec.act(name) replays a change,
 * and ?clip=<block> shows one block alone, for the camera. No real session is in it.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { ApprovalRequest, UsageDailyPoint, UsageLedgerEntry, UsageReport } from "@thinnytt/shared";
import type { UiSession } from "../../../src/api";
import { installActiveSlide, useDotPulse } from "../../../src/elementMotion";
import { statusLabel } from "../../../src/projectUtils";
import { statusToken } from "../../../src/components/SessionFiche";
import "../../../src/console.css";
import "../../../src/session-page.css";
import "../../../src/project-tabs.css";
import "../../../src/themes.css";
import { LangProvider } from "../../../src/i18n";
import { SimpleBoard } from "../../../src/components/SimpleBoard";
import { UsagePanel } from "../../../src/components/UsagePanel";
import { ApprovalCard } from "../../../src/components/ApprovalCard";

const params = new URLSearchParams(window.location.search);
const theme = params.get("theme");
if (theme) document.documentElement.dataset.theme = theme;
const clip = params.get("clip");
if (clip) document.body.dataset.clip = clip;

// The app installs the glide of the active choice from main.tsx; the specimen does not load main.tsx.
const AFTER = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_SPEC_SLIDE === "1";
if (AFTER) installActiveSlide(document);

const NOW = "2026-12-19T09:40:00.000Z";
const minutesAgo = (minutes: number) => new Date(Date.parse(NOW) - minutes * 60_000).toISOString();

const session = (id: string, title: string, status: string, extra: Record<string, unknown> = {}): UiSession =>
  ({
    id,
    projectId: null,
    projectName: "ThinnyTT",
    agentType: "zcode",
    model: "glm-5.4",
    nativeSessionId: null,
    cwd: "/Users/exemple/ThinnyTT",
    worktreePath: null,
    title,
    status,
    origin: "managed",
    lastSummary: null,
    progressText: "",
    lastActivityAt: NOW,
    statusSince: minutesAgo(12),
    lastTurnMs: null,
    costUsd: 0,
    recapAt: null,
    missionId: null,
    diagnosis: null,
    closedAt: null,
    archivedAt: null,
    pinnedSkills: [],
    specialistId: null,
    createdAt: minutesAgo(40),
    updatedAt: NOW,
    ...extra,
  }) as unknown as UiSession;

const START: UiSession[] = [
  session("a", "Revue de la vue rapide du Slime", "running", {
    progressText: "Lecture de SlimePanelController.m",
    statusSince: minutesAgo(3),
  }),
  session("b", "Journal d'un projet par état", "running", {
    progressText: "Écriture de la section Actions",
    statusSince: minutesAgo(7),
  }),
  session("c", "Ordres coupés : un essai de plus", "running", { statusSince: minutesAgo(11) }),
  session("d", "Mise en service des neuf thèmes", "completed", {
    lastSummary: "Neuf thèmes en service, galerie d'apparence ajoutée.",
    lastActivityAt: minutesAgo(25),
  }),
  session("e", "Vue rapide du Slime en trois bandes", "completed", {
    lastSummary: "Trois bandes, le composeur en bas, neuf tests verts.",
    lastActivityAt: minutesAgo(31),
  }),
];

const ENTRIES: UsageLedgerEntry[] = [
  {
    id: "l1",
    kind: "session",
    sessionId: "a",
    title: "Revue de la vue rapide du Slime",
    agentType: "zcode",
    costUsd: 0.84,
    inputTokens: 96_000,
    outputTokens: 12_400,
    cacheReadTokens: 210_000,
    cacheWriteTokens: 8_000,
    model: "glm-5.4",
    status: "running",
    summary: "",
    createdAt: minutesAgo(6),
    day: "2026-12-19",
  },
  {
    id: "l2",
    kind: "schedule",
    sessionId: null,
    title: "Rapport du matin",
    agentType: "zcode",
    costUsd: 0.26,
    inputTokens: 31_000,
    outputTokens: 4_100,
    cacheReadTokens: 12_000,
    cacheWriteTokens: 0,
    model: "glm-5.4",
    status: "completed",
    summary: "Rapport des sessions de la nuit.",
    createdAt: "2026-12-19T07:00:00.000Z",
    day: "2026-12-19",
  },
  {
    id: "l3",
    kind: "session",
    sessionId: "d",
    title: "Mise en service des neuf thèmes",
    agentType: "zcode",
    costUsd: 0.61,
    inputTokens: 70_200,
    outputTokens: 9_800,
    cacheReadTokens: 88_000,
    cacheWriteTokens: 3_200,
    model: "glm-5.4",
    status: "completed",
    summary: "Neuf thèmes en service.",
    createdAt: "2026-12-18T22:10:00.000Z",
    day: "2026-12-18",
  },
];

const SPENT = [0.42, 0, 0.18, 0.65, 0, 0, 0.31, 0.22, 0, 0.54, 0, 0.19, 0.38, 0, 0.61, 0.12, 0.26, 0.84, 0.47];
const LATER = [...SPENT.slice(0, 16), 0.71, 1.92, 1.38];

const report = (spent: number[], todayUsd: number): UsageReport => {
  let total = 0;
  const dailySeries: UsageDailyPoint[] = spent.map((spentUsd, index) => {
    total += spentUsd;
    return {
      day: `2026-12-${String(index + 1).padStart(2, "0")}`,
      spentUsd,
      cumulativeUsd: Math.round(total * 100) / 100,
      turns: spentUsd > 0 ? 2 + (index % 3) : 0,
    };
  });
  const spentUsd = Math.round(total * 100) / 100;
  const budget = 12;
  return {
    month: "2026-12",
    monthlyBudgetUsd: budget,
    taskCheckInUsd: 1,
    spentUsd,
    projectedMonthUsd: Math.round((spentUsd / spent.length) * 31 * 100) / 100,
    remainingUsd: Math.round((budget - spentUsd) * 100) / 100,
    budgetReached: false,
    todayUsd,
    totalTurns: dailySeries.reduce((sum, point) => sum + point.turns, 0),
    totalInputTokens: 482_300,
    totalOutputTokens: 61_240,
    daysElapsed: spent.length,
    daysInMonth: 31,
    dailySeries,
    entries: ENTRIES,
  };
};

const REPORTS = [report(SPENT, 0), report(LATER, 1.38)];

const APPROVAL: ApprovalRequest = {
  id: "ap1",
  sessionId: "c",
  agentType: "zcode",
  toolName: "computer_run_command",
  description: "git status --short dans le dossier du projet, pour relire ce que la session a changé.",
  payloadJson: "{}",
  status: "pending",
  createdAt: NOW,
  resolvedAt: null,
};

type Act = "fail" | "wait" | "finish" | "new" | "archive" | "figures" | "approval" | "dot" | "reset";

const ACTS: Array<[Act, string]> = [
  ["fail", "Une session échoue"],
  ["wait", "Une session attend"],
  ["finish", "Une session finit"],
  ["new", "Nouvelle session"],
  ["archive", "Archiver une finie"],
  ["figures", "Nouveaux chiffres"],
  ["approval", "Un accord arrive"],
  ["dot", "Le point d'une session change"],
  ["reset", "Revenir au début"],
];

/* The list of sessions, as the shell draws it (ConsoleShell.tsx): a row stays in place there when
   its session changes state, so the dot alone announces the change. Before the round the list has
   no hook; after it, the hook of the dot. */
const LIST_STATES: UiSession["status"][] = ["running", "error", "waiting_approval"];
const LIST: UiSession[] = [
  session("g", "Thèmes : équilibrage des titres", "running"),
  session("h", "Revue de la vue rapide du Slime", "running"),
  session("i", "Mise en service des neuf thèmes", "completed"),
  session("j", "Journal d'un projet par état", "idle"),
];

const listBody = (sessions: UiSession[]) => (
  <div className="session-list-body">
    <div>
      <div className="session-group">
        <button type="button">ThinnyTT</button>
        <span>{sessions.length}</span>
      </div>
      {sessions.map((item) => {
        const token = statusToken(item.status);
        return (
          <button key={item.id} type="button" className="session-row" data-sid={item.id} title={item.title}>
            <i className={`dot dot-${token}`} aria-hidden="true" />
            <span>{item.title}</span>
            <em className={`t-${token}`}>{statusLabel("fr", item.status)}</em>
          </button>
        );
      })}
    </div>
  </div>
);

function PlainList({ sessions }: { sessions: UiSession[] }) {
  return <aside className="session-list" aria-label="Sessions par projet">{listBody(sessions)}</aside>;
}

function PulsingList({ sessions }: { sessions: UiSession[] }) {
  const ref = useRef<HTMLElement>(null);
  useDotPulse(ref, sessions);
  return (
    <aside className="session-list" aria-label="Sessions par projet" ref={ref}>
      {listBody(sessions)}
    </aside>
  );
}

const SessionList = AFTER ? PulsingList : PlainList;

const PERIODS = [
  ["jour", "Jour"],
  ["semaine", "Semaine"],
  ["mois", "Mois"],
];
const TABS = [
  ["general", "Général"],
  ["apparence", "Apparence"],
  ["services", "Services"],
];
const PTABS = [
  ["rapport", "Rapport"],
  ["actions", "Actions"],
  ["competences", "Compétences et agents"],
  ["contexte", "Contexte"],
];

const Specimen: React.FC = () => {
  const [sessions, setSessions] = useState<UiSession[]>(START);
  const [figures, setFigures] = useState(0);
  const [card, setCard] = useState(false);
  const [period, setPeriod] = useState("jour");
  const [tab, setTab] = useState("general");
  const [ptab, setPtab] = useState("rapport");
  const [listState, setListState] = useState(0);
  const listSessions = useMemo(
    () => LIST.map((item, index) => (index === 0 ? { ...item, status: LIST_STATES[listState] } : item)),
    [listState],
  );

  const patch = (id: string, extra: Record<string, unknown>) =>
    setSessions((list) =>
      list.map((item) => (item.id === id ? ({ ...item, ...extra, updatedAt: NOW }) as UiSession : item)),
    );

  const act = useCallback((name: Act) => {
    switch (name) {
      case "fail":
        patch("b", { status: "error", lastSummary: "Erreur : limite d'usage atteinte pour ce tour", progressText: "" });
        break;
      case "wait":
        patch("c", { status: "waiting_approval", progressText: "" });
        break;
      case "finish":
        patch("a", { status: "completed", lastSummary: "Panneau en trois bandes, neuf tests verts.", progressText: "" });
        break;
      case "new":
        setSessions((list) => [
          session("f", "Thèmes : équilibrage des titres", "running", {
            progressText: "Mesure de treize titres",
            statusSince: minutesAgo(0),
          }),
          ...list,
        ]);
        break;
      case "archive":
        setSessions((list) => list.filter((item) => item.id !== "d"));
        break;
      case "figures":
        setFigures(1);
        break;
      case "approval":
        setCard(true);
        break;
      case "dot":
        setListState((value) => (value + 1) % LIST_STATES.length);
        break;
      case "reset":
        setSessions(START);
        setFigures(0);
        setCard(false);
        setListState(0);
        break;
    }
  }, []);

  // For a probe that can only call fixed scripts (a WKWebView): named scenarios and a sample of the state.
  const run = useCallback((name: string) => {
    const click = (selector: string) => document.querySelector(selector)?.click();
    // The day of the chart is chosen by a click: the pointer passing over it moves nothing.
    const clickDay = (element: Element | undefined) =>
      element?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
    const hits = document.querySelectorAll(".nod-chart-hit");
    switch (name) {
      case "fail": case "wait": case "finish": case "new": case "figures": case "approval": case "dot":
        act(name);
        break;
      case "seg": click(".seg-btn:nth-child(2)"); break;
      case "chart":
        clickDay(hits[12]);
        window.setTimeout(() => clickDay(hits[15]), 1000);
        break;
    }
  }, [act]);

  useEffect(() => {
    (window as unknown as { __spec: { act: (name: Act) => void; run: (name: string) => void; sample: () => string } }).__spec = {
      act,
      run,
      sample: () => JSON.stringify({
        ghosts: document.querySelectorAll(".row-ghost").length,
        travelling: document.querySelectorAll(".is-travelling").length,
        slides: document.querySelectorAll(".slide-ghost").length,
        sliding: document.querySelectorAll(".is-sliding").length,
        animations: document.getAnimations().length,
        cursor: document.querySelectorAll(".nod-chart-cursor").length,
        kpi: [...document.querySelectorAll(".nod-kpi b")].map((b) => b.textContent).join("|"),
        approval: document.querySelector(".approval") ? getComputedStyle(document.querySelector(".approval")).opacity : null,
        dots: [...document.querySelectorAll(".dot")].slice(0, 4).map((d) => getComputedStyle(d).transform),
      }),
    };
  }, [act, run]);

  const waits = sessions.some((item) => item.id === "c" && item.status === "waiting_approval");

  return (
    <>
      <nav className="spec-bar" aria-label="Rejouer un changement">
        {ACTS.map(([name, label]) => (
          <button key={name} type="button" className="btn btn-sm" data-act={name} onClick={() => act(name)}>
            {label}
          </button>
        ))}
      </nav>

      <main className="spec-grid">
        <section className="spec-block" data-clip="board">
          <p className="spec-note">Tableau Simple : une session change d'état et rejoint son groupe.</p>
          <div className="console-centre spec-centre">
            <SimpleBoard
              sessions={sessions}
              approvals={waits ? [APPROVAL] : []}
              lang="fr"
              retryingSessions={{}}
              onSelectSession={() => {}}
              onRetrySession={() => {}}
              onArchiveSession={() => {}}
            />
          </div>
        </section>

        <section className="spec-block" data-clip="usage">
          <p className="spec-note">Usage : le marqueur du jour choisi suit la courbe, les chiffres roulent.</p>
          <div className="spec-pad">
            <UsagePanel
              lang="fr"
              report={REPORTS[figures]}
              loading={false}
              month="2026-12"
              onChangeMonth={() => {}}
              onSaveLimits={async () => {}}
              onExportCsv={async () => {}}
            />
          </div>
        </section>

        <section className="spec-block" data-clip="approval">
          <p className="spec-note">Carte d'accord : elle arrive.</p>
          <div className="spec-pad spec-pad-approval">
            {card && (
              <ApprovalCard
                toolName={APPROVAL.toolName}
                description={APPROVAL.description}
                agentLabel="ZCode"
                onAllow={() => {}}
                onDeny={() => {}}
              />
            )}
          </div>
        </section>

        <section className="spec-block" data-clip="list">
          <p className="spec-note">Liste des sessions : la ligne ne bouge pas, son point annonce le changement d'état.</p>
          <div className="spec-pad">
            <SessionList sessions={listSessions} />
          </div>
        </section>

        <section className="spec-block" data-clip="choices">
          <p className="spec-note">Le choix actif glisse : segment, onglets des réglages, onglets d'un projet. (Le commutateur Simple | Expert n'en fait pas partie : dans la console, il change la page entière.)</p>
          <div className="spec-choices">
            <p className="spec-note">Segment</p>
            <div className="seg" role="group" aria-label="Période">
              {PERIODS.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={`seg-btn${period === value ? " is-on" : ""}`}
                  onClick={() => setPeriod(value)}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="spec-note">Onglets des réglages</p>
            <div className="settings-tabs" role="tablist" aria-label="Réglages">
              {TABS.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  className={`settings-tab${tab === value ? " is-on" : ""}`}
                  onClick={() => setTab(value)}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="spec-note">Onglets d'un projet</p>
            <div className="ptabs" role="tablist" aria-label="Projet">
              {PTABS.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  className={`ptab${ptab === value ? " is-on" : ""}`}
                  onClick={() => setPtab(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </section>
      </main>
    </>
  );
};

createRoot(document.getElementById("root")!).render(
  <LangProvider lang="fr">
    <Specimen />
  </LangProvider>,
);
