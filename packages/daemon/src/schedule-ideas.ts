/**
 * Curated, project-aware, and conversation-derived scheduled task ideas
 * (inspired by Nod's ScheduleIdeas strip). Filters out ideas that duplicate
 * an existing schedule and estimates monthly frequency & cost.
 */
import type {
  AgentType,
  AssistantMessage,
  ProjectRecord,
  ResolvedLanguage,
  ScheduleIdea,
  ScheduleRecord,
  SessionRecord,
} from "@thinnytt/shared";
import { foldFact } from "./assistant-memory";
import { estimateMonthlyRuns } from "./usage-report";

export interface ScheduleIdeasInput {
  language: ResolvedLanguage;
  defaultAgent: AgentType;
  projects: readonly ProjectRecord[];
  schedules: readonly ScheduleRecord[];
  sessions: readonly SessionRecord[];
  assistantMessages: readonly AssistantMessage[];
  avgTurnCostUsd?: number | null;
}

function estimateCost(runs: number, avgCost: number | null | undefined): number | null {
  if (typeof avgCost !== "number" || !Number.isFinite(avgCost) || avgCost <= 0) return null;
  return Math.round(runs * avgCost * 100) / 100;
}

function duplicatesExisting(title: string, prompt: string, existing: readonly ScheduleRecord[]): boolean {
  const foldedTitle = foldFact(title);
  const foldedPrompt = foldFact(prompt);
  for (const sched of existing) {
    const existingTitle = foldFact(sched.title);
    const existingPrompt = foldFact(sched.prompt);
    if (existingTitle === foldedTitle) return true;
    if (foldedTitle.length >= 8 && (existingTitle.includes(foldedTitle) || foldedTitle.includes(existingTitle))) {
      return true;
    }
    if (foldedPrompt.length >= 20 && existingPrompt.includes(foldedPrompt.slice(0, 24))) {
      return true;
    }
  }
  return false;
}

