import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CRAFT_APPS, type CraftAppStatus, type CraftInstallProgress, type CraftStatus } from "@thinnytt/shared";
import {
  ArtCraftGroupBody,
  craftInstallInFlight,
  craftInstalling,
  craftPhaseLine,
  craftPathInWords,
  craftReadyLine,
  craftRootsAdded,
  craftRootsRemoved,
  craftRowActions,
  craftSize,
  isCraftFolder,
} from "../src/components/settings/ArtCraftGroup";
import { SettingsProvider, type SettingsBag } from "../src/components/settings/primitives";
import { LangProvider, type UiLang } from "../src/i18n";
import { INT_DICT } from "../src/integrationsStrings";

// Rendered once, without a browser: the daemon is never asked, so what shows is what the status says.
// No emoji, no pictograph, no arrow: the words carry the meaning alone.
const NO_PICTOGRAPH = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;

const bag: SettingsBag = {
  settings: {},
  agents: [],
  change: async () => true,
  status: { catalog: null, assistantKeySaved: false, computerUse: null },
  setAssistantKeySaved: () => undefined,
  setComputerUse: () => undefined,
  setByok: () => undefined,
} as unknown as SettingsBag;

const HELPER = "/Users/owner/.thinnytt/artcraft/apps/photocraft/1.2.3-macos-universal/photocraft-cli";
const BUNDLE = "/Applications/PhotoCraft.app";

function makeApp(patch: Partial<CraftAppStatus> = {}): CraftAppStatus {
  return {
    id: "photocraft",
    name: "PhotoCraft",
    category: "Image editor",
    state: "missing",
    helper: null,
    helperSource: null,
    installed: false,
    bundle: null,
    version: null,
    tools: null,
    error: null,
    page: "https://getartcraft.com/apps/photocraft",
    install: null,
    ...patch,
  };
}

function makeStatus(apps: CraftAppStatus[], patch: Partial<CraftStatus> = {}): CraftStatus {
  return {
    supported: true,
    roots: [],
    forAgents: [],
    mutatingAllowed: false,
    defaultRoot: "/Users/owner/.thinnytt/artcraft/files",
    readyCount: apps.filter((app) => app.state === "ready").length,
    apps,
    ...patch,
  };
}

/** The eighteen apps of the catalog, one state after the other, so that each word shows. */
function everyApp(): CraftAppStatus[] {
  const states: CraftAppStatus["state"][] = ["missing", "app_only", "found", "ready", "failed"];
  return CRAFT_APPS.map((app, index) =>
    makeApp({
      id: app.id,
      name: app.name,
      category: app.category,
      state: states[index % states.length]!,
      bundle: index % states.length === 1 ? `/Applications/${app.name}.app` : null,
    }),
  );
}

function renderGroup(
  status: CraftStatus | null,
  lang: UiLang = "fr",
  extra: Record<string, unknown> = {},
): string {
  const el: ReactElement = createElement(ArtCraftGroupBody, {
    status,
    busy: false,
    noticeOf: () => "",
    cliPaths: {},
    onInstall: () => undefined,
    onRemove: () => undefined,
    onVerify: () => undefined,
    onOpen: () => undefined,
    change: async () => true,
    ...extra,
  });
  return renderToStaticMarkup(
    createElement(LangProvider, { lang }, createElement(SettingsProvider, { value: bag }, el)),
  )
    .replaceAll("&#x27;", "'")
    .replaceAll("&quot;", '"');
}

/** The markup of one app row, from its chip to the next row. */
function rowOf(html: string, name: string): string {
  const start = html.indexOf(`aria-hidden="true">${name.slice(0, 1)}</span>${name}`);
  expect(start).toBeGreaterThanOrEqual(0);
  const end = html.indexOf('<div class="set-row">', start);
  return end < 0 ? html.slice(start) : html.slice(start, end);
}

/** Whether a button of the row, named by what it says, can be pressed. */
function button(html: string, text: string): { there: boolean; enabled: boolean } {
  const found = html.match(new RegExp(`<button(?<attrs>[^>]*)>${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</button>`));
  if (!found || !found.groups) return { there: false, enabled: false };
  // React writes a boolean attribute that is set as a bare name with an empty value.
  return { there: true, enabled: !/\sdisabled=""/.test(found.groups.attrs ?? "") };
}

