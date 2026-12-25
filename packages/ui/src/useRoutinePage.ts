import { useCallback, useEffect, useRef, useState } from "react";
import {
  ROUTINE_WORDS,
  type RoutinePageModel,
  type RoutineRefusal,
  type RoutineRunDetail,
  type ScheduleRecord,
} from "@thinnytt/shared";
import { api } from "./api";
import type { UiLang } from "./i18n";

/**
 * The task whose page a session shows: the one it reuses, or the one of its last run. Several
 * tasks may lead to one session: the one asked from the panel then wins, as long as it leads there.
 */
export function scheduleOfSession(
  schedules: readonly ScheduleRecord[],
  sessionId: string,
  askedId: string | null,
): ScheduleRecord | null {
  const leads = (schedule: ScheduleRecord) =>
    schedule.lastSessionId === sessionId || schedule.sessionId === sessionId;
  const asked = askedId === null ? undefined : schedules.find((schedule) => schedule.id === askedId && leads(schedule));
  return asked ?? schedules.find(leads) ?? null;
}

/** What the hook keeps for one task: its page, the run picked in its history, and what is on its way. */
interface Kept {
  /** The task the page is kept for. Null when no task is open. */
  id: string | null;
  model: RoutinePageModel | null;
  /** Why the page could not be read, once it could not. */
  error: string | null;
  /** The run whose page the column shows in place of the current one. Null for the current page. */
  pickedId: string | null;
  run: RoutineRunDetail | null;
  /** The proposal whose decision is on its way. */
  deciding: string | null;
  /** The run whose page was just asked for. */
  asking: string | null;
}

const EMPTY = { model: null, error: null, pickedId: null, run: null, deciding: null, asking: null };

/** The words of a failure of the page: a refusal of the daemon in the language of the console, else its message. */
export function routineFailure(err: unknown, lang: UiLang): string {
  const code = (err as { code?: unknown }).code;
  if (typeof code === "string" && code in ROUTINE_WORDS[lang].refusal) {
    return ROUTINE_WORDS[lang].refusal[code as RoutineRefusal];
  }
  return err instanceof Error ? err.message : String(err);
}

export interface RoutinePageHost {
  /** The page of the task: null until it is read, or when it could not be. */
  model: RoutinePageModel | null;
  /** Why the page could not be read, once it could not. */
  error: string | null;
  /** The run picked in the history, whose page shows in place of the current one. Null for the current page. */
  pickedId: string | null;
  /** The page of that run, once read. */
  run: RoutineRunDetail | null;
  /** Shows the page of a run of the history, or the current page again (null). */
  pick: (runId: string | null) => void;
  /** The proposal whose decision is on its way. */
  deciding: string | null;
  /** Validates or refuses a proposal made for the task. */
  decide: (proposalId: string, decision: "accept" | "refuse") => void;
  /** The run whose page was just asked for. */
  asking: string | null;
  /** Asks the agent of a run that wrote no page for the page of that run. */
  askPage: (runId: string) => void;
  /** Shows the file of the page: selected in the Finder, or opened as the system opens it. */
  showFile: (where: "finder" | "browser") => void;
}

/**
 * The page of one scheduled task, read when its session opens and again each time the daemon
 * writes the page (`revision` then changes). Another task starts with a clean slate, on the first
 * frame that shows it: nothing of a page lingers over the facts of the next one. Without a task
 * the host stays empty.
 */
export function useRoutinePage(
  scheduleId: string | null,
  revision: number,
  lang: UiLang,
  onError: (message: string) => void
): RoutinePageHost {
  const [read, setRead] = useState<Kept>({ id: null, ...EMPTY });
  const [round, setRound] = useState(0);
  const current = read.id === scheduleId ? read : { id: scheduleId, ...EMPTY };
  if (current !== read) setRead(current);
  const pickedRef = useRef<string | null>(current.pickedId);
  pickedRef.current = current.pickedId;
  const langRef = useRef(lang);
  langRef.current = lang;

  useEffect(() => {
    if (!scheduleId) return;
    let live = true;
    const id = scheduleId;
    const picked = pickedRef.current;
    // What was read stays while the page is read again: only its failure is said beside it.
    void api.schedulePage(id).then(
      (model) => {
        if (live) setRead((prev) => (prev.id === id ? { ...prev, model, error: null } : prev));
      },
      (err: unknown) => {
        const error = routineFailure(err, langRef.current);
        if (live) setRead((prev) => (prev.id === id ? { ...prev, error } : prev));
      }
    );
    // The run picked in the history is read again too: it may have ended since.
    if (picked !== null) {
      void api.scheduleRunPage(id, picked).then(
        (run) => {
          if (live) setRead((prev) => (prev.id === id && prev.pickedId === picked ? { ...prev, run } : prev));
        },
        () => {
          if (live) setRead((prev) => (prev.id === id && prev.pickedId === picked ? { ...prev, run: null } : prev));
        }
      );
    }
    return () => {
      live = false;
    };
  }, [scheduleId, revision, round]);

  const pick = useCallback(
    (runId: string | null) => {
      const id = scheduleId;
      setRead((prev) => (prev.id === id ? { ...prev, pickedId: runId, run: null } : prev));
      if (!id || runId === null) return;
      void api.scheduleRunPage(id, runId).then(
        (run) => {
          // The reader may have moved to another run, or back to the current page, meanwhile.
          setRead((prev) => (prev.id === id && prev.pickedId === runId ? { ...prev, run } : prev));
        },
        (err: unknown) => {
          setRead((prev) => (prev.id === id && prev.pickedId === runId ? { ...prev, pickedId: null, run: null } : prev));
          onError(routineFailure(err, langRef.current));
        }
      );
    },
    [scheduleId, onError]
  );

  const decide = useCallback(
    (proposalId: string, decision: "accept" | "refuse") => {
      const id = scheduleId;
      if (!id) return;
      setRead((prev) => (prev.id === id ? { ...prev, deciding: proposalId } : prev));
      const done = () => setRead((prev) => (prev.id === id ? { ...prev, deciding: null } : prev));
      void api.decideScheduleProposal(id, proposalId, decision).then(
        () => {
          done();
          // The page is read again: a validated proposal says so at once, and names its session.
          setRound((n) => n + 1);
        },
        (err: unknown) => {
          done();
          onError(routineFailure(err, langRef.current));
        }
      );
    },
    [scheduleId, onError]
  );

  const askPage = useCallback(
    (runId: string) => {
      const id = scheduleId;
      if (!id) return;
      setRead((prev) => (prev.id === id ? { ...prev, asking: runId } : prev));
      const done = () => setRead((prev) => (prev.id === id ? { ...prev, asking: null } : prev));
      void api.askScheduleRunPage(id, runId).then(
        () => {
          done();
          setRound((n) => n + 1);
        },
        (err: unknown) => {
          done();
          onError(routineFailure(err, langRef.current));
        }
      );
    },
    [scheduleId, onError]
  );

  const showFile = useCallback(
    (where: "finder" | "browser") => {
      const id = scheduleId;
      if (!id) return;
      void api.showSchedulePage(id, where).catch((err: unknown) => onError(routineFailure(err, langRef.current)));
    },
    [scheduleId, onError]
  );

  return {
    model: current.model,
    error: current.error,
    pickedId: current.pickedId,
    run: current.run,
    pick,
    deciding: current.deciding,
    decide,
    asking: current.asking,
    askPage,
    showFile,
  };
}
