import { describe, expect, test } from "bun:test";
import {
  LOCAL_COMMAND_GROUPS,
  LOCAL_COMMAND_PHRASE_TEXTS,
  isGuideOrder,
  localCommandIsPrefixOfLonger,
  matchLocalCommand,
  normalizeSpokenOrder,
  VOICE_APPS,
  type LocalCommandKind,
} from "../src/index";

// One entry by kind: the compiler keeps this list exhaustive over LocalCommandKind.
const KIND_LIST: Record<LocalCommandKind, true> = {
  scroll_down: true,
  scroll_up: true,
  scroll_more: true,
  scroll_top: true,
  scroll_bottom: true,
  next_tab: true,
  previous_tab: true,
  new_tab: true,
  reopen_tab: true,
  tab_number: true,
  last_tab: true,
  back: true,
  forward: true,
  address_bar: true,
  find_in_page: true,
  reload: true,
  zoom_in: true,
  zoom_out: true,
  zoom_reset: true,
  open_app: true,
  switch_app: true,
  copy: true,
  paste: true,
  select_all: true,
  save: true,
  enter: true,
  escape: true,
  arrow: true,
  page_down: true,
  page_up: true,
  click: true,
  double_click: true,
  right_click: true,
  stop: true,
  fullscreen: true,
  next_space: true,
  previous_space: true,
  mission_control: true,
  show_desktop: true,
  next_window: true,
  minimize: true,
  cut: true,
  new_window: true,
  clear_ink: true,
  mode_guide: true,
  mode_dry_run: true,
  mode_live: true,
};
const ALL_KINDS: readonly LocalCommandKind[] = Object.keys(KIND_LIST) as LocalCommandKind[];

