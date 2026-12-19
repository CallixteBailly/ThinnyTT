import type { TKey, Translate } from "./i18n";

/**
 * The subtitle of the centre header, in one sentence per view. Pure function, so it stays
 * easy to test: each view says only what counts for the reader on that view.
 */

export type HeadView =
  | { kind: "dashboard"; open: number; running: number; waiting: number; failed: number }
  | { kind: "schedules"; total: number; active: number; paused: number }
  | { kind: "project"; open: number; total: number; running: number }
  | { kind: "settings" }
  | { kind: "none" };

/** A counted part of the sentence, in the singular when the count is one. */
function part(t: Translate, count: number, oneKey: TKey, manyKey: TKey): string {
  return t(count === 1 ? oneKey : manyKey, { n: count });
}

export function headSubtitle(view: HeadView, t: Translate): string {
  switch (view.kind) {
    case "dashboard": {
      const pieces: string[] = [part(t, view.open, "headSessionsOne", "headSessionsMany")];
      if (view.running > 0) pieces.push(t("runningCount", { n: view.running }));
      if (view.waiting > 0) pieces.push(t("headWaiting", { n: view.waiting }));
      if (view.failed > 0) pieces.push(t("headFailed", { n: view.failed }));
      // No open session: no sentence at all, the header shows the title alone.
      return view.open > 0 ? pieces.join(" · ") : "";
    }
    case "schedules": {
      if (view.total <= 0) return "";
      const pieces: string[] = [part(t, view.total, "headTasksOne", "headTasksMany")];
      if (view.active > 0) pieces.push(part(t, view.active, "headTasksActiveOne", "headTasksActiveMany"));
      if (view.paused > 0) pieces.push(t("headTasksPaused", { n: view.paused }));
      return pieces.join(" · ");
    }
    case "project": {
      const pieces: string[] = [
        part(t, view.open, "headProjectOpenOne", "headProjectOpenMany"),
        part(t, view.total, "headTotalOne", "headTotalMany"),
      ];
      if (view.running > 0) pieces.push(t("runningCount", { n: view.running }));
        return pieces.join(" · ");
    }
    case "settings":
      // Not a count: the one sentence that says how the page saves.
      return t("settingsApplyAtOnce");
    case "none":
      return "";
  }
}
