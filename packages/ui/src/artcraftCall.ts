import { craftApp, type PendingArtCraftCall } from "@thinnytt/shared";
import type { UiLang } from "./i18n";
import { ntr } from "./nodStrings";
import { OPEN_CONNECTOR_INPUT_CHARS, openConnectorCallHasInput, openConnectorInputText } from "./openConnectorCall";

/**
 * What the card of a confirmation says of a waiting call on a Craft app of ArtCraft. The owner
 * says yes to one tool, on one app, in one folder, with one input: the card shows the four, as
 * they will run.
 */

/** The most of the input the card holds; past that, it says how long the input is. */
export const ARTCRAFT_INPUT_CHARS = OPEN_CONNECTOR_INPUT_CHARS;

export interface ArtCraftCallLines {
  /** The app the tool belongs to, by its name in the catalog, or by its id outside it. */
  app: string;
  /** The tool, by its name. */
  tool: string;
  /** The folder the tool will run in, as the call names it. Null when none could be taken. */
  root: string | null;
  /** The input as it will be sent, or an empty string when there is none. */
  input: string;
  /** How long the input is when the card shows only its start; null when it shows it whole. */
  more: string | null;
}

export function artcraftCallLines(lang: UiLang, call: PendingArtCraftCall): ArtCraftCallLines {
  const id = call.app ?? "";
  const app = craftApp(id)?.name ?? id;
  const head = {
    app: ntr(lang, "proposalCraftApp", { app }),
    tool: ntr(lang, "proposalCraftTool", { tool: call.tool ?? "" }),
    root: call.root ?? null,
  };
  if (!openConnectorCallHasInput(call.input)) return { ...head, input: "", more: null };
  const { text, total } = openConnectorInputText(call.input);
  return {
    ...head,
    input: text,
    more: total > ARTCRAFT_INPUT_CHARS ? ntr(lang, "proposalCallMore", { count: total }) : null,
  };
}