// The table D5 of the spec, expanded by hand: every phrase of the French column and of the
// English column of every row (parentheses and semicolons expanded into single phrases),
// each with the kind it must give. A phrase of D5 that gives null fails the pinning test.
const D5_PHRASES: Array<[LocalCommandKind, string]> = [
  // scroll_down, scroll_up: descends, monte (un peu, beaucoup) / scroll down, scroll up (a bit, a lot)
  ["scroll_down", "descends"],
  ["scroll_down", "descends un peu"],
  ["scroll_down", "descends beaucoup"],
  ["scroll_up", "monte"],
  ["scroll_up", "monte un peu"],
  ["scroll_up", "monte beaucoup"],
  ["scroll_down", "scroll down"],
  ["scroll_down", "scroll down a bit"],
  ["scroll_down", "scroll down a lot"],
  ["scroll_up", "scroll up"],
  ["scroll_up", "scroll up a bit"],
  ["scroll_up", "scroll up a lot"],
  // scroll_top, scroll_bottom: tout en haut, tout en bas / top of the page, bottom of the page
  ["scroll_top", "tout en haut"],
  ["scroll_bottom", "tout en bas"],
  ["scroll_top", "top of the page"],
  ["scroll_bottom", "bottom of the page"],
  // next_tab, previous_tab
  ["next_tab", "onglet suivant"],
  ["previous_tab", "onglet précédent"],
  ["next_tab", "next tab"],
  ["previous_tab", "previous tab"],
  // new_tab
  ["new_tab", "nouvel onglet"],
  ["new_tab", "nouveau onglet"],
  ["new_tab", "new tab"],
  // reopen_tab
  ["reopen_tab", "rouvre l'onglet fermé"],
  ["reopen_tab", "reopen closed tab"],
  // tab_number, last_tab
  ["tab_number", "onglet trois"],
  ["tab_number", "troisième onglet"],
  ["last_tab", "dernier onglet"],
  ["tab_number", "tab three"],
  ["tab_number", "third tab"],
  ["last_tab", "last tab"],
  // back, forward: retour, précédent; avance / go back, back; forward
  ["back", "retour"],
  ["back", "précédent"],
  ["forward", "avance"],
  ["back", "go back"],
  ["back", "back"],
  ["forward", "forward"],
  // address_bar, find_in_page, reload
  ["address_bar", "barre d'adresse"],
  ["find_in_page", "cherche dans la page"],
  ["reload", "recharge"],
  ["reload", "actualise"],
  ["address_bar", "address bar"],
  ["find_in_page", "find on page"],
  ["reload", "reload"],
  ["reload", "refresh"],
  // zoom_in, zoom_out, zoom_reset
  ["zoom_in", "zoome"],
  ["zoom_in", "zoom avant"],
  ["zoom_out", "dézoome"],
  ["zoom_out", "zoom arrière"],
  ["zoom_reset", "zoom normal"],
  ["zoom_in", "zoom in"],
  ["zoom_out", "zoom out"],
  ["zoom_reset", "reset zoom"],
  // open_app
  ["open_app", "ouvre Chrome"],
  ["open_app", "lance Safari"],
  ["open_app", "open Chrome"],
  ["open_app", "launch Safari"],
  // switch_app
  ["switch_app", "change d'application"],
  ["switch_app", "switch apps"],
  // copy, paste, select_all, save
  ["copy", "copie"],
  ["paste", "colle"],
  ["select_all", "sélectionne tout"],
  ["save", "enregistre"],
  ["copy", "copy"],
  ["paste", "paste"],
  ["select_all", "select all"],
  ["save", "save"],
  // enter, escape
  ["enter", "entrée"],
  ["enter", "appuie sur entrée"],
  ["escape", "échappe"],
  ["enter", "enter"],
  ["enter", "press enter"],
  ["escape", "escape"],
  // arrow, page_down, page_up: flèche bas (haut, gauche, droite) / arrow down (up, left, right)
  ["arrow", "flèche bas"],
  ["arrow", "flèche haut"],
  ["arrow", "flèche gauche"],
  ["arrow", "flèche droite"],
  ["page_down", "page suivante"],
  ["page_up", "page précédente"],
  ["arrow", "arrow down"],
  ["arrow", "arrow up"],
  ["arrow", "arrow left"],
  ["arrow", "arrow right"],
  ["page_down", "page down"],
  ["page_up", "page up"],
  ["page_down", "next page"],
  ["page_up", "previous page"],
  // click, double_click, right_click
  ["click", "clique"],
  ["double_click", "double-clique"],
  ["right_click", "clic droit"],
  ["click", "click"],
  ["double_click", "double click"],
  ["right_click", "right click"],
];

describe("normalizeSpokenOrder", () => {
  test("strips politeness, punctuation, accents and extra spaces", () => {
    expect(normalizeSpokenOrder("Peux-tu descendre un peu, s'il te plaît ?")).toBe("descendre un peu");
    expect(normalizeSpokenOrder("S'il te plaît, ouvre l'onglet suivant.")).toBe("ouvre l onglet suivant");
    expect(normalizeSpokenOrder("  Onglet   SUIVANT ! ")).toBe("onglet suivant");
    expect(normalizeSpokenOrder("Could you scroll down, please?")).toBe("scroll down");
    expect(normalizeSpokenOrder("Échappe.")).toBe("echappe");
    // The ligature oe is one code point: NFD does not split it, it becomes oe by hand.
    expect(normalizeSpokenOrder("Cœur")).toBe("coeur");
  });
});

