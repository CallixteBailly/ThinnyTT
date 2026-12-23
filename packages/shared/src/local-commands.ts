/**
 * Spoken shortcuts that run on the Mac without going to a model: the phrases of the settings
 * page, the normalization of a spoken order and the pure matcher that says whether an order is
 * one of the shortcuts. Nothing here calls a model, the Computer Use helper or the network.
 */

/** What a spoken shortcut does. */
export type LocalCommandKind =
  | "scroll_down" | "scroll_up" | "scroll_more" | "scroll_top" | "scroll_bottom"
  | "next_tab" | "previous_tab" | "new_tab" | "reopen_tab" | "tab_number" | "last_tab"
  | "back" | "forward" | "address_bar" | "find_in_page" | "reload"
  | "zoom_in" | "zoom_out" | "zoom_reset"
  | "open_app" | "switch_app"
  | "copy" | "paste" | "select_all" | "save"
  | "enter" | "escape" | "arrow" | "page_down" | "page_up"
  | "click" | "double_click" | "right_click" | "stop";

/** How far a scroll order goes. */
export type LocalScrollAmount = "default" | "little" | "lot";

export interface LocalCommandMatch {
  kind: LocalCommandKind;
  /** The app an open_app order names, as the helper resolves it ("Chrome", "Safari"). */
  app?: string;
  /** The tab an order names, 1 to 9. */
  number?: number;
  direction?: "up" | "down" | "left" | "right";
  amount?: LocalScrollAmount;
}

export interface LocalCommandPhrase {
  kind: LocalCommandKind;
  /** One example by language, as the settings page shows it. */
  fr: string;
  en: string;
}

/** The apps an open_app or switch_app order can name: the canonical name first, then the aliases the voice may say. */
export const VOICE_APPS = Object.freeze({
  Chrome: Object.freeze(["chrome"]),
  Safari: Object.freeze(["safari"]),
  Firefox: Object.freeze(["firefox"]),
  Arc: Object.freeze(["arc"]),
  Terminal: Object.freeze(["terminal"]),
  Notes: Object.freeze(["notes"]),
  Calendar: Object.freeze(["calendar", "agenda"]),
  Finder: Object.freeze(["finder", "fichiers", "files"]),
  Messages: Object.freeze(["messages"]),
  Mail: Object.freeze(["mail", "courrier"]),
  Music: Object.freeze(["music", "musique"]),
  Maps: Object.freeze(["maps", "plans"]),
  Photos: Object.freeze(["photos"]),
  Calculator: Object.freeze(["calculator", "calculatrice"]),
  "Visual Studio Code": Object.freeze(["vscode", "vs code", "code"]),
  Codex: Object.freeze(["codex"]),
  ZCode: Object.freeze(["zcode"]),
  ThinnyTT: Object.freeze(["thinnytt", "thinny"]),
});

/** The phrases of the settings page, in rows: one id by row of the table of the spec (D5). */
const COMMAND_GROUP_ROWS: Array<{ id: string; phrases: LocalCommandPhrase[] }> = [
  {
    id: "scroll",
    phrases: [
      { kind: "scroll_down", fr: "Descend", en: "Scroll down" },
      { kind: "scroll_up", fr: "Monte", en: "Scroll up" },
      { kind: "scroll_top", fr: "Tout en haut", en: "Scroll to top" },
      { kind: "scroll_bottom", fr: "Tout en bas", en: "Scroll to bottom" },
    ],
  },
  {
    id: "tabs",
    phrases: [
      { kind: "next_tab", fr: "Onglet suivant", en: "Next tab" },
      { kind: "previous_tab", fr: "Onglet précédent", en: "Previous tab" },
      { kind: "new_tab", fr: "Nouvel onglet", en: "New tab" },
      { kind: "reopen_tab", fr: "Rouvre l'onglet", en: "Reopen tab" },
      { kind: "tab_number", fr: "Onglet trois", en: "Tab three" },
      { kind: "last_tab", fr: "Dernier onglet", en: "Last tab" },
    ],
  },
  {
    id: "navigation",
    phrases: [
      { kind: "back", fr: "Retour", en: "Back" },
      { kind: "forward", fr: "Avance", en: "Forward" },
      { kind: "address_bar", fr: "Barre d'adresse", en: "Address bar" },
      { kind: "find_in_page", fr: "Cherche dans la page", en: "Find in page" },
      { kind: "reload", fr: "Recharge", en: "Reload" },
    ],
  },
  {
    id: "zoom",
    phrases: [
      { kind: "zoom_in", fr: "Zoom avant", en: "Zoom in" },
      { kind: "zoom_out", fr: "Zoom arrière", en: "Zoom out" },
      { kind: "zoom_reset", fr: "Remets le zoom", en: "Reset zoom" },
    ],
  },
  {
    id: "apps",
    phrases: [
      { kind: "open_app", fr: "Ouvre Chrome", en: "Open Chrome" },
      { kind: "switch_app", fr: "Passe à Chrome", en: "Switch to Chrome" },
    ],
  },
  {
    id: "text",
    phrases: [
      { kind: "copy", fr: "Copie", en: "Copy" },
      { kind: "paste", fr: "Colle", en: "Paste" },
      { kind: "select_all", fr: "Tout sélectionner", en: "Select all" },
      { kind: "save", fr: "Enregistre", en: "Save" },
    ],
  },
  {
    id: "keys",
    phrases: [
      { kind: "enter", fr: "Entrée", en: "Press enter" },
      { kind: "escape", fr: "Échappe", en: "Press escape" },
      { kind: "arrow", fr: "Flèche bas", en: "Arrow down" },
      { kind: "page_down", fr: "Page suivante", en: "Page down" },
      { kind: "page_up", fr: "Page précédente", en: "Page up" },
    ],
  },
  {
    id: "pointer",
    phrases: [
      { kind: "click", fr: "Clique", en: "Click" },
      { kind: "double_click", fr: "Double-clique", en: "Double click" },
      { kind: "right_click", fr: "Clic droit", en: "Right click" },
    ],
  },
];

