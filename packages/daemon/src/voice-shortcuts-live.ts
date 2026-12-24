/**
 * The shortcut of a request while it is still spoken (D2). Pure: the daemon feeds the partial
 * transcripts in and asks at the time of each due date; nothing here waits by itself. The same
 * table, the same phrases and the same normalization as the shortcut of the commit decide, so an
 * order means the same thing while it is spoken and once it is committed.
 */
import {
  LOCAL_COMMAND_PHRASE_TEXTS,
  localCommandIsPrefixOfLonger,
  matchLocalCommand,
  normalizeSpokenOrder,
  type LocalCommandMatch,
} from "@thinnytt/shared";

/** What a partial made the tracker decide: a run now, or a run at dueAt unless a new partial comes. */
export interface LiveDecision {
  run?: LocalCommandMatch;
  dueAt?: number;
}

/** The decision at the commit. */
export interface FinalDecision {
  run?: LocalCommandMatch;
  /** The order without the phrases already run, normalized; empty when nothing remains. */
  remainder: string;
}

/** The grace without a new partial before a matched phrase runs (D2). */
export const LIVE_GRACE_MS = 250;
/** The longer grace for a phrase that begins a longer phrase of the table ("descends"). */
export const LIVE_GRACE_PREFIX_MS = 600;

export class LiveShortcutTracker {
  private pending: { match: LocalCommandMatch; phrase: string; until: number } | null = null;
  private ranPhrases: string[] = [];

  onPartial(text: string, at: number): LiveDecision {
    if (text.trim() === "") return {};
    const normalized = normalizeSpokenOrder(text);
    if (normalized === "") return {};
    const match = matchLocalCommand(normalized);
    if (!match) {
      // The owner went on talking: whatever was matched before is no longer a phrase alone.
      this.pending = null;
      return {};
    }
    if (this.ranPhrases.includes(normalized)) return {};
    if (this.pending && this.pending.phrase === normalized) return { dueAt: this.pending.until };
    const grace = localCommandIsPrefixOfLonger(normalized) ? LIVE_GRACE_PREFIX_MS : LIVE_GRACE_MS;
    this.pending = { match, phrase: normalized, until: at + grace };
    return { dueAt: this.pending.until };
  }

  /** Called by the daemon at each due date it was given. */
  onTick(at: number): LiveDecision {
    if (!this.pending || at < this.pending.until) return {};
    const { match, phrase } = this.pending;
    this.pending = null;
    this.ranPhrases.push(phrase);
    return { run: match };
  }

  /** True when the normalized text is, or begins with, a phrase that already ran in this request. */
  private beginsWithRanPhrase(normalized: string): boolean {
    return this.ranPhrases.some((phrase) => normalized === phrase || normalized.startsWith(phrase + " "));
  }

  /** The commit: the final text is matched at once, without a grace. The first run wins. */
  onFinal(text: string, at: number): FinalDecision {
    void at;
    this.pending = null;
    let remainder = normalizeSpokenOrder(text);
    if (remainder === "") return { remainder: "" };
    // The whole final is a phrase of the table that begins with a phrase already run: the first
    // run wins and the rest is dropped, even when the two build different matches. Nothing leaks
    // to the model.
    if (matchLocalCommand(remainder) && this.beginsWithRanPhrase(remainder)) {
      return { remainder: "" };
    }
    // Otherwise the phrases already run come off the front, and the remainder goes on.
    let changed = true;
    while (changed) {
      changed = false;
      for (const phrase of this.ranPhrases) {
        if (remainder === phrase) {
          remainder = "";
          changed = true;
        } else if (remainder.startsWith(phrase + " ")) {
          remainder = remainder.slice(phrase.length + 1);
          changed = true;
        }
      }
    }
    if (remainder === "") return { remainder: "" };
    const run = matchLocalCommand(remainder);
    if (!run) return { remainder };
    // The phrase of the table that matched is the longest one the order begins with.
    const matched =
      LOCAL_COMMAND_PHRASE_TEXTS.filter((phrase) => remainder === phrase || remainder.startsWith(phrase + " ")).sort(
        (a, b) => b.length - a.length,
      )[0] ?? remainder;
    this.ranPhrases.push(matched);
    return { run, remainder: remainder.slice(matched.length).trim() };
  }

  reset(): void {
    this.pending = null;
    this.ranPhrases = [];
  }
}
