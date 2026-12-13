import { REPORT_VOCABULARY, splitTaskOutput } from "@thinnytt/shared";

/**
 * The note added to an order launched without the user (a scheduled task, a step of a mission):
 * the agent then ends with a report page written for that order and a short recap, for someone
 * who was away from the screen. A typed conversation gets no note and keeps its direct answer.
 */
export const CLOSING_NOTE = [
  "",
  "",
  "When the work is done, end your reply with two fenced code blocks, in the language of the order above.",
  "",
  "1. The report page the person will read: a fenced block whose language is `report`, holding HTML only and written for this exact order (what it asked, what you found, what the person should do next), not a generic summary.",
  '- Open with an <h1> that states the outcome in one sentence, then a <p class="r-lead"> of two or three sentences: what was asked, what was done, what came out.',
  '- Then only the sections this order calls for: a <table> for anything that compares or lists items; a <dl class="r-kpis"> for figures to read at a glance, one <div><dt>label</dt><dd>value</dd></div> per figure; a <ul class="r-todo"> for what is done and what is left, each <li> with class is-done or is-todo; an <ol class="r-steps"> for a sequence, each <li> with class is-done, is-failed or is-skipped; a <div class="r-grid"> for two sections side by side; an <aside class="r-note"> for what needs the person\'s attention, with class is-warn, is-good or is-bad for its tone; a <details><summary> for technical details.',
  `- Tags allowed: ${REPORT_VOCABULARY.tags.join(" ")}. No other tag, no style attribute, no class other than the ones named here (plus is-good, is-warn or is-bad on a <span>, a <td> or a <dd> to colour a state).`,
  "- Plain factual words, short sentences, no emoji, no em dash.",
  "",
  "2. The recap, a fenced block whose language is `recap`, with 3 to 5 short lines:",
  "- what was done, in plain words",
  "- the result",
  "- what needs the person's attention, if anything",
  "No tool names, no file paths, no technical steps inside the recap block. Technical details may follow after the blocks.",
].join("\n");

/** The order as the agent reads it, closed by the note. */
export function withClosingNote(prompt: string): string {
  return `${prompt}${CLOSING_NOTE}`;
}

/** True when a finished answer carries its report page or its recap: its session then opens on its report. */
export function closesWithReport(text: string): boolean {
  const { report, recap } = splitTaskOutput(text);
  return report !== null || recap !== null;
}