describe("matchLocalCommand", () => {
  test("every kind is matched by at least one French and one English order", () => {
    const covered = new Set<LocalCommandKind>();
    for (const group of LOCAL_COMMAND_GROUPS) {
      for (const phrase of group.phrases) {
        expect(matchLocalCommand(phrase.fr)?.kind).toBe(phrase.kind);
        expect(matchLocalCommand(phrase.en)?.kind).toBe(phrase.kind);
        covered.add(phrase.kind);
      }
    }
    // The two kinds that live outside the settings table.
    expect(matchLocalCommand("encore")?.kind).toBe("scroll_more");
    expect(matchLocalCommand("encore un peu")?.kind).toBe("scroll_more");
    expect(matchLocalCommand("un peu plus")?.kind).toBe("scroll_more");
    expect(matchLocalCommand("a little more")?.kind).toBe("scroll_more");
    expect(matchLocalCommand("a bit more")?.kind).toBe("scroll_more");
    expect(matchLocalCommand("stop")?.kind).toBe("stop");
    expect(matchLocalCommand("stoppe")?.kind).toBe("stop");
    expect(matchLocalCommand("stoppe toi")?.kind).toBe("stop");
    expect(matchLocalCommand("arrete")?.kind).toBe("stop");
    expect(matchLocalCommand("arrete toi")?.kind).toBe("stop");
    expect(matchLocalCommand("arrete tout")?.kind).toBe("stop");
    expect(matchLocalCommand("halt")?.kind).toBe("stop");
    expect(matchLocalCommand("stop it")?.kind).toBe("stop");
    expect(matchLocalCommand("stop everything")?.kind).toBe("stop");
    covered.add("scroll_more");
    covered.add("stop");
    expect([...covered].sort()).toEqual([...ALL_KINDS].sort());
  });

  test("accepts the infinitive after peux tu", () => {
    expect(matchLocalCommand("peux tu ouvrir chrome")).toEqual({ kind: "open_app", app: "Chrome" });
    expect(matchLocalCommand("peux tu copier")).toEqual({ kind: "copy" });
    expect(matchLocalCommand("peux tu enregistrer")).toEqual({ kind: "save" });
  });

  test("drops svp around an order", () => {
    expect(matchLocalCommand("svp ouvre chrome")).toEqual({ kind: "open_app", app: "Chrome" });
    expect(matchLocalCommand("ouvre chrome svp")).toEqual({ kind: "open_app", app: "Chrome" });
    expect(normalizeSpokenOrder("S'il te plaît, svp, ouvre l'onglet suivant.")).toBe("ouvre l onglet suivant");
  });

  test("matches the everyday orders the spec implies", () => {
    expect(matchLocalCommand("descends tout en bas")?.kind).toBe("scroll_bottom");
    expect(matchLocalCommand("monte tout en haut")?.kind).toBe("scroll_top");
    expect(matchLocalCommand("remontes tout en haut")?.kind).toBe("scroll_top");
    expect(matchLocalCommand("redescends")?.kind).toBe("scroll_down");
    expect(matchLocalCommand("va en bas")?.kind).toBe("scroll_bottom");
    expect(matchLocalCommand("va en haut")?.kind).toBe("scroll_top");
    expect(matchLocalCommand("the next tab")?.kind).toBe("next_tab");
    expect(matchLocalCommand("reopen the closed tab")?.kind).toBe("reopen_tab");
    expect(matchLocalCommand("reopen the tab")?.kind).toBe("reopen_tab");
  });

  test("reads the amount of a scroll", () => {
    expect(matchLocalCommand("descends")).toEqual({ kind: "scroll_down", amount: "default" });
    expect(matchLocalCommand("descends un peu")).toEqual({ kind: "scroll_down", amount: "little" });
    expect(matchLocalCommand("scroll down a bit")).toEqual({ kind: "scroll_down", amount: "little" });
    expect(matchLocalCommand("descends beaucoup")).toEqual({ kind: "scroll_down", amount: "lot" });
    expect(matchLocalCommand("scroll down a lot")).toEqual({ kind: "scroll_down", amount: "lot" });
    // A "plus" after the verb is more of the same direction, not a repetition.
    expect(matchLocalCommand("descend un peu plus")).toEqual({ kind: "scroll_down", amount: "little" });
    expect(matchLocalCommand("descends beaucoup plus")).toEqual({ kind: "scroll_down", amount: "lot" });
    expect(matchLocalCommand("remonte un peu plus")).toEqual({ kind: "scroll_up", amount: "little" });
    expect(matchLocalCommand("scroll down a bit more")).toEqual({ kind: "scroll_down", amount: "little" });
    expect(matchLocalCommand("scroll up a little more")).toEqual({ kind: "scroll_up", amount: "little" });
  });

  test("matches the second verbs and bare forms of the spec", () => {
    expect(matchLocalCommand("actualise")?.kind).toBe("reload");
    expect(matchLocalCommand("actualiser")?.kind).toBe("reload");
    expect(matchLocalCommand("refresh")?.kind).toBe("reload");
    expect(matchLocalCommand("rafraichis")?.kind).toBe("reload");
    expect(matchLocalCommand("rafraichir")?.kind).toBe("reload");
    expect(matchLocalCommand("zoome")?.kind).toBe("zoom_in");
    expect(matchLocalCommand("zoomer")?.kind).toBe("zoom_in");
    expect(matchLocalCommand("dezoome")?.kind).toBe("zoom_out");
    expect(matchLocalCommand("dezoomer")?.kind).toBe("zoom_out");
    expect(matchLocalCommand("zoom normal")?.kind).toBe("zoom_reset");
    expect(matchLocalCommand("find on page")?.kind).toBe("find_in_page");
    expect(matchLocalCommand("find on the page")?.kind).toBe("find_in_page");
    expect(matchLocalCommand("next page")?.kind).toBe("page_down");
    expect(matchLocalCommand("previous page")?.kind).toBe("page_up");
    expect(matchLocalCommand("enter")?.kind).toBe("enter");
    expect(matchLocalCommand("escape")?.kind).toBe("escape");
    expect(matchLocalCommand("reviens en arriere")?.kind).toBe("back");
  });

  test("switches apps without naming one", () => {
    expect(matchLocalCommand("change d application")).toEqual({ kind: "switch_app" });
    expect(matchLocalCommand("change d app")).toEqual({ kind: "switch_app" });
    expect(matchLocalCommand("changer d application")).toEqual({ kind: "switch_app" });
    expect(matchLocalCommand("changer d app")).toEqual({ kind: "switch_app" });
    expect(matchLocalCommand("switch apps")).toEqual({ kind: "switch_app" });
    expect(matchLocalCommand("switch app")).toEqual({ kind: "switch_app" });
  });

  test("reads the number of a tab", () => {
    for (const order of ["onglet trois", "troisième onglet", "onglet 3", "tab three", "third tab", "tab 3"]) {
      expect(matchLocalCommand(order)).toEqual({ kind: "tab_number", number: 3 });
    }
  });

  test("names the app an open order asks for", () => {
    expect(matchLocalCommand("ouvre chrome")).toEqual({ kind: "open_app", app: "Chrome" });
    expect(matchLocalCommand("lance safari")).toEqual({ kind: "open_app", app: "Safari" });
    expect(matchLocalCommand("open terminal")).toEqual({ kind: "open_app", app: "Terminal" });
    expect(matchLocalCommand("ouvre le terminal")).toEqual({ kind: "open_app", app: "Terminal" });
    expect(matchLocalCommand("open the terminal")).toEqual({ kind: "open_app", app: "Terminal" });
    expect(matchLocalCommand("ouvre vscode")).toEqual({ kind: "open_app", app: "Visual Studio Code" });
    expect(matchLocalCommand("ouvre thinnytt")).toEqual({ kind: "open_app", app: "ThinnyTT" });
    expect(matchLocalCommand("ouvre les fichiers")).toEqual({ kind: "open_app", app: "Finder" });
  });

  test("lets the ordinary orders through", () => {
    const notLocal = [
      "ouvre le rapport",
      "annule",
      "annuler",
      "valide",
      "valider",
      "suivant",
      "next",
      "descends le fichier",
      "descends dans le rapport",
      "ouvre une application au hasard",
      "ferme l onglet",
      "close tab",
      "annule la saisie",
      "ca descend vite",
      "",
      "ouvre blender",
      "ouvre chrome et va sur google",
    ];
    for (const order of notLocal) {
      expect(matchLocalCommand(order)).toBeNull();
    }
  });
});