/** Builds up to 6 non-duplicate schedule ideas tailored to the user's projects and recent activity. */
export function buildScheduleIdeas(input: ScheduleIdeasInput): ScheduleIdea[] {
  const fr = input.language !== "en";
  const agent = input.defaultAgent;
  const avgCost = input.avgTurnCostUsd ?? null;
  const candidates: ScheduleIdea[] = [];

  const pushIdea = (idea: Omit<ScheduleIdea, "estimatedMonthlyRuns" | "estimatedMonthlyCostUsd">) => {
    if (duplicatesExisting(idea.title, idea.prompt, input.schedules)) return;
    if (candidates.some((c) => foldFact(c.title) === foldFact(idea.title))) return;
    const runs = estimateMonthlyRuns(idea.timing);
    candidates.push({
      ...idea,
      estimatedMonthlyRuns: runs,
      estimatedMonthlyCostUsd: estimateCost(runs, avgCost),
    });
  };

  // 1. Conversation-mined ideas: detect recurring user themes in recent messages of the assistant
  const recentUserText = input.assistantMessages
    .filter((m) => m.role === "user")
    .slice(-25)
    .map((m) => foldFact(m.text))
    .join(" ");

  if (/\b(mail|email|outlook|boite|inbox|courrier|message)\b/.test(recentUserText)) {
    pushIdea({
      id: "idea-conv-inbox",
      title: fr ? "Tri matinal des e-mails" : "Morning inbox triage",
      description: fr
        ? "Repère les messages urgents de ta boîte et prépare un résumé en 5 points."
        : "Spot urgent messages in your inbox and write a concise 5-bullet briefing.",
      prompt: fr
        ? "Vérifie ma boîte de réception, identifie les messages urgents ou qui attendent une réponse aujourd'hui, et écris un récapitulatif court avec les priorités."
        : "Check my inbox, identify urgent messages or threads waiting for a reply today, and write a concise prioritized summary.",
      timing: { kind: "daily", time: "08:30" },
      agentType: agent,
      projectId: null,
      source: "conversation",
    });
  }

  if (/\b(test|tests|ci|build|bug|erreur|fail)\b/.test(recentUserText) && input.projects[0]) {
    const proj = input.projects[0];
    pushIdea({
      id: `idea-conv-tests-${proj.id}`,
      title: fr ? `Vérification des tests (${proj.name})` : `Test suite check (${proj.name})`,
      description: fr
        ? `Lance les tests de ${proj.name} chaque matin et signale toute régression.`
        : `Run ${proj.name} tests every weekday morning and report regressions.`,
      prompt: fr
        ? `Lance la suite de tests de ${proj.name}, résume les résultats et détaille tout échec éventuel sans modifier le code.`
        : `Run the test suite in ${proj.name}, summarize the results, and detail any failures without modifying code.`,
      timing: { kind: "weekly", weekdays: [1, 2, 3, 4, 5], time: "08:45" },
      agentType: proj.defaultAgent ?? agent,
      projectId: proj.id,
      source: "conversation",
    });
  }

  // 2. Project-aware ideas (up to 2 projects)
  for (const proj of input.projects.slice(0, 2)) {
    pushIdea({
      id: `idea-proj-git-${proj.id}`,
      title: fr ? `Point git hebdo (${proj.name})` : `Weekly git pulse (${proj.name})`,
      description: fr
        ? `Fait le point sur les branches, fichiers non commités et changements récents de ${proj.name}.`
        : `Reviews branches, uncommitted work, and recent commits in ${proj.name}.`,
      prompt: fr
        ? `Fais un état des lieux git sur ${proj.name} : branche active, modifications non commitées, derniers commits et risques éventuels. Produis un récap clair.`
        : `Inspect git status, active branch, uncommitted changes, and recent commits in ${proj.name}. Write a clear summary.`,
      timing: { kind: "weekly", weekdays: [1], time: "09:00" },
      agentType: proj.defaultAgent ?? agent,
      projectId: proj.id,
      source: "project",
    });
  }

  // 3. Curated everyday ideas
  pushIdea({
    id: "idea-curated-briefing",
    title: fr ? "Briefing quotidien" : "Daily morning briefing",
    description: fr
      ? "Un point court chaque matin sur tes priorités, la météo locale et tes sessions ouvertes."
      : "A short morning rundown covering your priorities, local weather, and open work.",
    prompt: fr
      ? "Prépare mon briefing matinal : résume mes projets ou tâches en cours et rappelle les points à traiter aujourd'hui en 5 lignes maximum."
      : "Prepare my morning briefing: summarize open tasks and highlight top priorities for today in at most 5 bullets.",
    timing: { kind: "weekly", weekdays: [1, 2, 3, 4, 5], time: "08:00" },
    agentType: agent,
    projectId: null,
    source: "curated",
  });

  pushIdea({
    id: "idea-curated-friday",
    title: fr ? "Bilan du vendredi" : "Friday wrap-up",
    description: fr
      ? "Synthèse de la semaine le vendredi après-midi pour partir l'esprit léger."
      : "End-of-week synthesis every Friday afternoon so nothing slips into next week.",
    prompt: fr
      ? "Fais le bilan de la semaine : ce qui a avancé, ce qui reste en attente, et propose 3 priorités pour lundi matin."
      : "Write a weekly wrap-up: what progressed, what is still open, and 3 clear priorities for Monday morning.",
    timing: { kind: "weekly", weekdays: [5], time: "16:30" },
    agentType: agent,
    projectId: null,
    source: "curated",
  });

  if (input.projects[0]) {
    const proj = input.projects[0];
    pushIdea({
      id: `idea-curated-deps-${proj.id}`,
      title: fr ? `Audit dépendances (${proj.name})` : `Dependency check (${proj.name})`,
      description: fr
        ? `Repère les paquets obsolètes ou vulnérables dans ${proj.name} sans rien casser.`
        : `Spot outdated or vulnerable packages in ${proj.name} safely in read-only mode.`,
      prompt: fr
        ? `Vérifie les dépendances de ${proj.name} (paquets obsolètes ou alertes de sécurité) en lecture seule et propose un plan d'action court.`
        : `Audit dependencies in ${proj.name} in read-only mode for outdated packages or security issues and list a brief action plan.`,
      timing: { kind: "weekly", weekdays: [3], time: "10:00" },
      agentType: proj.defaultAgent ?? agent,
      projectId: proj.id,
      source: "curated",
    });
  }

  return candidates.slice(0, 6);
}
