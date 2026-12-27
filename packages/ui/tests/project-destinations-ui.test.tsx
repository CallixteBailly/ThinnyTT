import { afterAll, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import type { ProjectFoundAddress, ProjectLink, ProjectLocalServer, ProjectRecord, ScheduleRecord } from "@thinnytt/shared";
import { addressRefusal, addressSaveError, ProjectAddresses } from "../src/components/ProjectAddresses";
import { ProjectDestinations } from "../src/components/ProjectDestinations";
import { LangProvider, type UiLang } from "../src/i18n";
import { useProjectFoundAddresses } from "../src/useProjectListenings";

/**
 * What one click opens for a project: the line of its destinations on the card of the list, and the
 * line of its addresses on its page. The words and the order are read on a static markup. The
 * press mounts on a real DOM: a server and an address open in the browser, a report opens in the
 * console, and an address kept or removed goes to the daemon through the request it receives.
 */

// Bun runs the test files of the folder in one process: the DOM this file installs on the globals
// is saved and given back afterwards, so the files that run after it find the console without a
// window exactly as they expect it. The window stands on the address of a daemon: a request of the
// console is resolved against the origin of its page.
const globalAny = globalThis as unknown as Record<string, unknown>;
const GLOBAL_NAMES = ["window", "document", "navigator", "HTMLElement", "Element", "Node", "getComputedStyle"];
const savedGlobals: Record<string, unknown> = {};
for (const name of GLOBAL_NAMES) savedGlobals[name] = globalAny[name];
const originalFetch = globalThis.fetch;
const win = new Window({ url: "http://127.0.0.1:47320/" });
globalAny.window = win;
globalAny.document = win.document;
globalAny.navigator = win.navigator;
globalAny.HTMLElement = win.HTMLElement;
globalAny.Element = win.Element;
globalAny.Node = win.Node;
globalAny.getComputedStyle = win.getComputedStyle.bind(win);

afterAll(() => {
  globalThis.fetch = originalFetch;
  for (const name of GLOBAL_NAMES) {
    if (savedGlobals[name] === undefined) delete globalAny[name];
    else globalAny[name] = savedGlobals[name];
  }
});

const record = (links: ProjectLink[] = []): ProjectRecord => ({
  id: "p1",
  name: "demo",
  path: "/Users/me/Projects/demo",
  defaultAgent: "claude",
  gitBranch: null,
  instructions: "",
  createdAt: "2026-12-27T12:00:00.000Z",
  updatedAt: "2026-12-27T12:00:00.000Z",
  links,
});

const server = (port: number): ProjectLocalServer => ({ port, address: "127.0.0.1", pid: 500, process: "node", managed: false });

const task = (id: string, title: string): ScheduleRecord =>
  ({
    id,
    projectId: "p1",
    title,
    sessionId: `session-${id}`,
    lastSessionId: `session-${id}`,
    lastRunAt: "2026-12-27T08:00:00.000Z",
    updatedAt: "2026-12-27T08:00:00.000Z",
  }) as ScheduleRecord;

const PRODUCTION: ProjectLink = { id: "l1", label: "Production", url: "https://demo.example.com" };
const STAGING: ProjectLink = { id: "l2", label: "Recette", url: "https://staging.demo.example.com/app" };

/** What the folder of the project declares: a staging in a file of environment, the default address of Vercel. */
const STAGING_FOUND: ProjectFoundAddress = { url: "https://staging.demo.example.com", label: "staging", source: ".env.staging" };
const VERCEL: ProjectFoundAddress = { url: "https://demo.vercel.app", label: "vercel", source: ".vercel/project.json" };

/** The markup with its quotes as typed. */
const markup = (lang: UiLang, element: ReactElement): string =>
  renderToStaticMarkup(createElement(LangProvider, { lang }, element)).replaceAll("&#x27;", "'").replaceAll("&quot;", "\"");

const destinations = (lang: UiLang, parts: { links?: ProjectLink[]; servers?: ProjectLocalServer[]; reports?: ScheduleRecord[]; found?: ProjectFoundAddress[] } = {}) =>
  markup(
    lang,
    createElement(ProjectDestinations, {
      lang,
      project: record(parts.links ?? []),
      found: parts.found ?? [],
      servers: parts.servers ?? [],
      reports: parts.reports ?? [],
      onOpenReport: () => undefined,
    }),
  );

const addresses = (lang: UiLang, project: ProjectRecord, editable: boolean, found: ProjectFoundAddress[] = []) =>
  markup(lang, createElement(ProjectAddresses, { lang, project, found, ...(editable ? { onProject: () => undefined } : {}) }));

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Mounts on the DOM of happy-dom and lets the first draw end, as the mounted tests of the folder do. */
async function mount(element: ReactElement): Promise<{ host: HTMLElement; root: Root }> {
  const host = win.document.createElement("div");
  win.document.body.appendChild(host);
  const root = createRoot(host);
  root.render(element);
  await sleep(30);
  return { host, root };
}

/** Draws the element again on the same root, as the page gives a project back after a change. */
async function drawAgain(root: Root, element: ReactElement): Promise<void> {
  root.render(element);
  await sleep(30);
}

async function unmount(root: Root): Promise<void> {
  root.unmount();
  await sleep(20);
}

/** Types into a controlled field the way React reads it here: the field takes the focus (the change
 *  of its value is watched from the focus on), the value is set under it, and the release of a key
 *  carries the new value to the field. */
async function type(field: HTMLInputElement, text: string): Promise<void> {
  field.focus();
  Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value")?.set?.call(field, text);
  field.dispatchEvent(new win.KeyboardEvent("keyup", { key: text.trim().slice(-1) || "x", bubbles: true }));
  await sleep(20);
}

const buttonOf = (host: HTMLElement, text: string): HTMLButtonElement => {
  const found = Array.from(host.querySelectorAll("button")).find((button) => button.textContent === text);
  expect(found, `no button reads "${text}"`).toBeDefined();
  return found as HTMLButtonElement;
};

/** What the console asks the daemon is kept, and each request is answered as told. */
function answerDaemon(respond: (path: string) => unknown, status = 200): { path: string; method: string; body: unknown }[] {
  const asked: { path: string; method: string; body: unknown }[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    asked.push({ path, method: init?.method ?? "GET", body: typeof init?.body === "string" ? JSON.parse(init.body) : null });
    return { ok: status < 400, status, json: async () => respond(path) } as unknown as Response;
  }) as typeof fetch;
  return asked;
}

