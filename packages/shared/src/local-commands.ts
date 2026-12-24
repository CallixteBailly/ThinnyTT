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
  | "click" | "double_click" | "right_click" | "stop"
  | "fullscreen" | "next_space" | "previous_space" | "mission_control" | "show_desktop"
  | "next_window" | "minimize" | "cut" | "new_window" | "clear_ink"
  | "mode_guide" | "mode_dry_run" | "mode_live";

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

/** The phrases of the settings page, in rows: one id by row of the table of the spec (D5, D20). */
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
  {
    // The shortcuts of the Mac itself (D20): spaces, windows and the three modes.
    id: "mac",
    phrases: [
      { kind: "fullscreen", fr: "Plein écran", en: "Full screen" },
      { kind: "next_space", fr: "Bureau suivant", en: "Next space" },
      { kind: "previous_space", fr: "Bureau précédent", en: "Previous space" },
      { kind: "mission_control", fr: "Mission control", en: "Mission control" },
      { kind: "show_desktop", fr: "Affiche le bureau", en: "Show desktop" },
      { kind: "next_window", fr: "Fenêtre suivante", en: "Next window" },
      { kind: "minimize", fr: "Réduis la fenêtre", en: "Minimize" },
      { kind: "cut", fr: "Coupe", en: "Cut" },
      { kind: "new_window", fr: "Nouvelle fenêtre", en: "New window" },
      { kind: "clear_ink", fr: "Efface l'écran", en: "Clear the screen" },
      { kind: "mode_guide", fr: "Mode guide", en: "Guide mode" },
      { kind: "mode_dry_run", fr: "Mode essai", en: "Dry run" },
      { kind: "mode_live", fr: "Mode normal", en: "Live mode" },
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

/** One row of the matcher: an anchored pattern over the normalized order, the spoken phrases it accepts, and the match it builds. */
interface LocalCommandRow {
  pattern: RegExp;
  /** Every spoken phrase the pattern accepts, already normalized (accents gone, punctuation a space). */
  phrases: string[];
  build: (match: RegExpMatchArray) => LocalCommandMatch;
}

// The fragments of the patterns and of the phrase lists are the same arrays, so the list of
// phrases cannot drift from what the matcher accepts.
const SCROLL_AMOUNT_WORDS: readonly string[] = [
  "un peu", "un peu plus", "beaucoup", "beaucoup plus",
  "a bit", "a bit more", "a little", "a little more", "a lot", "a lot more",
];
const SCROLL_AMOUNT_TAIL = "(?: (" + SCROLL_AMOUNT_WORDS.join("|") + "))?";
const TAB_NOUNS: readonly string[] = ["onglet", "tab"];
const TAB_NOUN = "(?:" + TAB_NOUNS.join("|") + ")";
const TAB_ARTICLES: readonly string[] = ["", "l ", "le ", "la ", "les ", "the "];
const TAB_ARTICLE = "(?:" + TAB_ARTICLES.slice(1).join("|") + ")?";
/** The orders that switch back to the app of the last switch, without naming one. */
const SWITCH_APP_BARE = "switch apps|switch app|change d application|change d app|changer d application|changer d app";

/** The phrase lists of the rows, built from the same fragments as the patterns so they stay in sync. */
const SCROLL_TAILS: readonly string[] = [""].concat(SCROLL_AMOUNT_WORDS);
const SCROLL_DOWN_VERBS: readonly string[] = ["descend", "descends", "descendre", "redescend", "redescends", "redescendre", "scroll down"];
const SCROLL_UP_VERBS: readonly string[] = ["monte", "monter", "remonte", "remonter", "scroll up"];
const SCROLL_VERB_PHRASES = (verbs: readonly string[]): string[] =>
  verbs.flatMap((verb) => SCROLL_TAILS.map((tail) => (tail === "" ? verb : `${verb} ${tail}`)));

const TAB_QUALIFIER_PHRASES = (qualifiers: readonly string[]): string[] =>
  TAB_ARTICLES.flatMap((article) => TAB_NOUNS.flatMap((noun) =>
    qualifiers.flatMap((qualifier) => [`${article}${noun} ${qualifier}`, `${article}${qualifier} ${noun}`])));
const NUMBER_PHRASES = TAB_ARTICLES.flatMap((article) => TAB_NOUNS.flatMap((noun) =>
  Object.keys(NUMBER_WORDS).map((word) => `${article}${noun} ${word}`)));
// The ordinal branch of the row takes no article: "troisieme onglet" alone, never "le troisieme onglet".
const ORDINAL_PHRASES = TAB_NOUNS.flatMap((noun) => Object.keys(ORDINAL_WORDS).map((word) => `${word} ${noun}`));
const REOPEN_OBJECTS = TAB_ARTICLES.flatMap((article) => TAB_NOUNS.flatMap((noun) =>
  [`${article}${noun}`, `${article}${noun} ferme`, `${article}closed ${noun}`]));
const LAST_TAB_PHRASES = ["dernier", "last"].flatMap((word) => TAB_NOUNS.map((noun) => `${word} ${noun}`));
const OPEN_VERBS: readonly string[] = ["ouvre", "ouvrir", "lance", "lancer", "launch", "open"];
const SWITCH_VERBS: readonly string[] = ["passe a", "passe sur", "va sur", "bascule sur", "switch to"];
const APP_PHRASES = (verbs: readonly string[]): string[] =>
  verbs.flatMap((verb) => TAB_ARTICLES.flatMap((article) => Object.keys(APP_BY_ALIAS).map((alias) => `${verb} ${article}${alias}`)));
const ARROW_PHRASES: string[] = ["haut", "bas", "gauche", "droite"].flatMap((direction) => [`fleche ${direction}`, `fleches ${direction}`])
  .concat(["up", "down", "left", "right"].map((direction) => `arrow ${direction}`));

const COMMAND_ROWS: LocalCommandRow[] = [
  {
    // Repeats the last scroll whatever its direction was: a verb before it ("descend un peu
    // plus") belongs to a scroll row, and a bare amount tail is not an order of its own.
    pattern: /^(?:encore|encore un peu|un peu plus|a little more|a bit more)$/,
    phrases: ["encore", "encore un peu", "un peu plus", "a little more", "a bit more"],
    build: () => ({ kind: "scroll_more" }),
  },
  {
    pattern: new RegExp("^(?:descend|descends|descendre|redescend|redescends|redescendre|scroll down)" + SCROLL_AMOUNT_TAIL + "$"),
    phrases: SCROLL_VERB_PHRASES(SCROLL_DOWN_VERBS),
    build: (match) => ({ kind: "scroll_down", amount: scrollAmountOf(match[1]) }),
  },
  {
    pattern: new RegExp("^(?:monte|monter|remonte|remonter|scroll up)" + SCROLL_AMOUNT_TAIL + "$"),
    phrases: SCROLL_VERB_PHRASES(SCROLL_UP_VERBS),
    build: (match) => ({ kind: "scroll_up", amount: scrollAmountOf(match[1]) }),
  },
  {
    pattern: /^(?:tout en haut|montes? tout en haut|remontes? tout en haut|va en haut|scroll (?:to the |to )?top|top of (?:the )?page)$/,
    phrases: [
      "tout en haut", "monte tout en haut", "montes tout en haut", "remonte tout en haut", "remontes tout en haut",
      "va en haut", "scroll top", "scroll to top", "scroll to the top", "top of page", "top of the page",
    ],
    build: () => ({ kind: "scroll_top" }),
  },
  {
    pattern: /^(?:tout en bas|descends? tout en bas|va en bas|scroll (?:to the |to )?bottom|bottom of (?:the )?page)$/,
    phrases: [
      "tout en bas", "descend tout en bas", "descends tout en bas", "va en bas",
      "scroll bottom", "scroll to bottom", "scroll to the bottom", "bottom of page", "bottom of the page",
    ],
    build: () => ({ kind: "scroll_bottom" }),
  },
  {
    // The noun first in French ("onglet suivant"), the qualifier first in English ("next tab").
    pattern: new RegExp("^(?:" + TAB_ARTICLE + TAB_NOUN + " (?:suivant|next)|" + TAB_ARTICLE + "(?:suivant|next) " + TAB_NOUN + ")$"),
    phrases: TAB_QUALIFIER_PHRASES(["suivant", "next"]),
    build: () => ({ kind: "next_tab" }),
  },
  {
    pattern: new RegExp("^(?:" + TAB_ARTICLE + TAB_NOUN + " (?:precedent|previous)|" + TAB_ARTICLE + "(?:precedent|previous) " + TAB_NOUN + ")$"),
    phrases: TAB_QUALIFIER_PHRASES(["precedent", "previous"]),
    build: () => ({ kind: "previous_tab" }),
  },
  {
    pattern: /^(?:nouvel onglet|nouveau onglet|new tab)$/,
    phrases: ["nouvel onglet", "nouveau onglet", "new tab"],
    build: () => ({ kind: "new_tab" }),
  },
  {
    // "ferme" trails the noun in French ("rouvre l onglet ferme"), "closed" leads it in English,
    // both with the optional article ("reopen the closed tab", "reopen the tab").
    pattern: new RegExp("^(?:rouvre|rouvrir|reopen) (?:" + TAB_ARTICLE + TAB_NOUN + "(?: ferme)?|" + TAB_ARTICLE + "closed " + TAB_NOUN + ")$"),
    phrases: ["rouvre", "rouvrir", "reopen"].flatMap((verb) => REOPEN_OBJECTS.map((object) => `${verb} ${object}`)),
    build: () => ({ kind: "reopen_tab" }),
  },
  {
    pattern: new RegExp("^(?:dernier |last )" + TAB_NOUN + "$"),
    phrases: LAST_TAB_PHRASES,
    build: () => ({ kind: "last_tab" }),
  },
  {
    pattern: new RegExp("^(?:" + TAB_ARTICLE + TAB_NOUN + " (" + NUMBER_WORDS_PART + ")|(" + ORDINAL_WORDS_PART + ") " + TAB_NOUN + ")$"),
    phrases: NUMBER_PHRASES.concat(ORDINAL_PHRASES),
    build: (match) => {
      const word = match[1] ?? match[2] ?? "";
      return { kind: "tab_number", number: NUMBER_WORDS[word] ?? ORDINAL_WORDS[word] };
    },
  },
  {
    pattern: /^(?:retour|precedent|reviens en arriere|go back|back)$/,
    phrases: ["retour", "precedent", "reviens en arriere", "go back", "back"],
    build: () => ({ kind: "back" }),
  },
  {
    pattern: /^(?:avance|avancer|forward)$/,
    phrases: ["avance", "avancer", "forward"],
    build: () => ({ kind: "forward" }),
  },
  {
    pattern: /^(?:barre d adresse|address bar)$/,
    phrases: ["barre d adresse", "address bar"],
    build: () => ({ kind: "address_bar" }),
  },
  {
    pattern: /^(?:cherche dans (?:la |cette )?page|chercher dans (?:la |cette )?page|find (?:on|in) (?:the )?page)$/,
    phrases: [
      "cherche dans page", "cherche dans la page", "cherche dans cette page",
      "chercher dans page", "chercher dans la page", "chercher dans cette page",
      "find on page", "find on the page", "find in page", "find in the page",
    ],
    build: () => ({ kind: "find_in_page" }),
  },
  {
    pattern: /^(?:recharge|recharger|actualise|actualiser|rafraichis|rafraichir|reload|refresh)$/,
    phrases: ["recharge", "recharger", "actualise", "actualiser", "rafraichis", "rafraichir", "reload", "refresh"],
    build: () => ({ kind: "reload" }),
  },
  {
    pattern: /^(?:zoome|zoomer|zoom avant|zoom in)$/,
    phrases: ["zoome", "zoomer", "zoom avant", "zoom in"],
    build: () => ({ kind: "zoom_in" }),
  },
  {
    pattern: /^(?:dezoome|dezoomer|zoom arriere|zoom out)$/,
    phrases: ["dezoome", "dezoomer", "zoom arriere", "zoom out"],
    build: () => ({ kind: "zoom_out" }),
  },
  {
    pattern: /^(?:remets le zoom|remettre le zoom|reset zoom|zoom normal)$/,
    phrases: ["remets le zoom", "remettre le zoom", "reset zoom", "zoom normal"],
    build: () => ({ kind: "zoom_reset" }),
  },
  {
    pattern: new RegExp("^(?:ouvre|ouvrir|lance|lancer|launch|open) " + TAB_ARTICLE + "(" + APP_ALIAS_PART + ")$"),
    phrases: APP_PHRASES(OPEN_VERBS),
    build: (match) => ({ kind: "open_app", app: APP_BY_ALIAS[match[1] ?? ""] }),
  },
  {
    // "switch to <app>" names one; the bare orders repeat the app of the last switch.
    pattern: new RegExp("^(?:(?:passe a|passe sur|va sur|bascule sur|switch to) " + TAB_ARTICLE + "(" + APP_ALIAS_PART + ")|" + SWITCH_APP_BARE + ")$"),
    phrases: APP_PHRASES(SWITCH_VERBS).concat(SWITCH_APP_BARE.split("|")),
    build: (match) => {
      const alias = match[1];
      return alias ? { kind: "switch_app", app: APP_BY_ALIAS[alias] } : { kind: "switch_app" };
    },
  },
  {
    pattern: /^(?:copie|copier|copy)$/,
    phrases: ["copie", "copier", "copy"],
    build: () => ({ kind: "copy" }),
  },
  {
    pattern: /^(?:colle|coller|paste)$/,
    phrases: ["colle", "coller", "paste"],
    build: () => ({ kind: "paste" }),
  },
  {
    pattern: /^(?:selectionne tout|tout selectionner|selectionner tout|select all)$/,
    phrases: ["selectionne tout", "tout selectionner", "selectionner tout", "select all"],
    build: () => ({ kind: "select_all" }),
  },
  {
    pattern: /^(?:enregistre|enregistrer|sauvegarde|sauvegarder|save)$/,
    phrases: ["enregistre", "enregistrer", "sauvegarde", "sauvegarder", "save"],
    build: () => ({ kind: "save" }),
  },
  {
    pattern: /^(?:entree|touche entree|appuie sur entree|press (?:the )?enter|enter)$/,
    phrases: ["entree", "touche entree", "appuie sur entree", "press enter", "press the enter", "enter"],
    build: () => ({ kind: "enter" }),
  },
  {
    pattern: /^(?:echappe|echapper|echap|touche echap|appuie sur echappe|appuie sur echap|press (?:the )?escape|escape)$/,
    phrases: ["echappe", "echapper", "echap", "touche echap", "appuie sur echappe", "appuie sur echap", "press escape", "press the escape", "escape"],
    build: () => ({ kind: "escape" }),
  },
  {
    pattern: /^(?:fleches? (haut|bas|gauche|droite)|arrow (up|down|left|right))$/,
    phrases: ARROW_PHRASES,
    build: (match) => ({ kind: "arrow", direction: ARROW_DIRECTIONS[match[1] ?? match[2] ?? ""] }),
  },
  {
    pattern: /^(?:page suivante|page down|next page)$/,
    phrases: ["page suivante", "page down", "next page"],
    build: () => ({ kind: "page_down" }),
  },
  {
    pattern: /^(?:page precedente|page up|previous page)$/,
    phrases: ["page precedente", "page up", "previous page"],
    build: () => ({ kind: "page_up" }),
  },
  {
    pattern: /^(?:clique|cliquer|click)$/,
    phrases: ["clique", "cliquer", "click"],
    build: () => ({ kind: "click" }),
  },
  {
    pattern: /^(?:double clic|double clique|double click)$/,
    phrases: ["double clic", "double clique", "double click"],
    build: () => ({ kind: "double_click" }),
  },
  {
    pattern: /^(?:clic droit|right click)$/,
    phrases: ["clic droit", "right click"],
    build: () => ({ kind: "right_click" }),
  },
  {
    pattern: /^(?:stop|stoppe|stopper|stoppe toi|arrete|arreter|arrete toi|arrete tout|halt|stop it|stop everything)$/,
    phrases: ["stop", "stoppe", "stopper", "stoppe toi", "arrete", "arreter", "arrete toi", "arrete tout", "halt", "stop it", "stop everything"],
    build: () => ({ kind: "stop" }),
  },
  {
    // The shortcuts of the Mac itself (D20): the rows come last so that no new phrase steals an older one.
    pattern: /^(?:plein ecran|full screen)$/,
    phrases: ["plein ecran", "full screen"],
    build: () => ({ kind: "fullscreen" }),
  },
  {
    pattern: /^(?:bureau suivant|next space)$/,
    phrases: ["bureau suivant", "next space"],
    build: () => ({ kind: "next_space" }),
  },
  {
    pattern: /^(?:bureau precedent|previous space)$/,
    phrases: ["bureau precedent", "previous space"],
    build: () => ({ kind: "previous_space" }),
  },
  {
    pattern: /^mission control$/,
    phrases: ["mission control"],
    build: () => ({ kind: "mission_control" }),
  },
  {
    pattern: /^(?:affiche le bureau|show desktop)$/,
    phrases: ["affiche le bureau", "show desktop"],
    build: () => ({ kind: "show_desktop" }),
  },
  {
    pattern: /^(?:fenetre suivante|next window)$/,
    phrases: ["fenetre suivante", "next window"],
    build: () => ({ kind: "next_window" }),
  },
  {
    pattern: /^(?:reduis la fenetre|minimize)$/,
    phrases: ["reduis la fenetre", "minimize"],
    build: () => ({ kind: "minimize" }),
  },
  {
    pattern: /^coupe$|^cut$/,
    phrases: ["coupe", "cut"],
    build: () => ({ kind: "cut" }),
  },
  {
    pattern: /^(?:nouvelle fenetre|new window)$/,
    phrases: ["nouvelle fenetre", "new window"],
    build: () => ({ kind: "new_window" }),
  },
  {
    pattern: /^(?:efface l ecran|efface|clear the screen|clear)$/,
    phrases: ["efface l ecran", "efface", "clear the screen", "clear"],
    build: () => ({ kind: "clear_ink" }),
  },
  {
    // The three modes of Computer Use (D10): they run in every mode, they are the way out.
    pattern: /^(?:mode guide|guide mode)$/,
    phrases: ["mode guide", "guide mode"],
    build: () => ({ kind: "mode_guide" }),
  },
  {
    pattern: /^(?:mode essai|essai a blanc|dry run|dry run mode)$/,
    phrases: ["mode essai", "essai a blanc", "dry run", "dry run mode"],
    build: () => ({ kind: "mode_dry_run" }),
  },
  {
    pattern: /^(?:mode normal|live mode|normal mode)$/,
    phrases: ["mode normal", "live mode", "normal mode"],
    build: () => ({ kind: "mode_live" }),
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

/**
 * The normalized forms of every spoken phrase the table accepts, one entry by alternative of
 * every row, longest first: the consumers that strip a phrase out of an order want the longest
 * match. Built from the `phrases` of the rows, which are built from the same fragments as the
 * patterns, so the list cannot drift from what the matcher accepts.
 */
export const LOCAL_COMMAND_PHRASE_TEXTS: readonly string[] = Object.freeze(
  [...new Set(COMMAND_ROWS.flatMap((row) => row.phrases))]
    .sort((a, b) => b.length - a.length || a.localeCompare(b)),
);

/** True when two matches carry the same kind and the same arguments, with an absent field read as null. */
function sameLocalCommandMatch(a: LocalCommandMatch, b: LocalCommandMatch): boolean {
  return a.kind === b.kind
    && (a.app ?? null) === (b.app ?? null)
    && (a.number ?? null) === (b.number ?? null)
    && (a.direction ?? null) === (b.direction ?? null)
    && (a.amount ?? null) === (b.amount ?? null);
}

/**
 * True when the order is a phrase of the table that begins a longer listed phrase whose match
 * differs from the match of the order itself (deep equality of the two LocalCommandMatch): the
 * owner may not have finished. "descends" begins "descends un peu", another amount, so it waits;
 * "stop" begins "stop it", but both build the same match, so the order runs at once.
 */
export function localCommandIsPrefixOfLonger(text: string): boolean {
  const normalized = normalizeSpokenOrder(text);
  const match = matchLocalCommand(normalized);
  if (match === null) return false;
  return LOCAL_COMMAND_PHRASE_TEXTS.some((phrase) => {
    if (!phrase.startsWith(normalized + " ")) return false;
    const longer = matchLocalCommand(phrase);
    return longer !== null && !sameLocalCommandMatch(longer, match);
  });
}

/** The words by which an order asks to be shown where a thing is: that turn runs in guide (D13). */
export const GUIDE_ORDER_PREFIXES: readonly string[] = Object.freeze([
  "montre moi",
  "show me",
  "ou est",
  "ou se trouve",
  "where is",
  "how do i",
]);

export function isGuideOrder(text: string): boolean {
  const normalized = normalizeSpokenOrder(text);
  return GUIDE_ORDER_PREFIXES.some((prefix) => normalized === prefix || normalized.startsWith(prefix + " "));
}
