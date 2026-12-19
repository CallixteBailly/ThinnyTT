import type { PendingOpenConnectorCall } from "@thinnytt/shared";
import type { UiLang } from "./i18n";
import { ntr } from "./nodStrings";

/**
 * What the card of a confirmation says of a waiting call of OpenConnector. The owner says yes to
 * one action, on one account, with one input: the card shows the three, as they will run.
 */

/** The most of the input the card holds; past that, it says how long the input is. */
export const OPEN_CONNECTOR_INPUT_CHARS = 600;

export interface OpenConnectorCallLines {
  /** The account the action will run on, named, or the default one in so many words. */
  account: string;
  /** The input as it will be sent, or an empty string when there is none. */
  input: string;
  /** How long the input is when the card shows only its start; null when it shows it whole. */
  more: string | null;
}

/** The input of a call as text, indented to be read, cut to what the card can hold. */
export function openConnectorInputText(input: unknown): { text: string; total: number } {
  let whole: string;
  try {
    whole = JSON.stringify(input ?? null, null, 2) ?? "";
  } catch {
    whole = String(input);
  }
  return { text: whole.length > OPEN_CONNECTOR_INPUT_CHARS ? whole.slice(0, OPEN_CONNECTOR_INPUT_CHARS) : whole, total: whole.length };
}

/** True when the call carries nothing: no input, or an empty object. */
export function openConnectorCallHasInput(input: unknown): boolean {
  if (input === null || input === undefined) return false;
  if (typeof input !== "object" || Array.isArray(input)) return true;
  return Object.keys(input as Record<string, unknown>).length > 0;
}

export function openConnectorCallLines(lang: UiLang, call: PendingOpenConnectorCall): OpenConnectorCallLines {
  const account = call.connectionName
    ? ntr(lang, "proposalCallAccount", { name: call.connectionName })
    : ntr(lang, "proposalCallDefaultAccount");
  if (!openConnectorCallHasInput(call.input)) return { account, input: "", more: null };
  const { text, total } = openConnectorInputText(call.input);
  return { account, input: text, more: total > OPEN_CONNECTOR_INPUT_CHARS ? ntr(lang, "proposalCallMore", { count: total }) : null };
}
