/**
 * The decider (D15): four short questions the daemon answers on its own or with one call of the
 * model of the assistant. `for_me` says whether an order that began without the wake word was
 * addressed to the assistant, `done` says whether a batch of Computer Use seems finished, `risky`
 * says whether an acting step could send, delete, pay or sign in something, and `stale` says
 * whether the screen changed too much between two steps of a batch. A local answer costs
 * microseconds and works offline; the model backend asks the lane of the assistant without tools
 * and falls back to the local answer on a failure, a timeout or an answer that does not parse.
 * The facts the model receives never carry the text of an order: its length and its words of
 * question only.
 */
import { matchLocalCommand, normalizeSpokenOrder, type ComputerUseActionName, type DeciderVerdictDto } from "@thinnytt/shared";

export type DeciderKind = "for_me" | "done" | "risky" | "stale";

export type DeciderContext =
  | { kind: "for_me"; text: string; wakeWord: boolean; hotkey: boolean }
  | { kind: "done"; steps: ReadonlyArray<{ acting: boolean; visibleChange: boolean | null }> }
  | {
      kind: "risky";
      action: ComputerUseActionName;
      targetName: string | null;
      targetRole: string | null;
      fieldType: "secure" | "text_area" | "text_field" | null;
      lineBreak: boolean;
    }
  | { kind: "stale"; before: string | null; after: string | null };

export interface DeciderOptions {
  getMode: () => "local" | "model";
  /** Asks the model of the assistant without tools; null when there is no lane or it failed. */
  askModel?: (kind: DeciderKind, facts: string) => Promise<string | null>;
  now?: () => number;
  timeoutMs?: number;
}

/** How long the model of the decider may take, in ms (D15). */
export const DECIDER_TIMEOUT_MS = 2500;
/** How long a batch waits for the answer of `done`, in ms (D16). */
export const DECIDER_DONE_WAIT_MS = 900;
/** The words of a question, as the order holds them once normalized (D15). */
const QUESTION_WORDS = new Set([
  "quel",
  "quelle",
  "quand",
  "ou",
  "combien",
  "pourquoi",
  "comment",
  "who",
  "what",
  "when",
  "where",
  "why",
  "how",
]);
/** The words that call the assistant at the beginning of an order (D15). */
const CALL_WORDS = new Set(["thinnytt", "thinny", "bonjour", "hello", "hey"]);
/** The words that make a step risky when the target or the kind of text holds one (D15). */
const RISKY_WORDS: ReadonlyArray<string> = Object.freeze([
  "envoyer",
  "supprimer",
  "payer",
  "paiement",
  "acheter",
  "achat",
  "commander",
  "transferer",
  "publier",
  "mot de passe",
  "send",
  "delete",
  "remove",
  "pay",
  "purchase",
  "buy",
  "checkout",
  "submit",
  "sign in",
  "password",
]);
/** Over this share of cells changed, the screen is stale (D15). */
const STALE_ON = 0.35;
/** Under this share of cells changed, the screen is still in place (D15). */
const STALE_OFF = 0.1;

/** The system message of the one ask of the decider (the lane uses it without tools, 80 tokens). */
export const DECIDER_MODEL_PROMPT =
  "You judge one narrow question for an assistant that acts on a Mac. " +
  'Answer one JSON object {"answer": true|false|null} and nothing else: true for yes, false for no, ' +
  "null when you cannot say.";