export const LOCAL_COMMAND_GROUPS: ReadonlyArray<{ id: string; phrases: ReadonlyArray<LocalCommandPhrase> }> = Object.freeze(
  COMMAND_GROUP_ROWS.map((group) => Object.freeze({ id: group.id, phrases: Object.freeze(group.phrases) })),
);

/** The wrappers of politeness the voice adds around an order. */
const POLITE_PREFIXES = ["est ce que ", "peux tu ", "tu peux ", "pourrais tu ", "could you ", "can you ", "s il te plait ", "please ", "svp "];
const POLITE_SUFFIXES = ["s il te plait", "please", "svp"];

/** The tab numbers an order may say: the words of French and English, then the digits. */
const NUMBER_WORDS: Readonly<Record<string, number>> = Object.freeze({
  un: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9,
  one: 1, two: 2, three: 3, four: 4, five: 5, seven: 7, eight: 8, nine: 9,
  "1": 1, "2": 2, "3": 3, "4": 4, "5": 5, "6": 6, "7": 7, "8": 8, "9": 9,
});

/** The tab numbers an order may say as an ordinal: the words of French and English. */
const ORDINAL_WORDS: Readonly<Record<string, number>> = Object.freeze({
  premier: 1, deuxieme: 2, troisieme: 3, quatrieme: 4, cinquieme: 5, sixieme: 6, septieme: 7, huitieme: 8, neuvieme: 9,
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9,
});

/** The word of a fleche or arrow order, and the direction it names. */
const ARROW_DIRECTIONS: Readonly<Record<string, LocalCommandMatch["direction"]>> = Object.freeze({
  haut: "up",
  bas: "down",
  gauche: "left",
  droite: "right",
  up: "up",
  down: "down",
  left: "left",
  right: "right",
});

/** The alias an app order may say, and the canonical name of VOICE_APPS it names. */
const APP_BY_ALIAS: Readonly<Record<string, string>> = (() => {
  const byAlias: Record<string, string> = {};
  for (const [canonical, aliases] of Object.entries(VOICE_APPS)) {
    for (const alias of aliases) {
      byAlias[alias] = canonical;
    }
  }
  return Object.freeze(byAlias);
})();

const NUMBER_WORDS_PART = Object.keys(NUMBER_WORDS).sort((a, b) => b.length - a.length).join("|");
const ORDINAL_WORDS_PART = Object.keys(ORDINAL_WORDS).sort((a, b) => b.length - a.length).join("|");
const APP_ALIAS_PART = Object.keys(APP_BY_ALIAS).sort((a, b) => b.length - a.length).join("|");