describe("LOCAL_COMMAND_GROUPS", () => {
  test("holds the nine rows of the settings table", () => {
    expect(LOCAL_COMMAND_GROUPS.map((group) => group.id)).toEqual([
      "scroll",
      "tabs",
      "navigation",
      "zoom",
      "apps",
      "text",
      "keys",
      "pointer",
      "mac",
    ]);
  });

  test("every kind but scroll_more and stop appears in exactly one group", () => {
    const counts = new Map<LocalCommandKind, number>();
    for (const group of LOCAL_COMMAND_GROUPS) {
      for (const phrase of group.phrases) {
        counts.set(phrase.kind, (counts.get(phrase.kind) ?? 0) + 1);
      }
    }
    for (const kind of ALL_KINDS) {
      const expected = kind === "scroll_more" || kind === "stop" ? 0 : 1;
      expect(counts.get(kind) ?? 0).toBe(expected);
    }
  });

  test("every example matches its own kind, in both languages", () => {
    for (const group of LOCAL_COMMAND_GROUPS) {
      for (const phrase of group.phrases) {
        expect(matchLocalCommand(phrase.fr)?.kind).toBe(phrase.kind);
        expect(matchLocalCommand(phrase.en)?.kind).toBe(phrase.kind);
      }
    }
  });

  test("the examples of the apps group name the same application in both languages", () => {
    const apps = LOCAL_COMMAND_GROUPS.find((group) => group.id === "apps");
    expect(apps).toBeDefined();
    for (const phrase of apps!.phrases) {
      expect(matchLocalCommand(phrase.fr)?.app).toBe(matchLocalCommand(phrase.en)?.app);
    }
  });
});

