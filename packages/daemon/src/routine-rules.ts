/**
 * What the daemon itself proposes for a scheduled task, read from its runs alone: no agent is
 * asked. A rule speaks once in the life of a task, and only while what it says is still true.
 * Its proposals stand with those of the agent on the page of the task, and are validated the
 * same way: nothing is applied before the person says so.
 */
import {
  foldRoutineTitle,
  pageLineChanges,
  type RoutineLang,
  type RoutineProposal,
  type RoutineProposalDraft,
  type ScheduleRecord,
  type ScheduleRun,
} from "@thinnytt/shared";
import { classifyFailure, type FailureKind } from "./turn-recovery";

/** How many runs of a task a rule reads before it speaks. */
export const ROUTINE_RULE_RUNS = 3;

/** A failure that came from outside the work: the limit of the plan, the network, the Mac asleep, or ThinnyTT restarted. */
export function isOutsideFailure(kind: FailureKind): boolean {
  return kind === "quota" || kind === "network" || kind === "sleep" || kind === "restart";
}

/**
 * Whether the session that builds an improvement stopped before trying: the words it was left
 * with say a cause from outside. Such a proposal was neither built nor failed: it waits again.
 */
export function buildStoppedFromOutside(error: string | null | undefined): boolean {
  if (!error) return false;
  const { kind } = classifyFailure({ error, silent: false, sleptDuringTurn: false });
  return isOutsideFailure(kind);
}

/** The rules of the daemon. Each says its title in both languages, so it is known whichever one the page reads. */
const RULES = {
  onlyWhenChanged: {
    title: { fr: "N'exécuter que si le résultat change", en: "Run only when the result changes" },
    why: {
      fr: "Les 3 dernières pages sont identiques, ligne pour ligne : la tâche tourne pour un résultat qui ne change pas.",
      en: "The last 3 pages are identical, line for line: the task runs for a result that does not change.",
    },
  },
  noPage: {
    title: { fr: "Faire écrire sa page à cette tâche", en: "Make this task write its page" },
    why: {
      fr: "Les 3 dernières exécutions se sont terminées sans page de rapport.",
      en: "The last 3 runs ended without a report page.",
    },
    order: {
      fr: "Trouve pourquoi les exécutions de cette tâche planifiée ne rendent pas de page de rapport (un travail laissé en arrière-plan, un ordre qui ne se termine pas) et corrige ce qui le permet, dans ce dossier. À la fin, une exécution de la tâche écrit sa page de rapport et son résumé.",
      en: "Find why the runs of this scheduled task return no report page (work left in the background, an order that never ends) and fix what allows it, in this folder. In the end, a run of the task writes its report page and its recap.",
    },
    acceptance: {
      fr: ["Une exécution de la tâche écrit sa page de rapport", "Le résumé de l'exécution est rendu"],
      en: ["A run of the task writes its report page", "The recap of the run is returned"],
    },
  },
  failing: {
    title: { fr: "Corriger les échecs de cette tâche", en: "Fix the failures of this task" },
    why: {
      fr: "Les 3 dernières exécutions ont échoué, sans cause extérieure connue.",
      en: "The last 3 runs failed, with no known outside cause.",
    },
    order: {
      fr: "Lis le compte rendu des 3 dernières exécutions de cette tâche planifiée (ce qui a échoué, et pourquoi), trouve la cause dans ce dossier et corrige ce qui le permet. À la fin, une exécution de la tâche se termine sans échec.",
      en: "Read how the last 3 runs of this scheduled task ended (what failed, and why), find the cause in this folder and fix what allows it. In the end, a run of the task ends without a failure.",
    },
    acceptance: {
      fr: ["Une exécution de la tâche se termine sans échec", "La cause de l'échec est corrigée dans ce dossier"],
      en: ["A run of the task ends without a failure", "The cause of the failure is fixed in this folder"],
    },
  },
} as const;

const LANGS: readonly RoutineLang[] = ["fr", "en"];

/** The words of a rule in one language, in the shape of a proposal. */
function wordsOf(rule: (typeof RULES)[keyof typeof RULES], lang: RoutineLang): {
  title: string;
  why: string;
  order: string;
  acceptance: string[];
} {
  const said = rule as { title: Record<RoutineLang, string>; why: Record<RoutineLang, string> };
  const built = rule as {
    order?: Record<RoutineLang, string>;
    acceptance?: Record<RoutineLang, readonly string[]>;
  };
  return {
    title: said.title[lang],
    why: said.why[lang],
    order: built.order?.[lang] ?? "",
    acceptance: built.acceptance ? [...built.acceptance[lang]] : [],
  };
}

/**
 * The proposals the rules of the daemon make for a task. `runs` are its runs, newest first;
 * `existing` the proposals it already holds, the refused ones included (a rule does not ask twice);
 * `outside` says of a failed run that its failure came from outside the task (a quota, the
 * network, the Mac asleep): such a run is nothing to fix in the folder.
 */
export function routineRuleProposals(
  schedule: ScheduleRecord,
  runs: readonly ScheduleRun[],
  existing: readonly RoutineProposal[],
  lang: RoutineLang,
  outside: (run: ScheduleRun) => boolean = () => false
): RoutineProposalDraft[] {
  const recent = runs.slice(0, ROUTINE_RULE_RUNS);
  if (recent.length < ROUTINE_RULE_RUNS) return [];
  const taken = new Set(existing.map((proposal) => foldRoutineTitle(proposal.title)));
  const said = (rule: { title: Record<RoutineLang, string> }): boolean =>
    LANGS.some((language) => taken.has(foldRoutineTitle(rule.title[language])));
  const drafts: RoutineProposalDraft[] = [];

  // Three pages in a row that say the same thing: the task could run only when its result changes.
  const steady = RULES.onlyWhenChanged;
  if (
    !schedule.onlyWhenChanged &&
    !said(steady) &&
    recent.every((run) => run.end === "done" && Boolean(run.reportHtml))
  ) {
    const texts = recent.map((run) => run.reportHtml ?? "");
    const same = texts.slice(1).every((older, index) => {
      const changes = pageLineChanges(older, texts[index] ?? "");
      return changes.added.length === 0 && changes.removed.length === 0;
    });
    if (same) {
      drafts.push({ ...wordsOf(steady, lang), verifyCommand: null, patch: { onlyWhenChanged: true } });
    }
  }

  // Three runs in a row without their page, none asked by hand.
  const mute = RULES.noPage;
  if (
    !said(mute) &&
    recent.every(
      (run) =>
        run.status === "completed" &&
        run.reason !== "manual" &&
        (run.end === "silent" || run.end === "unfinished")
    )
  ) {
    drafts.push({ ...wordsOf(mute, lang), verifyCommand: null, patch: null });
  }

  // Three failures in a row that no outside cause explains.
  const failing = RULES.failing;
  if (
    !said(failing) &&
    recent.every((run) => run.status === "completed" && run.end === "failed" && !outside(run))
  ) {
    drafts.push({ ...wordsOf(failing, lang), verifyCommand: null, patch: null });
  }
  return drafts;
}
