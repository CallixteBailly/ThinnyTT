import type { AssistantActionResult } from "@thinnytt/shared";

/**
 * How a turn of the assistant ends when the model gives no answer to give away.
 *
 * Before 2026-12-18 each request had 600 tokens, reasoning included: the reasoning of the model
 * used them, the answer came back empty or cut, and the daemon answered "OK" (an empty answer),
 * "Actions executed." (ten turns of tools) or ran a tool on arguments read as empty. The reply
 * then said anything but what had happened.
 */

/** Tokens one request of the chat may spend, reasoning included. */
export const CHAT_TURN_MAX_TOKENS = 2500;

/** True when the model gave no text at all. */
export function answerIsEmpty(content: string): boolean {
  return content.trim().length === 0;
}

/** True when the budget of tokens stopped the answer before its end. */
export function answerIsCut(finishReason: string | null | undefined): boolean {
  return finishReason === "length";
}

/**
 * The instruction of the last ask of a turn, when the turns of tools are over: the model answers
 * with what it has, and says what it could not do.
 */
export function closingInstruction(): string {
  return (
    "The tool turns are over: answer the user now, in their language, with what you have. " +
    "Say plainly what you could not do or read, and never answer with a bare acknowledgement."
  );
}

/** What the model is told when the arguments of its call arrived incomplete. */
export function cutArgumentsError(): { summary: string; error: string } {
  return {
    summary: "Arguments arrived cut: the answer stopped on its budget of tokens",
    error:
      "The arguments of this call arrived cut (the answer stopped on its budget of tokens): nothing was run. " +
      "Call the tool again with fewer or shorter arguments.",
  };
}

/**
 * Parses the arguments of a tool call. Null when they are not a JSON object: a call that stopped
 * on the budget gives a broken text, and it is refused as a whole instead of running on nothing.
 */
export function readToolArguments(text: string | null | undefined): Record<string, unknown> | null {
  if (!text || !text.trim()) return {};
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Each line of a list of actions, the identical ones counted together. */
function actionLines(actions: readonly AssistantActionResult[]): string {
  const counts = new Map<string, { count: number; label: string }>();
  for (const action of actions) {
    const label = `${action.tool} (${action.summary})`;
    const known = counts.get(label);
    if (known) known.count += 1;
    else counts.set(label, { count: 1, label });
  }
  return [...counts.values()]
    .map((entry) => (entry.count > 1 ? `${entry.label} x${entry.count}` : entry.label))
    .join(", ");
}

/**
 * The reply written by the daemon when the model gave none: what was done, what failed and why,
 * in the language of the user. `turns-over`: the turns of tools ran out. `model-silent`: the
 * model answered nothing, twice.
 */
export function closingReport(
  actions: readonly AssistantActionResult[],
  language: "fr" | "en",
  cause: "turns-over" | "model-silent",
): { replyText: string; speechText: string } {
  const done = actions.filter((action) => action.ok);
  const failed = actions.filter((action) => !action.ok);
  const fr = language !== "en";

  const head =
    cause === "turns-over"
      ? fr
        ? "Je me suis arrêté sans aller au bout de ta demande, et je n'ai pas de réponse à te donner."
        : "I stopped before the end of your request, and I have no answer to give you."
      : fr
        ? "Je n'ai pas réussi à rédiger une réponse : le modèle n'a rien renvoyé."
        : "I could not write a reply: the model returned nothing.";

  const lines: string[] = [head];
  if (done.length > 0) lines.push(`${fr ? "Fait" : "Done"} : ${actionLines(done)}.`);
  if (failed.length > 0) lines.push(`${fr ? "Sans succès" : "Without success"} : ${actionLines(failed)}.`);
  lines.push(fr ? "Dis-moi si tu veux que je m'y prenne autrement." : "Tell me if you want me to try another way.");

  const replyText = lines.join("\n");

  let speechText: string;
  if (actions.length === 0) {
    speechText = fr
      ? "Je n'ai pas réussi à rédiger une réponse. Peux-tu reformuler ?"
      : "I could not write a reply. Could you rephrase?";
  } else {
    // One action agrees in the singular, in French as in the spoken count.
    const many = (count: number) => count > 1;
    const counts = fr
      ? `${done.length} action${many(done.length) ? "s ont" : " a"} réussi, ${failed.length} ${many(failed.length) ? "ont" : "a"} échoué.`
      : `${done.length} action${many(done.length) ? "s" : ""} succeeded, ${failed.length} failed.`;
    speechText = fr
      ? `Je me suis arrêté sans aller au bout. ${counts} Le détail est dans la conversation.`
      : `I stopped before the end. ${counts} The details are in the conversation.`;
  }

  return { replyText, speechText };
}