describe("the destinations of a project on its card", () => {
  test("draws nothing while the project exposes no server, no address, nothing found in its folder and no report", () => {
    expect(destinations("fr")).toBe("");
  });

  test("names its addresses first (the kept one, then the ones its folder declares), then its servers, then its reports, each with what a press does", () => {
    const html = destinations("fr", {
      links: [PRODUCTION],
      found: [STAGING_FOUND, VERCEL],
      servers: [server(5173), server(3000)],
      reports: [task("sch-1", "Veille du matin"), task("sch-2", "Tri des e-mails")],
    });
    expect(html).toMatch(/^<div class="nod-item-dests" data-dests="7">/);
    expect(html).toMatch(
      /<button type="button" class="nod-dest" data-dest="address" data-url="https:\/\/demo\.example\.com" title="Ouvre https:\/\/demo\.example\.com dans le navigateur">Production<\/button>/,
    );
    // A found address has no name of its owner: its kind is said before its host, and the file it comes from is kept for the page.
    expect(html).toMatch(
      /<button type="button" class="nod-dest" data-dest="found" data-url="https:\/\/staging\.demo\.example\.com" data-found="\.env\.staging" aria-label="Staging staging\.demo\.example\.com" title="Ouvre https:\/\/staging\.demo\.example\.com dans le navigateur"><span class="nod-dest-kind">Staging<\/span>staging\.demo\.example\.com<\/button>/,
    );
    expect(html).toMatch(/data-dest="found" data-url="https:\/\/demo\.vercel\.app" data-found="\.vercel\/project\.json"[^>]*><span class="nod-dest-kind">Vercel<\/span>demo\.vercel\.app<\/button>/);
    expect(html).toMatch(
      /<button type="button" class="nod-dest is-code" data-dest="server" data-url="http:\/\/localhost:5173" title="Ouvre http:\/\/localhost:5173 dans le navigateur">localhost:5173<\/button>/,
    );
    expect(html).toMatch(/data-dest="server" data-url="http:\/\/localhost:3000"[^>]*>localhost:3000<\/button>/);
    expect(html).toMatch(
      /<button type="button" class="nod-dest" data-dest="report" data-schedule="sch-1" title="Ouvre le rapport de Veille du matin, dans ThinnyTT"><span class="nod-dest-kind">Rapport<\/span>Veille du matin<\/button>/,
    );
    expect(html).toMatch(/<span class="nod-dest-kind">Rapport<\/span>Tri des e-mails<\/button><\/div>$/);
    const order = [">Production<", ">Staging<", ">Vercel<", ">localhost:5173", ">Rapport<"].map((text) => html.indexOf(text));
    expect(order.every((index, position) => index >= 0 && (position === 0 || index > order[position - 1]!))).toBe(true);
  });

  test("says it in English too", () => {
    const html = destinations("en", { links: [PRODUCTION], found: [{ url: "https://preview.demo.example.com", label: "preview", source: ".env.preview" }], servers: [server(5173)], reports: [task("sch-1", "Morning watch")] });
    expect(html).toMatch(/title="Open http:\/\/localhost:5173 in the browser">localhost:5173<\/button>/);
    expect(html).toMatch(/title="Open https:\/\/demo\.example\.com in the browser">Production<\/button>/);
    // Its kind and its host are said apart to a screen reader: the name of the button carries the space the drawing takes from its margin.
    expect(html).toMatch(/aria-label="Preview preview\.demo\.example\.com" title="Open https:\/\/preview\.demo\.example\.com in the browser"><span class="nod-dest-kind">Preview<\/span>preview\.demo\.example\.com<\/button>/);
    expect(html).toMatch(/title="Open the report of Morning watch, in ThinnyTT"><span class="nod-dest-kind">Report<\/span>Morning watch<\/button>/);
  });

  test("a press opens a server, a kept address and a found address in the browser, and a report in the console", async () => {
    const opened: string[] = [];
    const nativeOpen = win.open;
    win.open = ((url: unknown) => {
      opened.push(String(url));
      return null;
    }) as unknown as typeof win.open;
    try {
      const reports: string[] = [];
      const { host, root } = await mount(
        createElement(ProjectDestinations, {
          lang: "fr",
          project: record([PRODUCTION]),
          found: [STAGING_FOUND],
          servers: [server(5173)],
          reports: [task("sch-1", "Veille du matin")],
          onOpenReport: (id) => reports.push(id),
        }),
      );
      buttonOf(host, "Production").click();
      buttonOf(host, "Stagingstaging.demo.example.com").click();
      buttonOf(host, "localhost:5173").click();
      buttonOf(host, "RapportVeille du matin").click();
      await sleep(30);
      // A server opens on the loopback of the Mac, whatever the address it chose to listen on.
      expect(opened).toEqual(["https://demo.example.com", "https://staging.demo.example.com", "http://localhost:5173"]);
      expect(reports).toEqual(["sch-1"]);
      await unmount(root);
    } finally {
      win.open = nativeOpen;
    }
  });
});

