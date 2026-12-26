import { REPORT_VOCABULARY, ROUTINE_LIMITS, splitTaskOutput } from "@thinnytt/shared";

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

/**
 * The rest of the note, for a scheduled task whose page follows its runs: the agent says when it
 * leaves work running behind it, so ThinnyTT wakes the task then, and proposes what would make
 * the task better. Each proposal is validated or refused on the page, never applied as it came.
 */
export const ROUTINE_NOTE = [
  "",
  "",
  "3. When you leave work running behind you (a collection, a build, a script that is not over), end with a fenced block whose language is `pending`, holding one line: the number of minutes the work should take, then a short reason. ThinnyTT wakes this task then and asks for its page. Without that block, a turn that writes no page is read as a turn that found nothing.",
  "",
  `4. When you see what would make this task better (its order, its rhythm, a figure its page lacks, a check to add), write it in a fenced block whose language is \`proposals\`, holding a JSON array of at most ${ROUTINE_LIMITS.proposalsPerAnswer} objects. Each has \`title\`, \`why\`, and \`order\` (the order that builds the improvement, with the tests it needs), or \`patch\` (a change to the task itself, such as {"onlyWhenChanged": true} or {"timing": {"kind": "daily", "time": "08:00"}}), or both. Add \`acceptance\` (an array of short criteria a person can check) and \`verifyCommand\` (one shell command that must exit 0; plain words, no variable and no quote). The person validates or refuses each proposal on the page of the task; a validated one is built by a session of its own. Leave the block out when nothing is worth changing.`,
].join("\n");

/** The order as the agent reads it, closed by the note; with the rest of it for a scheduled task. */
export function withClosingNote(prompt: string, options: { routine?: boolean } = {}): string {
  return `${prompt}${CLOSING_NOTE}${options.routine ? ROUTINE_NOTE : ""}`;
}

/** The order that wakes a scheduled task whose last turn left work running, in the language of the settings. */
export function buildWakeOrder(input: { minutes: number; note: string | null }, lang: "fr" | "en"): string {
  if (lang === "en") {
    return [
      "ThinnyTT wakes this scheduled task.",
      "",
      `${input.minutes} minute${input.minutes === 1 ? "" : "s"} ago, your last turn ended on work left running in the background${input.note ? ` (${input.note})` : ""}. It should be over now.`,
      "",
      "Read what that work produced, then finish the order of this run: write its report page and its recap from that result, in the two fenced blocks asked above. Do not start that work again when it produced something. If it is still running, say what it is waiting for and end with a new `pending` block that says how many minutes are left.",
    ].join("\n");
  }
  return [
    "ThinnyTT réveille cette tâche planifiée.",
    "",
    `Il y a ${input.minutes} minute${input.minutes === 1 ? "" : "s"}, ton dernier tour s'est terminé sur un travail laissé en arrière-plan${input.note ? ` (${input.note})` : ""}. Il devrait être fini.`,
    "",
    "Lis ce que ce travail a produit, puis termine l'ordre de cette exécution : écris sa page de rapport et son résumé à partir de ce résultat, dans les deux blocs demandés plus haut. Ne relance pas ce travail s'il a produit quelque chose. S'il tourne encore, dis ce qu'il attend et termine par un nouveau bloc `pending` qui dit combien de minutes il reste.",
  ].join("\n");
}

/** True when a finished answer carries its report page or its recap: its session then opens on its report. */
export function closesWithReport(text: string): boolean {
  const { report, recap } = splitTaskOutput(text);
  return report !== null || recap !== null;
}