describe("the table D5 of the spec", () => {
  test("the 93 phrases of the French and English columns all match their kind", () => {
    expect(D5_PHRASES.length).toBe(93);
    for (const [kind, phrase] of D5_PHRASES) {
      expect(matchLocalCommand(phrase)?.kind).toBe(kind);
    }
  });
});

describe("VOICE_APPS", () => {
  test("the app table and every alias array are frozen", () => {
    expect(Object.isFrozen(VOICE_APPS)).toBe(true);
    for (const aliases of Object.values(VOICE_APPS)) {
      expect(Object.isFrozen(aliases)).toBe(true);
    }
  });
});

describe("the thirteen shortcuts of the Mac (D20)", () => {
  test("the thirteen new kinds match their phrases", () => {
    expect(matchLocalCommand("plein écran")).toEqual({ kind: "fullscreen" });
    expect(matchLocalCommand("full screen")).toEqual({ kind: "fullscreen" });
    expect(matchLocalCommand("bureau suivant")).toEqual({ kind: "next_space" });
    expect(matchLocalCommand("bureau précédent")).toEqual({ kind: "previous_space" });
    expect(matchLocalCommand("mission control")).toEqual({ kind: "mission_control" });
    expect(matchLocalCommand("affiche le bureau")).toEqual({ kind: "show_desktop" });
    expect(matchLocalCommand("show desktop")).toEqual({ kind: "show_desktop" });
    expect(matchLocalCommand("fenêtre suivante")).toEqual({ kind: "next_window" });
    expect(matchLocalCommand("next window")).toEqual({ kind: "next_window" });
    expect(matchLocalCommand("réduis la fenêtre")).toEqual({ kind: "minimize" });
    expect(matchLocalCommand("minimize")).toEqual({ kind: "minimize" });
    expect(matchLocalCommand("coupe")).toEqual({ kind: "cut" });
    expect(matchLocalCommand("cut")).toEqual({ kind: "cut" });
    expect(matchLocalCommand("nouvelle fenêtre")).toEqual({ kind: "new_window" });
    expect(matchLocalCommand("new window")).toEqual({ kind: "new_window" });
    expect(matchLocalCommand("efface l'écran")).toEqual({ kind: "clear_ink" });
    expect(matchLocalCommand("efface")).toEqual({ kind: "clear_ink" });
    expect(matchLocalCommand("clear")).toEqual({ kind: "clear_ink" });
    expect(matchLocalCommand("mode guide")).toEqual({ kind: "mode_guide" });
    expect(matchLocalCommand("guide mode")).toEqual({ kind: "mode_guide" });
    expect(matchLocalCommand("mode essai")).toEqual({ kind: "mode_dry_run" });
    expect(matchLocalCommand("essai à blanc")).toEqual({ kind: "mode_dry_run" });
    expect(matchLocalCommand("dry run")).toEqual({ kind: "mode_dry_run" });
    expect(matchLocalCommand("mode normal")).toEqual({ kind: "mode_live" });
    expect(matchLocalCommand("live mode")).toEqual({ kind: "mode_live" });
  });

  test("no older row steals coupe, efface, clear or cut: the orders of today keep their kinds", () => {
    // Read before adding the rows: no existing pattern holds coupe, efface, clear or cut,
    // and the older orders around them still answer their own kind.
    expect(matchLocalCommand("coupe")).toEqual({ kind: "cut" });
    expect(matchLocalCommand("copie")).toEqual({ kind: "copy" });
    expect(matchLocalCommand("colle")).toEqual({ kind: "paste" });
    expect(matchLocalCommand("clique")).toEqual({ kind: "click" });
    expect(matchLocalCommand("efface")).toEqual({ kind: "clear_ink" });
    expect(matchLocalCommand("efface l'écran")).toEqual({ kind: "clear_ink" });
    expect(matchLocalCommand("clear")).toEqual({ kind: "clear_ink" });
    expect(matchLocalCommand("clear the screen")).toEqual({ kind: "clear_ink" });
    expect(matchLocalCommand("cut")).toEqual({ kind: "cut" });
    expect(matchLocalCommand("recharge")).toEqual({ kind: "reload" });
    expect(matchLocalCommand("stop")).toEqual({ kind: "stop" });
  });

  test("a phrase that begins a longer phrase waits longer", () => {
    expect(localCommandIsPrefixOfLonger("descends")).toBe(true);
    expect(localCommandIsPrefixOfLonger("descends un peu")).toBe(false);
    expect(localCommandIsPrefixOfLonger("recharge")).toBe(false);
    expect(localCommandIsPrefixOfLonger("bonjour")).toBe(false);
  });

  test("the grace holds only when a longer listed phrase builds another match", () => {
    // "descends" begins "descends un peu", another amount: the owner may not have finished.
    expect(localCommandIsPrefixOfLonger("descends")).toBe(true);
    expect(localCommandIsPrefixOfLonger("monte")).toBe(true);
    // "precedent" (back) begins "precedent onglet" and "precedent tab" (previous_tab): another kind.
    expect(localCommandIsPrefixOfLonger("precedent")).toBe(true);
    // A longer phrase that builds the same match does not hold the order.
    expect(localCommandIsPrefixOfLonger("stop")).toBe(false);
    expect(localCommandIsPrefixOfLonger("arrete")).toBe(false);
    expect(localCommandIsPrefixOfLonger("encore")).toBe(false);
    expect(localCommandIsPrefixOfLonger("clear")).toBe(false);
    expect(localCommandIsPrefixOfLonger("efface")).toBe(false);
    // "descends un peu" begins "descends un peu plus": the same amount, so the same match.
    expect(localCommandIsPrefixOfLonger("descends un peu")).toBe(false);
    // No match at all, or an empty order: false.
    expect(localCommandIsPrefixOfLonger("bonjour")).toBe(false);
    expect(localCommandIsPrefixOfLonger("")).toBe(false);
  });

  test("an order that asks to be shown runs in guide", () => {
    expect(isGuideOrder("montre moi où est le bouton envoyer")).toBe(true);
    expect(isGuideOrder("show me the save button")).toBe(true);
    expect(isGuideOrder("où se trouve le menu Fichier")).toBe(true);
    expect(isGuideOrder("how do I export a PDF")).toBe(true);
    expect(isGuideOrder("montre le bureau")).toBe(false);
    expect(isGuideOrder("")).toBe(false);
  });
});