/** Lowers a name and strips its accents, so the risky words match as they are spoken. */
function foldName(text: string | null): string {
  if (!text) return "";
  return text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function verdict(
  context: DeciderContext,
  answer: boolean | null,
  confidence: number,
  reason: string,
  now: () => number,
  startedAt: number,
): DeciderVerdictDto {
  return { kind: context.kind, answer, confidence, reason, backend: "local", ms: now() - startedAt };
}

/** Whether the order holds a question mark or one of the words of a question. */
function asksSomething(text: string): boolean {
  if (text.includes("?")) return true;
  const words = normalizeSpokenOrder(text).split(" ").filter(Boolean);
  return words.some((word) => QUESTION_WORDS.has(word));
}

/** Whether the order begins with a word that calls the assistant. */
function beginsWithCallWord(text: string): boolean {
  const words = normalizeSpokenOrder(text).split(" ").filter(Boolean);
  return words.length > 0 && CALL_WORDS.has(words[0]!);
}

/** True when the name of the target or its role holds a risky word, or the field is a password. */
function holdsRiskyWord(targetName: string | null, targetRole: string | null, fieldType: "secure" | "text_area" | "text_field" | null): boolean {
  if (fieldType === "secure") return true;
  const haystack = `${foldName(targetName)} ${foldName(targetRole)}`;
  return RISKY_WORDS.some((word) => haystack.includes(word));
}

/**
 * The share of cells that differ between two signatures of the screen; null when one is missing.
 * A signature is a string whose character codes are the values of the cells of the miniature.
 */
export function signatureChange(before: string | null, after: string | null): number | null {
  if (!before || !after) return null;
  const common = Math.min(before.length, after.length);
  if (common === 0) return null;
  let changed = 0;
  for (let index = 0; index < common; index++) {
    if (after.charCodeAt(index) !== before.charCodeAt(index)) changed += 1;
  }
  return changed / common;
}

/** The local answer of the decider (D15): the table of the plan, in microseconds, offline. */
export function localVerdict(context: DeciderContext, now: () => number = Date.now): DeciderVerdictDto {
  const startedAt = now();
  switch (context.kind) {
    case "for_me": {
      if (context.wakeWord || context.hotkey) {
        return verdict(context, true, 0.9, "wake_word_or_hotkey", now, startedAt);
      }
      if (beginsWithCallWord(context.text)) {
        return verdict(context, true, 0.6, "calling_word", now, startedAt);
      }
      if (asksSomething(context.text)) {
        return verdict(context, true, 0.6, "question", now, startedAt);
      }
      if (matchLocalCommand(context.text) !== null) {
        return verdict(context, true, 0.6, "shortcut", now, startedAt);
      }
      return verdict(context, false, 0.6, "no_sign_of_a_request", now, startedAt);
    }
    case "done": {
      const acting = context.steps.filter((step) => step.acting);
      if (acting.length > 0 && acting.every((step) => step.visibleChange === true)) {
        return verdict(context, true, 0.5, "every_acting_step_changed_screen", now, startedAt);
      }
      const last = acting[acting.length - 1];
      if (last && last.visibleChange === false) {
        return verdict(context, false, 0.7, "last_acting_step_changed_nothing", now, startedAt);
      }
      return verdict(context, null, 0.5, "not_enough_information", now, startedAt);
    }
    case "risky": {
      if (holdsRiskyWord(context.targetName, context.targetRole, context.fieldType)) {
        return verdict(context, true, 0.8, "risky_word", now, startedAt);
      }
      if (context.lineBreak && context.fieldType === "text_area") {
        return verdict(context, true, 0.5, "return_in_text_area", now, startedAt);
      }
      const role = foldName(context.targetRole);
      const isButton = role.includes("button");
      if (isButton) {
        return verdict(context, false, 0.9, "ordinary_button", now, startedAt);
      }
      if (context.fieldType === "text_field" && !context.lineBreak) {
        return verdict(context, false, 0.9, "ordinary_field", now, startedAt);
      }
      return verdict(context, null, 0.5, "not_enough_information", now, startedAt);
    }
    case "stale": {
      const share = signatureChange(context.before, context.after);
      if (share === null) {
        return verdict(context, null, 0.5, "no_signature", now, startedAt);
      }
      if (share > STALE_ON) {
        return verdict(context, true, 0.7, "screen_changed_over_35", now, startedAt);
      }
      if (share < STALE_OFF) {
        return verdict(context, false, 0.8, "screen_changed_under_10", now, startedAt);
      }
      return verdict(context, null, 0.5, "not_enough_information", now, startedAt);
    }
  }
}

/** The facts a kind sends to the model: never the text of an order, only its shape (D15). */
export function deciderFacts(context: DeciderContext): string {
  switch (context.kind) {
    case "for_me": {
      return [
        `A voice order of ${context.text.length} characters began without the wake word and without the hotkey.`,
        `Begins with a word that calls the assistant: ${beginsWithCallWord(context.text) ? "yes" : "no"}.`,
        `Holds a question mark or a word of a question: ${asksSomething(context.text) ? "yes" : "no"}.`,
        `Matches a spoken shortcut: ${matchLocalCommand(context.text) !== null ? "yes" : "no"}.`,
        "Answer true if the order is addressed to the assistant, false if it was said to someone else.",
      ].join(" ");
    }
    case "done": {
      const acting = context.steps.filter((step) => step.acting);
      const changed = acting.filter((step) => step.visibleChange === true).length;
      const unchanged = acting.filter((step) => step.visibleChange === false).length;
      return [
        `A batch of Computer Use ended: ${acting.length} acting steps, ${changed} of them visibly changed the screen, ${unchanged} changed nothing.`,
        "Answer true if the batch seems to have accomplished what was asked, false if it clearly did not, null if you cannot say.",
      ].join(" ");
    }
    case "risky": {
      const target = context.targetName ? ` named "${context.targetName}"` : "";
      const role = context.targetRole ? ` of role ${context.targetRole}` : "";
      const field = context.fieldType ? ` in a ${context.fieldType}` : "";
      const enter = context.lineBreak ? " with Return pressed after" : "";
      return [
        `The next step ${context.action}${target}${role}${field}${enter} is about to run on the Mac of the user.`,
        "Answer true if it could send, delete, pay, buy, publish or sign in something, false if it is harmless.",
      ].join(" ");
    }
    case "stale": {
      const share = signatureChange(context.before, context.after);
      return [
        `The share of the screen miniature that changed since the previous step of the batch is ${share === null ? "unknown" : share.toFixed(2)}.`,
        "Answer true if the screen changed too much for the next step to be safe, false if it is still in place.",
      ].join(" ");
    }
  }
}

/** The boolean a model answer carries, or null when the answer does not parse. */
export function parseDeciderAnswer(raw: string): boolean | null | undefined {
  const match = raw.match(/\{[^{}]*\}/);
  if (!match) return undefined;
  try {
    const parsed = JSON.parse(match[0]) as { answer?: unknown };
    const answer = parsed.answer;
    if (answer === true || answer === false || answer === null) return answer;
    return undefined;
  } catch {
    return undefined;
  }
}

export class Decider {
  private readonly getMode: () => "local" | "model";
  private readonly askModel?: (kind: DeciderKind, facts: string) => Promise<string | null>;
  private readonly now: () => number;
  private readonly timeoutMs: number;

  constructor(options: DeciderOptions) {
    this.getMode = options.getMode;
    this.askModel = options.askModel;
    this.now = options.now ?? Date.now;
    this.timeoutMs = options.timeoutMs ?? DECIDER_TIMEOUT_MS;
  }

  /**
   * The verdict of one question (D15). The model backend runs when the mode says model, when a
   * lane exists, and when the local answer is not already final: the fast path of `risky`
   * (ordinary button or plain line) and every answer of `stale` stay local. Anything else the
   * model says travels as `backend: "model"`; a failure, a timeout or an answer that does not
   * parse falls back to the local verdict and the backend says local.
   */
  public async ask(context: DeciderContext): Promise<DeciderVerdictDto> {
    const startedAt = this.now();
    const local = localVerdict(context, this.now);
    const mode = this.getMode();
    if (mode !== "model" || !this.askModel || !this.modelMayAnswer(context, local)) {
      return local;
    }
    const answer = await this.askWithTimeout(context.kind, deciderFacts(context));
    if (answer === null) return local;
    const parsed = parseDeciderAnswer(answer);
    if (parsed === undefined) return local;
    return {
      kind: context.kind,
      answer: parsed,
      confidence: parsed === null ? 0.5 : 0.7,
      reason: "model",
      backend: "model",
      ms: this.now() - startedAt,
    };
  }

  /** Whether the question is worth the model: stale is local only, and the fast path of risky too. */
  private modelMayAnswer(context: DeciderContext, local: DeciderVerdictDto): boolean {
    if (context.kind === "stale") return false;
    if (context.kind === "risky" && local.answer === false && local.reason === "ordinary_button") return false;
    if (context.kind === "risky" && local.answer === false && local.reason === "ordinary_field") return false;
    if (context.kind === "for_me" && local.confidence >= 0.9) return false;
    return true;
  }

  /** One ask of the lane, bounded by the timeout; a failure or a wait too long answers null. */
  private async askWithTimeout(kind: DeciderKind, facts: string): Promise<string | null> {
    const lane = this.askModel!;
    const guarded = (async () => {
      try {
        return await lane(kind, facts);
      } catch {
        return null;
      }
    })();
    const timeout = new Promise<null>((resolve) => {
      const timer = setTimeout(() => resolve(null), this.timeoutMs);
      timer.unref?.();
    });
    return await Promise.race([guarded, timeout]);
  }
}

/** The text of a signature of the screen: one character by cell, its code the value of the cell. */
export function signatureToText(signature: Uint8Array): string {
  return Buffer.from(signature).toString("latin1");
}