export function normalizeSpokenOrder(text: string): string {
  // The ligature oe is one code point NFD does not split: it becomes oe by hand.
  const lowered = text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\u0153/g, "oe");
  const spaced = lowered.replace(/['\u2019\u2018]/g, " ").replace(/[^a-z0-9 ]/g, " ");
  let result = spaced.replace(/\s+/g, " ").trim();
  let changed = true;
  while (changed) {
    changed = false;
    for (const prefix of POLITE_PREFIXES) {
      if (result.startsWith(prefix)) {
        result = result.slice(prefix.length);
        changed = true;
      }
    }
    for (const suffix of POLITE_SUFFIXES) {
      if (result.endsWith(suffix)) {
        result = result.slice(0, result.length - suffix.length).trimEnd();
        changed = true;
      }
    }
  }
  return result;
}

/** How far a scroll order goes, from the words of amount that close it. "plus" after the verb means more of the same direction. */
function scrollAmountOf(words: string | undefined): LocalScrollAmount {
  if (words === "un peu" || words === "un peu plus" || words === "a bit" || words === "a bit more" || words === "a little" || words === "a little more") return "little";
  if (words === "beaucoup" || words === "beaucoup plus" || words === "a lot" || words === "a lot more") return "lot";
  return "default";
}

/** One row of the matcher: an anchored pattern over the normalized order, and the match it builds. */
interface LocalCommandRow {
  pattern: RegExp;
  build: (match: RegExpMatchArray) => LocalCommandMatch;
}

const SCROLL_AMOUNT_TAIL = "(?: (un peu|un peu plus|beaucoup|beaucoup plus|a bit|a bit more|a little|a little more|a lot|a lot more))?";
const TAB_ARTICLE = "(?:l |le |la |les |the )?";
const TAB_NOUN = "(?:onglet|tab)";
/** The orders that switch back to the app of the last switch, without naming one. */
const SWITCH_APP_BARE = "switch apps|switch app|change d application|change d app|changer d application|changer d app";

const COMMAND_ROWS: LocalCommandRow[] = [
  {
    // Repeats the last scroll whatever its direction was: a verb before it ("descend un peu
    // plus") belongs to a scroll row, and a bare amount tail is not an order of its own.
    pattern: /^(?:encore|encore un peu|un peu plus|a little more|a bit more)$/,
    build: () => ({ kind: "scroll_more" }),
  },
  {
    pattern: new RegExp("^(?:descend|descends|descendre|redescend|redescends|redescendre|scroll down)" + SCROLL_AMOUNT_TAIL + "$"),
    build: (match) => ({ kind: "scroll_down", amount: scrollAmountOf(match[1]) }),
  },
  {
    pattern: new RegExp("^(?:monte|monter|remonte|remonter|scroll up)" + SCROLL_AMOUNT_TAIL + "$"),
    build: (match) => ({ kind: "scroll_up", amount: scrollAmountOf(match[1]) }),
  },
  {
    pattern: /^(?:tout en haut|montes? tout en haut|remontes? tout en haut|va en haut|scroll (?:to the |to )?top|top of (?:the )?page)$/,
    build: () => ({ kind: "scroll_top" }),
  },
  {
    pattern: /^(?:tout en bas|descends? tout en bas|va en bas|scroll (?:to the |to )?bottom|bottom of (?:the )?page)$/,
    build: () => ({ kind: "scroll_bottom" }),
  },
  {
    // The noun first in French ("onglet suivant"), the qualifier first in English ("next tab").
    pattern: new RegExp("^(?:" + TAB_ARTICLE + TAB_NOUN + " (?:suivant|next)|" + TAB_ARTICLE + "(?:suivant|next) " + TAB_NOUN + ")$"),
    build: () => ({ kind: "next_tab" }),
  },
  {
    pattern: new RegExp("^(?:" + TAB_ARTICLE + TAB_NOUN + " (?:precedent|previous)|" + TAB_ARTICLE + "(?:precedent|previous) " + TAB_NOUN + ")$"),
    build: () => ({ kind: "previous_tab" }),
  },
  {
    pattern: /^(?:nouvel onglet|nouveau onglet|new tab)$/,
    build: () => ({ kind: "new_tab" }),
  },
  {
    // "ferme" trails the noun in French ("rouvre l onglet ferme"), "closed" leads it in English,
    // both with the optional article ("reopen the closed tab", "reopen the tab").
    pattern: new RegExp("^(?:rouvre|rouvrir|reopen) (?:" + TAB_ARTICLE + TAB_NOUN + "(?: ferme)?|" + TAB_ARTICLE + "closed " + TAB_NOUN + ")$"),
    build: () => ({ kind: "reopen_tab" }),
  },
  {
    pattern: new RegExp("^(?:dernier |last )" + TAB_NOUN + "$"),
    build: () => ({ kind: "last_tab" }),
  },
  {
    pattern: new RegExp("^(?:" + TAB_ARTICLE + TAB_NOUN + " (" + NUMBER_WORDS_PART + ")|(" + ORDINAL_WORDS_PART + ") " + TAB_NOUN + ")$"),
    build: (match) => {
      const word = match[1] ?? match[2] ?? "";
      return { kind: "tab_number", number: NUMBER_WORDS[word] ?? ORDINAL_WORDS[word] };
    },
  },
  {
    pattern: /^(?:retour|precedent|reviens en arriere|go back|back)$/,
    build: () => ({ kind: "back" }),
  },
  {
    pattern: /^(?:avance|avancer|forward)$/,
    build: () => ({ kind: "forward" }),
  },
  {
    pattern: /^(?:barre d adresse|address bar)$/,
    build: () => ({ kind: "address_bar" }),
  },
  {
    pattern: /^(?:cherche dans (?:la |cette )?page|chercher dans (?:la |cette )?page|find (?:on|in) (?:the )?page)$/,
    build: () => ({ kind: "find_in_page" }),
  },
  {
    pattern: /^(?:recharge|recharger|actualise|actualiser|rafraichis|rafraichir|reload|refresh)$/,
    build: () => ({ kind: "reload" }),
  },
  {
    pattern: /^(?:zoome|zoomer|zoom avant|zoom in)$/,
    build: () => ({ kind: "zoom_in" }),
  },
  {
    pattern: /^(?:dezoome|dezoomer|zoom arriere|zoom out)$/,
    build: () => ({ kind: "zoom_out" }),
  },
  {
    pattern: /^(?:remets le zoom|remettre le zoom|reset zoom|zoom normal)$/,
    build: () => ({ kind: "zoom_reset" }),
  },
  {
    pattern: new RegExp("^(?:ouvre|ouvrir|lance|lancer|launch|open) " + TAB_ARTICLE + "(" + APP_ALIAS_PART + ")$"),
    build: (match) => ({ kind: "open_app", app: APP_BY_ALIAS[match[1] ?? ""] }),
  },
  {
    // "switch to <app>" names one; the bare orders repeat the app of the last switch.
    pattern: new RegExp("^(?:(?:passe a|passe sur|va sur|bascule sur|switch to) " + TAB_ARTICLE + "(" + APP_ALIAS_PART + ")|" + SWITCH_APP_BARE + ")$"),
    build: (match) => {
      const alias = match[1];
      return alias ? { kind: "switch_app", app: APP_BY_ALIAS[alias] } : { kind: "switch_app" };
    },
  },
  {
    pattern: /^(?:copie|copier|copy)$/,
    build: () => ({ kind: "copy" }),
  },
  {
    pattern: /^(?:colle|coller|paste)$/,
    build: () => ({ kind: "paste" }),
  },
  {
    pattern: /^(?:selectionne tout|tout selectionner|selectionner tout|select all)$/,
    build: () => ({ kind: "select_all" }),
  },
  {
    pattern: /^(?:enregistre|enregistrer|sauvegarde|sauvegarder|save)$/,
    build: () => ({ kind: "save" }),
  },
  {
    pattern: /^(?:entree|touche entree|appuie sur entree|press (?:the )?enter|enter)$/,
    build: () => ({ kind: "enter" }),
  },
  {
    pattern: /^(?:echappe|echapper|echap|touche echap|appuie sur echappe|appuie sur echap|press (?:the )?escape|escape)$/,
    build: () => ({ kind: "escape" }),
  },
  {
    pattern: /^(?:fleches? (haut|bas|gauche|droite)|arrow (up|down|left|right))$/,
    build: (match) => ({ kind: "arrow", direction: ARROW_DIRECTIONS[match[1] ?? match[2] ?? ""] }),
  },
  {
    pattern: /^(?:page suivante|page down|next page)$/,
    build: () => ({ kind: "page_down" }),
  },
  {
    pattern: /^(?:page precedente|page up|previous page)$/,
    build: () => ({ kind: "page_up" }),
  },
  {
    pattern: /^(?:clique|cliquer|click)$/,
    build: () => ({ kind: "click" }),
  },
  {
    pattern: /^(?:double clic|double clique|double click)$/,
    build: () => ({ kind: "double_click" }),
  },
  {
    pattern: /^(?:clic droit|right click)$/,
    build: () => ({ kind: "right_click" }),
  },
  {
    pattern: /^(?:stop|stoppe|stopper|stoppe toi|arrete|arreter|arrete toi|arrete tout|halt|stop it|stop everything)$/,
    build: () => ({ kind: "stop" }),
  },
];

const LOCAL_COMMAND_ROWS: ReadonlyArray<LocalCommandRow> = Object.freeze(COMMAND_ROWS);

/** The shortcut an order is, or null when the order is not one. */
export function matchLocalCommand(text: string): LocalCommandMatch | null {
  const normalized = normalizeSpokenOrder(text);
  if (normalized === "") return null;
  for (const row of LOCAL_COMMAND_ROWS) {
    const match = normalized.match(row.pattern);
    if (match) return row.build(match);
  }
  return null;
}
