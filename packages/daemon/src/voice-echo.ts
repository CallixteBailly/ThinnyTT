/**
 * What the assistant just said aloud. After a reply the microphone stays open for a follow-up, and
 * the speakers send the reply back: a sentence heard again that repeats what was just said is the
 * assistant's own voice, not an order. On 2026-12-04 that echo started six agent sessions in a row.
 */

/** Shortest run of characters, accents and punctuation aside, that marks a sentence as an echo. */
export const ECHO_MIN_RUN = 24;
/** How long a reply still counts as said once it has been spoken. */
export const ECHO_WINDOW_MS = 30_000;
/** Speaking time allowed per character of a reply, before the window starts. */
export const ECHO_MS_PER_CHAR = 70;
/** Replies kept, so several can come back within their window. */
const KEPT_REPLIES = 8;
/** Only the start of a very long reply is compared. */
const MAX_CHARS = 3000;

/** Lower case, no accent, letters and digits only, single spaces. */
export function normalizeSpoken(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Length of the longest stretch the two texts share. */
export function longestCommonRun(a: string, b: string): number {
  if (a.length === 0 || b.length === 0) return 0;
  let best = 0;
  let previous = new Int32Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    const current = new Int32Array(b.length + 1);
    for (let j = 1; j <= b.length; j++) {
      if (a.charCodeAt(i - 1) === b.charCodeAt(j - 1)) {
        const run = previous[j - 1]! + 1;
        current[j] = run;
        if (run > best) best = run;
      }
    }
    previous = current;
  }
  return best;
}

export class SpokenReplies {
  private readonly said: { text: string; at: number }[] = [];

  constructor(private readonly now: () => number = () => Date.now()) {}

  /** Notes a reply on its way to the speakers. */
  remember(text: string): void {
    const normalized = normalizeSpoken(text.slice(0, MAX_CHARS));
    // Too short to be mistaken for a sentence coming back.
    if (normalized.length < ECHO_MIN_RUN) return;
    this.said.push({ text: normalized, at: this.now() });
    if (this.said.length > KEPT_REPLIES) this.said.splice(0, this.said.length - KEPT_REPLIES);
  }

  /** The longest stretch of a reply still counted as said that `heard` repeats. Zero when it repeats none. */
  echoedRun(heard: string, now: number = this.now()): number {
    const needle = normalizeSpoken(heard.slice(0, MAX_CHARS));
    if (needle.length < ECHO_MIN_RUN) return 0;
    let best = 0;
    for (const reply of this.said) {
      // A reply stays "said" while it is being spoken, then for the window.
      if (now - reply.at > ECHO_WINDOW_MS + reply.text.length * ECHO_MS_PER_CHAR) continue;
      const run = longestCommonRun(needle, reply.text);
      if (run > best) best = run;
      if (best === needle.length) break;
    }
    return best;
  }

  /** True when `heard` repeats a sentence the assistant said aloud and may still be speaking. */
  echoes(heard: string, now: number = this.now()): boolean {
    return this.echoedRun(heard, now) >= ECHO_MIN_RUN;
  }
}