describe("LOCAL_COMMAND_PHRASE_TEXTS", () => {
  test("holds the normalized spoken phrases of the table, longest first, without a duplicate", () => {
    expect(Object.isFrozen(LOCAL_COMMAND_PHRASE_TEXTS)).toBe(true);
    const seen = new Set<string>();
    for (const phrase of LOCAL_COMMAND_PHRASE_TEXTS) {
      expect(phrase.length).toBeGreaterThan(0);
      expect(phrase).toBe(normalizeSpokenOrder(phrase));
      expect(seen.has(phrase)).toBe(false);
      seen.add(phrase);
    }
    for (let i = 1; i < LOCAL_COMMAND_PHRASE_TEXTS.length; i += 1) {
      expect(LOCAL_COMMAND_PHRASE_TEXTS[i]!.length).toBeLessThanOrEqual(LOCAL_COMMAND_PHRASE_TEXTS[i - 1]!.length);
    }
  });

  test("every phrase is accepted by the matcher, and the ones that grow hold their longer forms", () => {
    for (const phrase of LOCAL_COMMAND_PHRASE_TEXTS) {
      expect(matchLocalCommand(phrase)).not.toBeNull();
    }
    expect(LOCAL_COMMAND_PHRASE_TEXTS).toContain("descends un peu");
    expect(LOCAL_COMMAND_PHRASE_TEXTS).toContain("descends tout en bas");
    expect(LOCAL_COMMAND_PHRASE_TEXTS).toContain("efface l ecran");
    expect(LOCAL_COMMAND_PHRASE_TEXTS).toContain("plein ecran");
    expect(LOCAL_COMMAND_PHRASE_TEXTS).toContain("mode essai");
    expect(LOCAL_COMMAND_PHRASE_TEXTS).toContain("ouvre le terminal");
    // The tails with plus and more are accepted by the pattern, so the list holds them too.
    expect(LOCAL_COMMAND_PHRASE_TEXTS).toContain("descends un peu plus");
    expect(LOCAL_COMMAND_PHRASE_TEXTS).toContain("scroll down a bit more");
  });

  test("every article and noun alternative of the tab rows is listed and matched", () => {
    const articles = ["", "l ", "le ", "la ", "les ", "the "];
    const nouns = ["onglet", "tab"];
    const qualifiers = ["suivant", "next", "precedent", "previous"];
    for (const article of articles) {
      for (const noun of nouns) {
        for (const qualifier of qualifiers) {
          const phrases = [
            normalizeSpokenOrder(`${article}${noun} ${qualifier}`),
            normalizeSpokenOrder(`${article}${qualifier} ${noun}`),
          ];
          for (const phrase of phrases) {
            expect(LOCAL_COMMAND_PHRASE_TEXTS).toContain(phrase);
            expect(matchLocalCommand(phrase)).not.toBeNull();
          }
        }
      }
    }
    // Two shapes the review names, with the noun the English voice says.
    expect(LOCAL_COMMAND_PHRASE_TEXTS).toContain("next tab");
    expect(LOCAL_COMMAND_PHRASE_TEXTS).toContain("the previous tab");
    expect(matchLocalCommand("next tab")?.kind).toBe("next_tab");
    expect(matchLocalCommand("the previous tab")?.kind).toBe("previous_tab");
  });

  test("every number and ordinal alternative of the tab row is listed and matched", () => {
    const articles = ["", "l ", "le ", "la ", "les ", "the "];
    const nouns = ["onglet", "tab"];
    const numbers: Readonly<Record<string, number>> = { un: 1, deux: 2, trois: 3, one: 1, three: 3, "7": 7, "9": 9 };
    const ordinals: Readonly<Record<string, number>> = { premier: 1, troisieme: 3, third: 3, ninth: 9 };
    for (const article of articles) {
      for (const noun of nouns) {
        for (const [word, expected] of Object.entries(numbers)) {
          const phrase = normalizeSpokenOrder(`${article}${noun} ${word}`);
          expect(LOCAL_COMMAND_PHRASE_TEXTS).toContain(phrase);
          expect(matchLocalCommand(phrase)).toEqual({ kind: "tab_number", number: expected });
        }
      }
    }
    for (const noun of nouns) {
      for (const [word, expected] of Object.entries(ordinals)) {
        const phrase = normalizeSpokenOrder(`${word} ${noun}`);
        expect(LOCAL_COMMAND_PHRASE_TEXTS).toContain(phrase);
        expect(matchLocalCommand(phrase)).toEqual({ kind: "tab_number", number: expected });
      }
    }
    // Shapes the review names.
    expect(LOCAL_COMMAND_PHRASE_TEXTS).toContain("third tab");
    expect(LOCAL_COMMAND_PHRASE_TEXTS).toContain("tab trois");
  });

  test("every article and noun alternative of the reopen and last rows is listed and matched", () => {
    const articles = ["", "l ", "le ", "la ", "les ", "the "];
    const nouns = ["onglet", "tab"];
    for (const verb of ["rouvre", "rouvrir", "reopen"]) {
      for (const article of articles) {
        for (const noun of nouns) {
          const phrases = [
            normalizeSpokenOrder(`${verb} ${article}${noun}`),
            normalizeSpokenOrder(`${verb} ${article}${noun} ferme`),
            normalizeSpokenOrder(`${verb} ${article}closed ${noun}`),
          ];
          for (const phrase of phrases) {
            expect(LOCAL_COMMAND_PHRASE_TEXTS).toContain(phrase);
            expect(matchLocalCommand(phrase)?.kind).toBe("reopen_tab");
          }
        }
      }
    }
    for (const noun of nouns) {
      for (const word of ["dernier", "last"]) {
        const phrase = normalizeSpokenOrder(`${word} ${noun}`);
        expect(LOCAL_COMMAND_PHRASE_TEXTS).toContain(phrase);
        expect(matchLocalCommand(phrase)?.kind).toBe("last_tab");
      }
    }
    // The shape the review names.
    expect(LOCAL_COMMAND_PHRASE_TEXTS).toContain("reopen the tab");
  });

  test("every amount tail of the scroll rows is listed and matched", () => {
    const tails = [
      "", "un peu", "un peu plus", "beaucoup", "beaucoup plus",
      "a bit", "a bit more", "a little", "a little more", "a lot", "a lot more",
    ];
    for (const verb of ["descend", "descends", "redescends", "monte", "scroll down", "scroll up"]) {
      for (const tail of tails) {
        const phrase = tail === "" ? normalizeSpokenOrder(verb) : normalizeSpokenOrder(`${verb} ${tail}`);
        expect(LOCAL_COMMAND_PHRASE_TEXTS).toContain(phrase);
        expect(matchLocalCommand(phrase)).not.toBeNull();
      }
    }
    // The tails keep their amount, with plus and more alike.
    expect(matchLocalCommand("descends un peu plus")).toEqual({ kind: "scroll_down", amount: "little" });
    expect(matchLocalCommand("scroll down a bit more")).toEqual({ kind: "scroll_down", amount: "little" });
    expect(matchLocalCommand("monte beaucoup plus")).toEqual({ kind: "scroll_up", amount: "lot" });
  });
});