describe("the addresses of a project on its page", () => {
  test("names the ones kept, each with its way to open it and its way to remove it, and the way to add one", () => {
    const html = addresses("fr", record([PRODUCTION, STAGING]), true);
    expect(html).toMatch(/^<div class="pav" data-pav="some"><span class="pav-label">Adresses<\/span>/);
    expect(html).toMatch(
      /<span class="pav-link"><button type="button" class="nod-dest" data-pav-open="l1" title="Ouvre https:\/\/demo\.example\.com dans le navigateur">Production<\/button><button type="button" class="mini-btn" data-pav-remove="l1" title="Retire l'adresse Production">Retirer<\/button><\/span>/,
    );
    expect(html).toMatch(/data-pav-open="l2"[^>]*>Recette<\/button><button type="button" class="mini-btn" data-pav-remove="l2"/);
    expect(html).toMatch(/<div class="pav-actions"><button type="button" class="mini-btn">Ajouter une adresse<\/button><\/div><\/div>$/);
    // The form that adds one stays shut until it is asked for.
    expect(html).not.toContain("pav-form");
  });

  test("names, read alone, the ones its folder declares: their kind, their host, and the file each comes from; one kept at the same place is not said twice", () => {
    const html = addresses("fr", record([PRODUCTION]), true, [{ url: "https://demo.example.com/", label: "site", source: ".env.production" }, STAGING_FOUND, VERCEL]);
    expect(html).toMatch(/^<div class="pav" data-pav="some"><span class="pav-label">Adresses<\/span>/);
    // The production is kept with its own name: the one found at the same address stands behind it.
    expect(html).not.toContain("data-found");
    expect(html).toMatch(
      /<span class="pav-link"><button type="button" class="nod-dest" data-pav-found="https:\/\/staging\.demo\.example\.com" aria-label="Staging staging\.demo\.example\.com" title="Ouvre https:\/\/staging\.demo\.example\.com dans le navigateur"><span class="nod-dest-kind">Staging<\/span>staging\.demo\.example\.com<\/button><span class="pav-source is-code" title="Lu dans \.env\.staging">\.env\.staging<\/span><\/span>/,
    );
    expect(html).toMatch(/data-pav-found="https:\/\/demo\.vercel\.app"[^>]*><span class="nod-dest-kind">Vercel<\/span>demo\.vercel\.app<\/button><span class="pav-source is-code" title="Lu dans \.vercel\/project\.json">\.vercel\/project\.json<\/span>/);
    // What the folder declares is read alone: no way to remove it.
    expect(html.match(/data-pav-remove="[^"]*"/g)).toEqual(['data-pav-remove="l1"']);
  });

  test("with nothing kept and addresses found, does not say that there is none, and keeps its way to add one", () => {
    const html = addresses("fr", record(), true, [VERCEL]);
    expect(html).toMatch(/^<div class="pav" data-pav="some">/);
    expect(html).not.toContain("Aucune adresse");
    expect(html).toContain(">Ajouter une adresse</button>");
  });

  test("read alone, gives no way to change them, nor to change the ones the folder declares", () => {
    const html = addresses("fr", record([PRODUCTION]), false, [VERCEL]);
    expect(html).toContain(">Production</button>");
    expect(html).toContain('data-pav-found="https://demo.vercel.app"');
    expect(html).not.toContain("Retirer");
    expect(html).not.toContain("Ajouter une adresse");
    expect(html).not.toContain("pav-actions");
  });

  test("says the ones found in English too", () => {
    const html = addresses("en", record(), true, [STAGING_FOUND, { url: "https://demo.github.io/site", label: "pages", source: ".github/workflows/deploy.yml" }]);
    expect(html).toMatch(/<span class="nod-dest-kind">Staging<\/span>staging\.demo\.example\.com/);
    expect(html).toContain('title="Read from .env.staging">.env.staging</span>');
    expect(html).toMatch(/<span class="nod-dest-kind">GitHub Pages<\/span>demo\.github\.io/);
  });

  test("the page reads once, when it opens, the addresses the folder of its project declares", async () => {
    const asked = answerDaemon(() => ({ listenings: { servers: {}, found: { p1: [VERCEL], other: [STAGING_FOUND] } } }));
    const Probe: React.FC<{ id: string }> = ({ id }) => createElement("p", { className: "probe" }, useProjectFoundAddresses(id, true).map((address) => address.url).join(" "));
    const { host, root } = await mount(createElement(Probe, { id: "p1" }));
    try {
      await sleep(60);
      expect(host.querySelector(".probe")?.textContent).toBe("https://demo.vercel.app");
      // The list of the projects is read again every few seconds: the page of one project reads once.
      expect(asked.filter((call) => call.path === "/api/projects/servers")).toHaveLength(1);
    } finally {
      await unmount(root);
    }
  });

  test("says that none is kept, and keeps its way to add the first one", () => {
    const html = addresses("fr", record(), true);
    expect(html).toMatch(/^<div class="pav" data-pav="none"><span class="pav-label">Adresses<\/span><span class="pav-note">Aucune adresse pour l'instant<\/span>/);
    expect(html).toContain(">Ajouter une adresse</button>");
    expect(html).not.toContain("Retirer");
  });

  test("read alone, gives no way to change them", () => {
    const html = addresses("fr", record([PRODUCTION]), false);
    expect(html).toContain(">Production</button>");
    expect(html).not.toContain("Retirer");
    expect(html).not.toContain("Ajouter une adresse");
    expect(html).not.toContain("pav-actions");
  });

  test("says it in English too", () => {
    const html = addresses("en", record([PRODUCTION]), true);
    expect(html).toContain('<span class="pav-label">Addresses</span>');
    expect(html).toMatch(/title="Open https:\/\/demo\.example\.com in the browser">Production<\/button>/);
    expect(html).toContain('title="Remove the address Production">Remove</button>');
    expect(html).toContain(">Add an address</button>");
  });

  test("refuses in its own words a name missing or too long, an address a browser would not open, and a ninth one", () => {
    const name = "Donne un nom de 40 caractères au plus à cette adresse.";
    const address = "L'adresse doit commencer par http:// ou https://.";
    expect(addressRefusal("fr", [], "  ", "https://demo.example.com")).toBe(name);
    expect(addressRefusal("fr", [], "x".repeat(41), "https://demo.example.com")).toBe(name);
    expect(addressRefusal("fr", [], "Production", "demo.example.com")).toBe(address);
    expect(addressRefusal("fr", [], "Production", "javascript:alert(1)")).toBe(address);
    expect(addressRefusal("fr", [], "Production", "")).toBe(address);
    const eight = Array.from({ length: 8 }, (_, index) => ({ id: `l${index}`, label: `Adresse ${index + 1}`, url: `https://a${index}.example.com` }));
    expect(addressRefusal("fr", eight, "Production", "https://demo.example.com")).toBe(
      "Un projet garde huit adresses au plus. Retire-en une avant d'en ajouter une autre.",
    );
    expect(addressRefusal("en", eight, "Production", "https://demo.example.com")).toBe("A project keeps eight addresses at most. Remove one before adding another.");
    expect(addressRefusal("fr", eight.slice(0, 7), "Production", "https://demo.example.com")).toBeNull();
    expect(addressRefusal("en", [], "Production", "https://demo.example.com")).toBeNull();
  });

  test("says a refusal of the daemon that names a key in its own words, and any other by its reason", () => {
    expect(addressSaveError("fr", new Error("address 2 gives away a key"))).toBe("Cette adresse donne une clé : elle n'est pas gardée.");
    expect(addressSaveError("en", new Error("address 2 gives away a key"))).toBe("This address gives away a key: it is not kept.");
    expect(addressSaveError("fr", new Error("HTTP 500"))).toBe("L'adresse n'a pas pu être gardée : HTTP 500");
    expect(addressSaveError("en", "boom")).toBe("The address could not be kept: boom");
  });

  test("keeps an address: the request carries it, the page draws the project the daemon answered", async () => {
    const kept: ProjectLink = { id: "l9", label: "Production", url: "https://demo.example.com" };
    const asked = answerDaemon(() => ({ project: record([kept]) }));
    const shown: ProjectRecord[] = [];
    const onProject = (next: ProjectRecord) => shown.push(next);
    const { host, root } = await mount(createElement(ProjectAddresses, { lang: "fr", project: record(), onProject }));
    try {
      buttonOf(host, "Ajouter une adresse").click();
      await sleep(30);
      const fields = Array.from(host.querySelectorAll("input"));
      expect(fields.map((field) => field.getAttribute("aria-label"))).toEqual(["Nom", "Adresse"]);
      // Nothing can be sent while a field is empty.
      expect(buttonOf(host, "Ajouter").disabled).toBe(true);
      await type(fields[0]!, "Production");
      await type(fields[1]!, " https://demo.example.com ");
      expect(buttonOf(host, "Ajouter").disabled).toBe(false);
      host.querySelector("form")!.dispatchEvent(new win.Event("submit", { bubbles: true, cancelable: true }));
      await sleep(60);
      // The spaces around the address are not part of it.
      expect(asked).toEqual([
        { path: "/api/projects/p1", method: "PATCH", body: { links: [{ id: "", label: "Production", url: "https://demo.example.com" }] } },
      ]);
      expect(shown).toEqual([record([kept])]);
      expect(host.querySelector('[role="status"]')?.textContent).toBe("Adresse gardée.");
      expect(host.querySelector("form")).toBeNull();
      // The page gives the project answered back, and the address kept stands on the line.
      await drawAgain(root, createElement(ProjectAddresses, { lang: "fr", project: shown[0]!, onProject }));
      expect(host.querySelector("[data-pav-open]")?.getAttribute("data-pav-open")).toBe("l9");
    } finally {
      globalThis.fetch = originalFetch;
      await unmount(root);
    }
  });

  test("refuses in the console what it would refuse, and sends nothing", async () => {
    const asked = answerDaemon(() => ({ project: record() }));
    const { host, root } = await mount(createElement(ProjectAddresses, { lang: "fr", project: record(), onProject: () => undefined }));
    try {
      buttonOf(host, "Ajouter une adresse").click();
      await sleep(30);
      const fields = Array.from(host.querySelectorAll("input"));
      await type(fields[0]!, "Production");
      await type(fields[1]!, "ftp://demo.example.com");
      host.querySelector("form")!.dispatchEvent(new win.Event("submit", { bubbles: true, cancelable: true }));
      await sleep(60);
      expect(asked).toEqual([]);
      expect(host.querySelector('[role="alert"]')?.textContent).toBe("L'adresse doit commencer par http:// ou https://.");
      // The form stays open with what was typed: the address is corrected, not written again.
      expect(host.querySelectorAll("input")[0]?.value).toBe("Production");
      expect(host.querySelector("form")).not.toBeNull();
    } finally {
      globalThis.fetch = originalFetch;
      await unmount(root);
    }
  });

  test("says in its own words an address the daemon refuses because it gives away a key", async () => {
    const asked = answerDaemon(() => ({ error: "address 1 gives away a key" }), 400);
    const { host, root } = await mount(createElement(ProjectAddresses, { lang: "fr", project: record(), onProject: () => undefined }));
    try {
      buttonOf(host, "Ajouter une adresse").click();
      await sleep(30);
      const fields = Array.from(host.querySelectorAll("input"));
      await type(fields[0]!, "Production");
      await type(fields[1]!, "https://demo.example.com/?token=sk-abcdefghijklmnopqrstuvwxyz0123456789");
      host.querySelector("form")!.dispatchEvent(new win.Event("submit", { bubbles: true, cancelable: true }));
      await sleep(60);
      expect(asked).toHaveLength(1);
      expect(host.querySelector('[role="alert"]')?.textContent).toBe("Cette adresse donne une clé : elle n'est pas gardée.");
    } finally {
      globalThis.fetch = originalFetch;
      await unmount(root);
    }
  });

  test("removes the one asked for, and keeps the others", async () => {
    const asked = answerDaemon(() => ({ project: record([PRODUCTION]) }));
    const shown: ProjectRecord[] = [];
    const { host, root } = await mount(
      createElement(ProjectAddresses, {
        lang: "fr",
        project: record([PRODUCTION, STAGING]),
        onProject: (next) => shown.push(next),
      }),
    );
    try {
      const remove = host.querySelector<HTMLButtonElement>('[data-pav-remove="l2"]');
      expect(remove?.textContent).toBe("Retirer");
      remove!.click();
      await sleep(60);
      expect(asked).toEqual([{ path: "/api/projects/p1", method: "PATCH", body: { links: [PRODUCTION] } }]);
      expect(shown).toEqual([record([PRODUCTION])]);
      expect(host.querySelector('[role="status"]')?.textContent).toBe("Adresse retirée.");
    } finally {
      globalThis.fetch = originalFetch;
      await unmount(root);
    }
  });
});