/** What the page says once its tags are gone: a path is drawn with marks of break, which are not text. */
function textOf(html: string): string {
  return html.replaceAll("<wbr/>", "").replace(/<[^>]+>/g, "");
}

describe("the group ArtCraft on the page Plugins", () => {
  test("names itself, says what it is, and shows the eighteen apps with the word of their state, in French", () => {
    const html = renderGroup(makeStatus(everyApp()));
    expect(html).toContain('class="set-group-title">ArtCraft</h3>');
    expect(html).toContain("Les dix-huit applications de l'équipe ArtCraft (getartcraft.com)");
    expect(html).toContain("Dès qu'un pilote se trouve sur ce Mac, l'assistant le commande depuis le chat.");
    // The line that counts what is ready names the apps that are: one state after the other, the fourth is ready.
    expect(html).toContain("3 applications prêtes sur 18 : LightCraft, FigCraft, DeckCraft.");
    // A letter chip of 20 px for each app: no icon, the name stands beside it.
    expect(html.match(/class="oc-logo oc-logo-initial"/g)).toHaveLength(18);
    for (const app of CRAFT_APPS) expect(html).toContain(app.name);
    for (const word of ["Absent", "Application seule", "Pilote trouvé, à vérifier", "Prêt", "Refusé"]) {
      expect(html).toContain(word);
    }
    // The category is said in French, in the words of the console.
    expect(html).toContain("Éditeur d'images");
    expect(html).toContain("Montage vidéo");
    expect(html).not.toContain("Image editor");
    // The folders, the switch of the tools that modify, and the field that adds a folder.
    expect(html).toContain("Dossiers autorisés");
    expect(html).toContain('id="set-artcraft-root"');
    expect(html).toContain('id="set-artcraft-mutating"');
    expect(html).toContain("Lancer les outils qui modifient sans demander");
  });

  test("says the same in English", () => {
    const html = renderGroup(makeStatus(everyApp()), "en");
    expect(html).toContain('class="set-group-title">ArtCraft</h3>');
    expect(html).toContain("The eighteen applications of the ArtCraft team (getartcraft.com)");
    expect(html).toContain("3 apps ready out of 18: LightCraft, FigCraft, DeckCraft.");
    expect(html).toContain("As soon as a helper stands on this Mac, the assistant drives it from the chat.");
    for (const word of ["Missing", "App alone", "Helper found, to check", "Ready", "Refused"]) {
      expect(html).toContain(word);
    }
    // The category is the one of the catalog.
    expect(html).toContain("Image editor");
    expect(html).toContain("Allowed folders");
    expect(html).toContain("Run the tools that modify without asking");
  });

  test("counts what is ready, and names the apps that are", () => {
    const status = makeStatus(everyApp(), { readyCount: 2 });
    status.apps[3]!.state = "ready";
    status.apps[8]!.state = "ready";
    status.apps[13]!.state = "found";
    const line = craftReadyLine("fr", status);
    expect(line).toBe("2 applications prêtes sur 18 : LightCraft, FigCraft.");
    expect(craftReadyLine("en", status)).toBe("2 apps ready out of 18: LightCraft, FigCraft.");
    expect(craftReadyLine("fr", makeStatus([makeApp({ state: "ready" })]))).toBe("1 application prête sur 18 : PhotoCraft.");
    expect(craftReadyLine("fr", makeStatus([makeApp()]))).toBe("Aucune application prête pour l'instant.");
    expect(craftReadyLine("en", makeStatus([makeApp()]))).toBe("No app ready yet.");
    expect(renderGroup(status)).toContain("2 applications prêtes sur 18 : LightCraft, FigCraft.");
  });

  test("offers to each state the actions that fit it, always in view", () => {
    const missing = makeApp({ state: "missing" });
    const appOnly = makeApp({ state: "app_only", bundle: BUNDLE });
    const installed = makeApp({ state: "found", helper: HELPER, helperSource: "installed", installed: true });
    const inTools = makeApp({ state: "found", helper: "/Users/owner/Tools/photocraft-cli", helperSource: "tools" });
    const given = makeApp({ state: "found", helper: "/opt/bin/photocraft-cli", helperSource: "owner" });
    const ready = makeApp({
      state: "ready",
      helper: HELPER,
      helperSource: "installed",
      installed: true,
      bundle: BUNDLE,
      version: "1.2.3",
      tools: 38,
    });
    const failed = makeApp({
      state: "failed",
      helper: HELPER,
      helperSource: "installed",
      installed: true,
      error: "The MCP server could not start.",
    });
    expect(craftRowActions(missing, true)).toEqual({ install: true, remove: false, verify: false, open: false, page: true, path: null, sessions: false });
    expect(craftRowActions(appOnly, true)).toEqual({ install: true, remove: false, verify: false, open: true, page: true, path: null, sessions: false });
    expect(craftRowActions(installed, true)).toEqual({ install: false, remove: true, verify: true, open: false, page: false, path: null, sessions: false });
    expect(craftRowActions(inTools, true)).toEqual({ install: false, remove: false, verify: true, open: false, page: false, path: "give", sessions: false });
    expect(craftRowActions(given, true)).toEqual({ install: false, remove: false, verify: true, open: false, page: false, path: "forget", sessions: false });
    // A ready app can be asked its handshake again.
    expect(craftRowActions(ready, true)).toEqual({ install: false, remove: true, verify: true, open: true, page: false, path: null, sessions: true });    expect(craftRowActions(failed, true)).toEqual({ install: true, remove: true, verify: true, open: false, page: false, path: null, sessions: false });
    // An app too large for a session lends its tools to the chat alone.
    expect(craftRowActions({ ...ready, tools: 217 }, true).sessions).toBe(false);
    // Where the helper cannot be installed from here, nothing offers to.
    expect(craftRowActions(missing, false)).toMatchObject({ install: false, page: true });

    const html = renderGroup(makeStatus([missing, appOnly, installed, inTools, given, ready, failed]));
    // Each can be pressed: nothing waits for a hover, and no install runs here.
    for (const text of [
      "Installer le pilote",
      "Ouvrir l'application",
      "Page de téléchargement",
      "Retirer",
      "Vérifier",
      "Indiquer le chemin",
      "Oublier le chemin",
    ]) {
      expect(button(html, text)).toEqual({ there: true, enabled: true });
    }
    // Each button names its app: five rows here have a helper, three have one ThinnyTT installed.
    expect(html.match(/aria-label="Vérifier le pilote de /g)).toHaveLength(5);
    expect(html.match(/aria-label="Retirer le pilote de /g)).toHaveLength(3);
    expect(html).toContain('aria-label="Installer le pilote de PhotoCraft"');
    expect(html).toContain('aria-label="Ouvrir PhotoCraft"');
    expect(html).toContain('aria-label="Ouvrir la page de téléchargement de PhotoCraft"');
  });

  test("says how far an install is while it runs, and why it failed", () => {
    expect(craftInstallInFlight(null)).toBe(false);
    expect(craftInstallInFlight({ phase: "resolve", received: 0, total: null })).toBe(true);
    expect(craftInstallInFlight({ phase: "download", received: 1, total: 2 })).toBe(true);
    expect(craftInstallInFlight({ phase: "failed", code: "too_big", error: "x" })).toBe(false);
    expect(craftInstallInFlight({ phase: "done", version: "1" })).toBe(false);

    const download: CraftInstallProgress = { phase: "download", received: 4_096, total: 8_192 };
    // A size reads at a glance: octets, then Ko, Mo and Go, rounded to one decimal at most, a
    // decimal shown only when it counts, in the language of the page.
    expect(craftSize("fr", 0)).toBe("0 octet");
    expect(craftSize("fr", 512)).toBe("512 octets");
    expect(craftSize("en", 1)).toBe("1 byte");
    expect(craftSize("fr", 4_096)).toBe("4 Ko");
    expect(craftSize("en", 4_096)).toBe("4 KB");
    expect(craftSize("fr", 1_536)).toBe("1,5 Ko");
    expect(craftSize("en", 1_536)).toBe("1.5 KB");
    expect(craftSize("fr", 87_323_958)).toBe("83,3 Mo");
    expect(craftSize("en", 87_323_958)).toBe("83.3 MB");
    expect(craftSize("fr", 177_166_072)).toBe("169 Mo");
    expect(craftSize("fr", 1_073_741_824)).toBe("1 Go");
    expect(craftSize("en", 3_221_225_472)).toBe("3 GB");
    const frLine = "Téléchargement : 4 Ko sur 8 Ko";
    expect(craftPhaseLine("fr", download)).toBe(frLine);
    expect(craftPhaseLine("en", download)).toBe("Download: 4 KB of 8 KB");
    expect(craftPhaseLine("fr", { phase: "download", received: 512, total: null })).toBe("Téléchargement : 512 octets");
    expect(
      craftPhaseLine("fr", { phase: "download", received: 87_323_958, total: 177_166_072 })
    ).toBe("Téléchargement : 83,3 Mo sur 169 Mo");
    expect(craftPhaseLine("fr", { phase: "verify", received: 8_192, total: 8_192 })).toBe("Vérification de la somme de contrôle");
    expect(craftPhaseLine("fr", { phase: "extract", received: 8_192, total: 8_192 })).toBe("Extraction de l'archive");
    expect(craftPhaseLine("fr", { phase: "check", received: 8_192, total: 8_192 })).toBe("Mise en place du pilote");

    const running = makeApp({ install: download });
    const html = renderGroup(makeStatus([running]));
    expect(html).toContain(frLine);
    // Nothing can be asked of the row while its install runs.
    expect(button(html, "Installer le pilote")).toEqual({ there: true, enabled: false });
    expect(craftInstalling(makeStatus([running]))).toBe(true);
    expect(craftInstalling(makeStatus([makeApp()]))).toBe(false);

    const failed = makeApp({
      install: { phase: "failed", code: "checksum_mismatch", error: "The archive of PhotoCraft 1.2.3 does not match." },
    });
    const failedHtml = renderGroup(makeStatus([failed]));
    expect(failedHtml).toContain(
      "L'installation a échoué : L'archive ne correspond pas à la somme que publie la version : rien n'est installé."
    );
    // The cause of the daemon is kept, on the line under.
    expect(failedHtml).toContain("The archive of PhotoCraft 1.2.3 does not match.");
    expect(button(failedHtml, "Installer le pilote")).toEqual({ there: true, enabled: true });
  });

  test("keeps the folders the apps may touch, one by one, with what adds and takes one out", () => {
    expect(isCraftFolder("/Users/owner/Images")).toBe(true);
    expect(isCraftFolder("~/Images")).toBe(true);
    expect(isCraftFolder("~")).toBe(true);
    expect(isCraftFolder("Images")).toBe(false);
    expect(isCraftFolder("")).toBe(false);
    expect(craftRootsAdded([], " ~/Images ")).toEqual(["~/Images"]);
    expect(craftRootsAdded(["/a"], "/a")).toEqual(["/a"]);
    expect(craftRootsAdded(["/a"], "relative")).toBeNull();
    expect(craftRootsAdded(Array.from({ length: 12 }, (_, index) => `/d${index}`), "/more")).toBeNull();
    expect(craftRootsRemoved(["/a", "/b"], "/a")).toEqual(["/b"]);
    expect(craftRootsRemoved(["/a"], "/zz")).toEqual(["/a"]);

    const html = renderGroup(makeStatus([makeApp()], { roots: ["/Users/owner/Images", "~/Projects/arts"] }));
    expect(html).toContain("Les applications ne lisent et n'écrivent que dans ces dossiers");
    expect(html).toContain('aria-label="Retirer le dossier /Users/owner/Images"');
    expect(html).toContain('aria-label="Retirer le dossier ~/Projects/arts"');
    // A path is a chip that wraps after its slashes, the folder of the user as a tilde, and whole
    // in its tooltip. The rule of the console that keeps a chip on one line is for a short name:
    // on a folder, it made the page scroll sideways.
    expect(html.match(/class="set-row-label"><span class="craft-path" title="/g)).toHaveLength(2);
    expect(html).toContain('title="/Users/owner/Images"');
    expect(textOf(html)).toContain("~/Images");
    expect(textOf(html)).toContain("~/Projects/arts");
    expect(html).not.toContain('<code class="is-code">');
    expect(button(html, "Ajouter")).toEqual({ there: true, enabled: false });
    // No folder stands yet: the list is not drawn, and the sentence says where the apps work.
    const none = renderGroup(makeStatus([makeApp()]));
    expect(none).not.toContain("Retirer le dossier");
    expect(textOf(none)).toContain("~/.thinnytt/artcraft/files");
    // The folder of the hint reads as the path of a row does, in the mono type.
    expect(none).toContain('<span class="is-code" title="/Users/owner/.thinnytt/artcraft/files">');
  });

  test("carries the two switches: the tools that modify, and the apps lent to the sessions", () => {
    const ready = makeApp({ state: "ready", helper: HELPER, helperSource: "installed", installed: true });
    const idle = renderGroup(makeStatus([ready]));
    expect(idle).not.toMatch(/id="set-artcraft-mutating"[^>]*checked/);
    // The switch of the sessions stands on a ready app alone, and rests.
    expect(idle).toContain('id="set-artcraft-sessions-photocraft"');
    expect(idle).not.toMatch(/id="set-artcraft-sessions-photocraft"[^>]*checked/);
    expect(renderGroup(makeStatus([makeApp()]))).not.toContain("set-artcraft-sessions-");

    const on = renderGroup(makeStatus([ready], { mutatingAllowed: true, forAgents: ["photocraft"] }));
    expect(on).toMatch(/id="set-artcraft-mutating"[^>]*checked/);
    expect(on).toMatch(/id="set-artcraft-sessions-photocraft"[^>]*checked/);

    // Five apps at most in the sessions: a sixth stays out, and its switch cannot be turned.
    const five = ["vectorcraft", "filmcraft", "lightcraft", "pdfcraft", "effectcraft"];
    const sixth = makeApp({ state: "ready", helper: HELPER, helperSource: "tools", tools: 12 });
    const full = renderGroup(makeStatus([sixth], { forAgents: five }));
    expect(full).toMatch(/<input[^>]*id="set-artcraft-sessions-photocraft"[^>]*disabled=""/);
    expect(full).toContain("Cinq applications au plus dans les sessions.");
  });

  test("says of each app its facts: the version, the count of tools, the path of its helper, the cause of a refusal", () => {
    const ready = makeApp({
      state: "ready",
      helper: HELPER,
      helperSource: "installed",
      installed: true,
      version: "1.2.3",
      tools: 38,
    });
    const html = renderGroup(makeStatus([ready]));
    const row = rowOf(html, "PhotoCraft");
    expect(row).toContain("Éditeur d'images, version 1.2.3, 38 outils, installé par ThinnyTT");
    // The path of the helper reads in the mono type, the folder of the user as a tilde, whole in
    // its tooltip, and wraps after its slashes.
    expect(row).toContain('title="/Users/owner/.thinnytt/artcraft/apps/photocraft/1.2.3-macos-universal/photocraft-cli"');
    expect(textOf(row)).toContain("Pilote : ~/.thinnytt/artcraft/apps/photocraft/1.2.3-macos-universal/photocraft-cli");
    expect(textOf(row)).not.toContain("/Users/owner");
    expect(row).not.toContain('<code class="is-code">');

    const one = renderGroup(makeStatus([{ ...ready, tools: 1, helperSource: "tools", installed: false }]));
    expect(rowOf(one, "PhotoCraft")).toContain("version 1.2.3, 1 outil, trouvé dans tes outils");

    const large = renderGroup(makeStatus([{ ...ready, tools: 217 }]));
    expect(rowOf(large, "PhotoCraft")).toContain("217 outils, trop pour une session : le chat seul les atteint");

    const failed = makeApp({ state: "failed", helper: HELPER, helperSource: "bundle", error: "The MCP server could not start: refused." });
    const refused = rowOf(renderGroup(makeStatus([failed])), "PhotoCraft");
    expect(refused).toContain("Le pilote n'a pas répondu à la vérification : The MCP server could not start: refused.");
    expect(refused).toContain("Refusé");

    // The app alone says where it stands.
    const alone = rowOf(renderGroup(makeStatus([makeApp({ state: "app_only", bundle: BUNDLE })])), "PhotoCraft");
    expect(alone).toContain("/Applications/PhotoCraft.app");
  });

  test("writes a folder inside the words of a note as the console writes a path, and lets a cause break", () => {
    // A folder the owner named, inside a sentence: the mono type, the folder of the user as a
    // tilde, whole in its tooltip, and it wraps after its slashes, as the path of a row does.
    const named = "/Users/owner/.local/share/craft/vectorcraft/0.9.0/vectorcraft-cli";
    const words = craftPathInWords(`Dossier ajouté : ${named}`, named);
    const markup = renderToStaticMarkup(createElement("p", null, words));
    expect(markup).toContain(`<span class="is-code" title="${named}">`);
    expect(textOf(markup)).toBe("Dossier ajouté : ~/.local/share/craft/vectorcraft/0.9.0/vectorcraft-cli");
    // A sentence that does not name the folder is left as it is.
    expect(craftPathInWords("Dossier ajouté : /a", "/b")).toBe("Dossier ajouté : /a");
    expect(craftPathInWords("Dossier ajouté : /a", "")).toBe("Dossier ajouté : /a");

    const html = renderGroup(makeStatus([makeApp()]), "fr", { cliPaths: { photocraft: named } });
    expect(html).toContain(`Aucun programme à lancer à ce chemin : <span class="is-code" title="${named}">`);
    expect(textOf(html)).toContain("Aucun programme à lancer à ce chemin : ~/.local/share/craft/vectorcraft/0.9.0/vectorcraft-cli");
    expect(html).not.toContain("à ce chemin : /Users/owner");

    // The cause a helper said is the daemon's, and can carry a path: it breaks after its slashes,
    // as the error of an agent does, and nothing of it is lost.
    const failed = makeApp({ state: "failed", helper: HELPER, helperSource: "tools", error: `no such file: ${HELPER}` });
    const refused = rowOf(renderGroup(makeStatus([failed])), "PhotoCraft");
    expect(textOf(refused)).toContain(`Le pilote n'a pas répondu à la vérification : no such file: ${HELPER}`);
    expect(refused).toContain("/<wbr/>Users/<wbr/>owner/<wbr/>");

    const notInstalled = makeApp({
      install: { phase: "failed", code: "bad_archive", error: `could not write into ${HELPER}` },
    });
    const line = rowOf(renderGroup(makeStatus([notInstalled])), "PhotoCraft");
    expect(textOf(line)).toContain(`could not write into ${HELPER}`);
    expect(line).toContain("/<wbr/>Users/<wbr/>owner/<wbr/>");
  });

  test("waits for the daemon without inventing a row", () => {
    const html = renderGroup(null);
    expect(html).toContain('class="set-group-title">ArtCraft</h3>');
    expect(html).toContain("Lecture de l'état d'ArtCraft…");
    expect(html).not.toContain("oc-logo-initial");
  });

  test("keeps the words plain, and says the same things in both languages", () => {
    for (const lang of ["fr", "en"] as const) {
      const html = renderGroup(makeStatus(everyApp(), { roots: ["/Users/owner/Images"], mutatingAllowed: true }), lang);
      expect(html).not.toMatch(NO_PICTOGRAPH);
      expect(html).not.toContain(String.fromCharCode(0x2014));
      expect(html).not.toContain("backdrop-filter");
      expect(html).not.toContain("linear-gradient");
      expect(html).not.toContain("lucide");
    }
    expect(Object.keys(INT_DICT.en).sort()).toEqual(Object.keys(INT_DICT.fr).sort());
    for (const lang of ["fr", "en"] as const) {
      for (const [key, text] of Object.entries(INT_DICT[lang])) {
        if (!key.startsWith("craft")) continue;
        expect(text).not.toContain(String.fromCharCode(0x2014));
        expect(text).not.toMatch(NO_PICTOGRAPH);
      }
    }
  });
});
