import { open, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  PROJECT_ADDRESS_LABEL_IDS,
  PROJECT_FOUND_ADDRESSES_MAX,
  PROJECT_LINK_URL_MAX,
  type ProjectAddressLabelId,
  type ProjectFoundAddress,
  type ProjectRecord,
  sameAddress,
} from "@thinnytt/shared";
import { givesAwayKey } from "./project-knowledge";

/**
 * The addresses a project declares in its folder: its production, a staging, the default address of
 * its platform. They are read where an owner writes them, in the files of environment (a few keys
 * that name a site, never one that names a service), in the files of configuration of the static
 * site generators, in a `CNAME`, in the file that links a folder to Vercel, and in the remote of
 * Heroku. Nothing else is read of those files: a file of environment holds keys, and none of them
 * leaves this service.
 *
 * An address written in a file is shown as it is read. An address built from the name of a project
 * on a platform (`<name>.vercel.app`) is a guess: it is shown only once the platform answers for
 * it. A written address is never asked for: the daemon contacts a platform for its own names alone.
 */

/** What a file of the folder declares, before a platform is asked anything. */
export interface AddressCandidate {
  url: string;
  label: ProjectAddressLabelId;
  source: string;
  /** The platform whose default address it is. Null for an address written in a file. */
  platform: string | null;
}

/** A name of this machine, or one a documentation writes as a model: never a production. */
const LOCAL_HOST = /^(?:localhost|.*\.localhost|.*\.local|.*\.internal|.*\.test|.*\.invalid)$/;
const MODEL_HOST = /^(?:(?:.*\.)?example\.(?:com|org|net|io)|.*\.example)$/;
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
/** The word of a service in the path of an address: a hook, an API, a token. */
const SERVICE_WORD = /webhook|callback|token|secret|api[-_]?key|apikey|signature/i;
/** A path of an API: its first names, alone. */
const API_PATH = /^\/(?:api|rest|graphql|gql|ws|hooks?|webhooks?|v\d+)(?:\/|$)/i;

/**
 * The address of a site as a file writes it, or null when it is not one: a bare host (the scheme is
 * added), an address of this machine or of a model, one with credentials or a query, one that gives
 * a key away, or the address of one of its services.
 */
export function siteAddress(raw: string): string | null {
  let text = raw.trim();
  if (text.length === 0 || text.length > PROJECT_LINK_URL_MAX) return null;
  const quoted = text.match(/^(?:"([^"]*)"|'([^']*)')\s*(?:#.*)?$/);
  if (quoted) text = quoted[1] ?? quoted[2] ?? "";
  else text = text.split(/\s+#/)[0]!.trim();
  // A reference to another variable, a placeholder in brackets, a list, a path of a file.
  if (text === "" || /[\s${}<>\\]/.test(text) || (text.startsWith("/") && !text.startsWith("//"))) return null;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : "https://" + text);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host.includes(".") || !/^[a-z0-9.-]+$/.test(host) || IPV4.test(host)) return null;
  if (LOCAL_HOST.test(host) || MODEL_HOST.test(host)) return null;
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") return null;
  const path = url.pathname.replace(/\/+$/, "");
  const segments = path === "" ? [] : path.slice(1).split("/");
  if (segments.length > 2 || API_PATH.test(path)) return null;
  for (const segment of segments) {
    // A long run without a word in it is an identifier, not a page someone named.
    if (segment.length > 24 || SERVICE_WORD.test(segment) || (/^[A-Za-z0-9_-]{16,}$/.test(segment) && !/[a-z]{4,}/i.test(segment))) return null;
  }
  if (givesAwayKey(text)) return null;
  url.hostname = host;
  return path === "" ? url.origin : url.protocol + "//" + url.host + path;
}

/** What a framework writes before the name of a variable its browser reads. */
const KEY_PREFIX = /^(?:NEXT_PUBLIC_|PUBLIC_|VITE_|REACT_APP_|EXPO_PUBLIC_|NUXT_PUBLIC_|NUXT_ENV_|GATSBY_)/;

/** The keys that name a site, by what they name. Any other key names a service, a base, a hook. */
const SITE_KEYS: Readonly<Record<string, ProjectAddressLabelId>> = {
  PRODUCTION_URL: "production",
  PROD_URL: "production",
  VERCEL_PROJECT_PRODUCTION_URL: "production",
  STAGING_URL: "staging",
  STAGE_URL: "staging",
  PREVIEW_URL: "preview",
  SITE_URL: "site",
  APP_URL: "site",
  BASE_URL: "site",
  WEB_URL: "site",
  WEBSITE_URL: "site",
  WEB_ADDRESS: "site",
  FRONTEND_URL: "site",
  FRONT_END_URL: "site",
  CLIENT_URL: "site",
  PUBLIC_URL: "site",
  CANONICAL_URL: "site",
  HOME_URL: "site",
  HOMEPAGE: "site",
  DEPLOY_URL: "site",
  LIVE_URL: "site",
  ORIGIN: "site",
  APP_ORIGIN: "site",
  SITE_ORIGIN: "site",
  SITE: "site",
  URL: "site",
  VERCEL_URL: "vercel",
};

/** What a key names when it names a site, or null when it names anything else. */
export function siteAddressKey(key: string): ProjectAddressLabelId | null {
  return SITE_KEYS[key.toUpperCase().replace(KEY_PREFIX, "")] ?? null;
}

/** A file of environment at the root of a folder: `.env`, `.env.production.local`, `.env.example`. */
const ENV_FILE = /^\.env(?:\.[a-z0-9-]+)*$/i;

/** The lines `KEY=value` of a file of environment, or of the environment of a Compose service. */
function envDeclarations(body: string): Array<{ key: string; value: string }> {
  const declarations: Array<{ key: string; value: string }> = [];
  for (const line of body.split("\n")) {
    const match = line.match(/^\s*(?:-\s+)?(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (match) declarations.push({ key: match[1]!, value: match[2]!.trim() });
  }
  return declarations;
}

interface Declaration {
  url: string | null;
  label: ProjectAddressLabelId;
  source: string;
}

/** The value of a key of a JSON text, written with or without comments. Null when it is not written. */
function jsonValue(body: string, key: string): string | null {
  return body.match(new RegExp("\"" + key + "\"\\s*:\\s*\"([^\"]*)\""))?.[1] ?? null;
}

/** Each pair of a JSON text whose key names a site: what a Worker or a project of Vercel gives its build. */
function jsonDeclarations(body: string, file: string): Declaration[] {
  const declarations: Declaration[] = [];
  for (const [, key, value] of body.matchAll(/"([A-Za-z0-9_]+)"\s*:\s*"([^"]*)"/g)) {
    const label = siteAddressKey(key ?? "");
    if (label) declarations.push({ url: siteAddress(value ?? ""), label, source: file });
  }
  // The form of `vercel.json`: a key and its value, said apart.
  for (const [, key, value] of body.matchAll(/"key"\s*:\s*"([A-Za-z0-9_]+)"\s*,\s*"value"\s*:\s*"([^"]*)"/g)) {
    const label = siteAddressKey(key ?? "");
    if (label) declarations.push({ url: siteAddress(value ?? ""), label, source: file });
  }
  return declarations;
}

/** Each pair of a TOML text whose key names a site. */
function tomlDeclarations(body: string, file: string): Declaration[] {
  const declarations: Declaration[] = [];
  for (const [, key, value] of body.matchAll(/^\s*([A-Za-z0-9_]+)\s*=\s*"([^"]*)"/gm)) {
    const label = siteAddressKey(key ?? "");
    if (label) declarations.push({ url: siteAddress(value ?? ""), label, source: file });
  }
  return declarations;
}

/** The value given to a key by a line of YAML, without its quotes. */
const yamlValue = (body: string, key: string): string | null => body.match(new RegExp("^\\s*" + key + "\\s*:\\s*[\"']?([^\"'\\s#]+)", "m"))?.[1] ?? null;

/** The value given to a key by a line of TOML. */
const tomlValue = (body: string, key: string): string | null => body.match(new RegExp("^\\s*" + key + "\\s*=\\s*[\"']([^\"']+)[\"']", "m"))?.[1] ?? null;

/** The value given to a key in a file of JavaScript or of TypeScript, by a string alone. */
const scriptValue = (body: string, key: string): string | null => body.match(new RegExp("\\b" + key + "\\s*:\\s*[\"']([^\"']+)[\"']"))?.[1] ?? null;

/** A domain as a proxy names it: `app.acme.dev`, without a scheme, a port or a wildcard. */
function domainOnly(text: string | undefined): string | null {
  const value = (text ?? "").trim().toLowerCase();
  return /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(value) ? value : null;
}

/** The hosts of the rules of Traefik or of nginx-proxy in a Compose file, with the site address its services declare. */
function composeDeclarations(body: string, file: string): Declaration[] {
  const declarations: Declaration[] = [];
  for (const match of body.matchAll(/Host\(\s*`([^`]+)`\s*\)/g)) {
    const host = (match[1] ?? "").split(/\|\||&&/).map(domainOnly).find((part) => part !== null) ?? null;
    declarations.push({ url: siteAddress(host ?? ""), label: "site", source: file });
  }
  const proxy = domainOnly(body.match(/\bVIRTUAL_HOST[=:\s]+["']?([a-z0-9.-]+)/i)?.[1]);
  if (proxy) declarations.push({ url: siteAddress(proxy), label: "site", source: file });
  for (const { key, value } of envDeclarations(body)) {
    const label = siteAddressKey(key);
    if (label) declarations.push({ url: siteAddress(value), label, source: file });
  }
  return declarations;
}

/** The files that declare an address at the root of a folder, and what each declares. */
const CONFIG_FILES: ReadonlyArray<{ names: RegExp; declares: (body: string, file: string) => Declaration[] }> = [
  {
    names: /^(?:public\/|docs\/|build\/|\.vuepress\/public\/)?CNAME$/,
    declares: (body, file) => [{ url: siteAddress(body.split("\n")[0] ?? ""), label: "site", source: file }],
  },
  { names: /^astro\.config\.(?:mjs|cjs|js|ts)$/, declares: (body, file) => [{ url: siteAddress(scriptValue(body, "site") ?? ""), label: "site", source: file }] },
  { names: /^docusaurus\.config\.(?:mjs|cjs|js|ts)$/, declares: (body, file) => [{ url: siteAddress(scriptValue(body, "url") ?? ""), label: "site", source: file }] },
  { names: /^mkdocs\.ya?ml$/, declares: (body, file) => [{ url: siteAddress(yamlValue(body, "site_url") ?? ""), label: "site", source: file }] },
  { names: /^_config\.ya?ml$/, declares: (body, file) => [{ url: siteAddress(yamlValue(body, "url") ?? ""), label: "site", source: file }] },
  { names: /^(?:config|hugo)\.toml$/, declares: (body, file) => [{ url: siteAddress(tomlValue(body, "baseURL") ?? ""), label: "site", source: file }] },
  { names: /^(?:config|hugo)\.ya?ml$/, declares: (body, file) => [{ url: siteAddress(yamlValue(body, "baseURL") ?? ""), label: "site", source: file }] },
  {
    names: /^next\.config\.(?:mjs|cjs|js|ts)$/,
    declares: (body, file) => [{ url: siteAddress(body.match(/metadataBase\s*:\s*new URL\(\s*["']([^"']+)["']/)?.[1] ?? ""), label: "site", source: file }],
  },
  { names: /^package\.json$/, declares: (body, file) => [{ url: siteAddress(jsonValue(body, "homepage") ?? ""), label: "site", source: file }] },
  {
    names: /^wrangler\.jsonc?$/,
    declares: (body, file) => [
      ...jsonDeclarations(body, file),
      // A route on a domain of its own: the pattern is the domain alone, without a wildcard nor a path.
      { url: siteAddress(body.match(/"pattern"\s*:\s*"([a-z0-9][a-z0-9.-]*\.[a-z]{2,})"/)?.[1] ?? ""), label: "site", source: file },
    ],
  },
  { names: /^wrangler\.toml$/, declares: tomlDeclarations },
  { names: /^vercel\.json$/, declares: jsonDeclarations },
  { names: /^(?:docker-)?compose\.ya?ml$/, declares: composeDeclarations },
];

/** A file inside a folder of the root, read when its folder is there. */
const NESTED_FILES: ReadonlyArray<readonly [string, string]> = [
  [".vercel", "project.json"],
  [".git", "config"],
  ["public", "CNAME"],
  ["docs", "CNAME"],
  ["build", "CNAME"],
];

/** Where a file is read: the files of production first, the examples last. */
function readRank(name: string): number {
  if (!ENV_FILE.test(name)) return 3;
  if (/example|sample|template/.test(name)) return 2;
  return /prod/.test(name) ? 0 : 1;
}

/**
 * The files of a folder that may declare an address, from what sits at its root. The files of
 * production are read before the others, the examples last: when two files give the same address,
 * the one read first says where it comes from.
 */
/** The files at the root of a folder that name a project on its platform. */
const PLATFORM_FILES: readonly string[] = ["firebase.json", "fly.toml"];

export function addressFiles(entries: readonly string[]): string[] {
  const names = entries.filter((entry) => ENV_FILE.test(entry) || PLATFORM_FILES.includes(entry) || CONFIG_FILES.some(({ names }) => names.test(entry)));
  for (const [folder, file] of NESTED_FILES) {
    if (entries.includes(folder)) names.push(folder + "/" + file);
  }
  return names.sort((a, b) => readRank(a) - readRank(b));
}

/** A repository of GitHub, as the remote of a folder names it. Null without one. */
export function githubRepository(gitConfig: string): { owner: string; repo: string } | null {
  for (const match of gitConfig.matchAll(/^\s*url\s*=\s*(.+)$/gm)) {
    const found = (match[1] ?? "").trim().match(/^(?:git@github\.com:|https:\/\/github\.com\/)([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/);
    if (found) return { owner: found[1]!, repo: found[2]! };
  }
  return null;
}

/** An app of Heroku, as the remote of a folder names it. Null without one. */
function herokuApp(gitConfig: string): string | null {
  for (const match of gitConfig.matchAll(/^\s*url\s*=\s*(.+)$/gm)) {
    const found = (match[1] ?? "").trim().match(/^(?:git@heroku\.com:|https:\/\/git\.heroku\.com\/)([a-z0-9-]+)(?:\.git)?\/?$/);
    if (found) return found[1]!;
  }
  return null;
}

/** True of a workflow that deploys the pages of a repository of GitHub. */
const PAGES_DEPLOY = /actions\/deploy-pages|actions\/upload-pages-artifact|peaceiris\/actions-gh-pages|JamesIves\/github-pages-deploy-action/;

/** A name a platform gives to a project: small letters, digits and dashes, and short. */
const PLATFORM_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;

/**
 * What the files of a folder declare, from what they hold: at most `PROJECT_FOUND_ADDRESSES_MAX`
 * addresses, without a double, the production first. A file of workflows is read only beside the
 * remote of its folder, which names the repository whose pages it deploys.
 */
export function findAddressCandidates(files: Readonly<Record<string, string>>): AddressCandidate[] {
  const candidates: AddressCandidate[] = [];
  const add = (declaration: Declaration, platform: string | null = null) => {
    if (declaration.url === null) return;
    if (candidates.some((known) => sameAddress(known.url, declaration.url as string))) return;
    candidates.push({ url: declaration.url, label: declaration.label, source: declaration.source, platform });
  };
  for (const [file, body] of Object.entries(files)) {
    if (ENV_FILE.test(file)) {
      for (const { key, value } of envDeclarations(body)) {
        const label = siteAddressKey(key);
        if (label) add({ url: siteAddress(value), label, source: file });
      }
    } else if (file === ".vercel/project.json") {
      const name = jsonValue(body, "projectName");
      if (name && PLATFORM_NAME.test(name)) add({ url: siteAddress("https://" + name + ".vercel.app"), label: "vercel", source: file }, "vercel");
    } else if (file === "firebase.json") {
      const site = jsonValue(body, "site");
      if (/"hosting"/.test(body) && site && PLATFORM_NAME.test(site)) add({ url: siteAddress("https://" + site + ".web.app"), label: "firebase", source: file }, "firebase");
    } else if (file === "fly.toml") {
      const app = tomlValue(body, "app");
      if (app && PLATFORM_NAME.test(app)) add({ url: siteAddress("https://" + app + ".fly.dev"), label: "fly", source: file }, "fly");
    } else if (file === ".git/config") {
      const app = herokuApp(body);
      if (app) add({ url: siteAddress("https://" + app + ".herokuapp.com"), label: "heroku", source: file }, "heroku");
    } else if (file.startsWith(".github/workflows/")) {
      if (!PAGES_DEPLOY.test(body)) continue;
      const repository = githubRepository(files[".git/config"] ?? "");
      if (!repository) continue;
      const userSite = repository.repo === repository.owner + ".github.io";
      add({ url: siteAddress("https://" + repository.owner + ".github.io" + (userSite ? "" : "/" + repository.repo)), label: "pages", source: file }, "pages");
    } else {
      for (const { names, declares } of CONFIG_FILES) {
        if (names.test(file)) for (const declaration of declares(body, file)) add(declaration);
      }
    }
  }
  const rank = (label: ProjectAddressLabelId) => PROJECT_ADDRESS_LABEL_IDS.indexOf(label);
  return candidates.sort((a, b) => rank(a.label) - rank(b.label)).slice(0, PROJECT_FOUND_ADDRESSES_MAX);
}

/** The platform a host is served by: its two last names (`vercel.app`, `github.io`). */
const platformOf = (url: string): string => new URL(url).hostname.toLowerCase().split(".").slice(-2).join(".");

/** How long a guess waits for its platform. */
const ANSWER_TIMEOUT_MS = 5000;

/**
 * Asks a platform for the default address of a project. Null when it answers that nothing is
 * served there, when it fails, or when it keeps silent. An address the platform sends its own to is
 * followed on that platform alone: nowhere else is asked.
 */
export async function askPlatform(url: string): Promise<string | null> {
  try {
    const response = await fetch(url, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS) });
    if (response.status === 404 || response.status === 410 || response.status >= 500) return null;
    const location = response.headers.get("location");
    if (location && response.status >= 300 && response.status < 400) {
      const next = siteAddress(location);
      if (next && platformOf(next) === platformOf(url)) return next;
    }
    return url;
  } catch {
    return null;
  }
}

/** A file is not read past this size: a file of environment or of configuration never comes near it. */
const FILE_MAX = 256 * 1024;

/** How long the addresses of a folder are kept before they are read again. */
const FOUND_TTL_MS = 60_000;
/** How long the answer of a platform is kept when it serves, and when it does not. */
const ANSWERED_TTL_MS = 10 * 60_000;

async function listFolder(path: string): Promise<string[]> {
  return readdir(path);
}

async function readSmallFile(path: string): Promise<string | null> {
  const handle = await open(path, "r");
  try {
    if ((await handle.stat()).size > FILE_MAX) return null;
    return await readFile(handle, "utf8");
  } finally {
    await handle.close();
  }
}

export interface ProjectFoundAddressesOptions {
  /** What sits in a folder. A folder that is gone raises, and reads as empty. */
  listFolder?: (path: string) => Promise<string[]>;
  /** A file, or null when it is none or too large. */
  readFile?: (path: string) => Promise<string | null>;
  /** Asks a platform for the default address of a project. */
  answers?: (url: string) => Promise<string | null>;
  /** The clock of the service. */
  now?: () => Date;
  /** How long the addresses of a folder are kept. */
  ttlMs?: number;
  /** How long the answer of a platform is kept when it serves. A platform that serves nothing is asked again at each reading. */
  answerTtlMs?: number;
}

/**
 * The addresses each project declares in its folder, read in one round for their list and kept a
 * minute: the list of the projects reads them every few seconds, and a folder changes rarely. A
 * project whose folder is gone declares nothing.
 */
export class ProjectFoundAddresses {
  private readonly kept = new Map<string, { path: string; at: number; value: ProjectFoundAddress[] }>();
  /** The reading that runs for a project, shared by every reader that asks while it runs. */
  private readonly inflight = new Map<string, Promise<ProjectFoundAddress[]>>();
  private readonly answered = new Map<string, { at: number; value: string | null }>();
  private readonly listFolder: (path: string) => Promise<string[]>;
  private readonly readFile: (path: string) => Promise<string | null>;
  private readonly answers: (url: string) => Promise<string | null>;
  private readonly now: () => Date;
  private readonly ttlMs: number;
  private readonly answerTtlMs: number;

  public constructor(options: ProjectFoundAddressesOptions = {}) {
    this.listFolder = options.listFolder ?? listFolder;
    this.readFile = options.readFile ?? readSmallFile;
    this.answers = options.answers ?? askPlatform;
    this.now = options.now ?? (() => new Date());
    this.ttlMs = options.ttlMs ?? FOUND_TTL_MS;
    this.answerTtlMs = options.answerTtlMs ?? ANSWERED_TTL_MS;
  }

  /** By id of the project: those that declare an address, each with its own. A project that declares none is not there. */
  public async found(projects: readonly ProjectRecord[]): Promise<Record<string, ProjectFoundAddress[]>> {
    const found: Record<string, ProjectFoundAddress[]> = {};
    await Promise.all(
      projects.map(async (project) => {
        const value = await this.of(project);
        if (value.length > 0) found[project.id] = value;
      }),
    );
    return found;
  }

  /** The addresses of one project: what was kept for its folder, or a new reading shared by every reader that asks while it runs. */
  private of(project: ProjectRecord): Promise<ProjectFoundAddress[]> {
    const kept = this.kept.get(project.id);
    if (kept && kept.path === project.path && this.now().getTime() - kept.at < this.ttlMs) return Promise.resolve(kept.value);
    const running = this.inflight.get(project.id);
    if (running) return running;
    const reading = this.read(project).finally(() => {
      if (this.inflight.get(project.id) === reading) this.inflight.delete(project.id);
    });
    this.inflight.set(project.id, reading);
    return reading;
  }

  private async read(project: ProjectRecord): Promise<ProjectFoundAddress[]> {
    let value: ProjectFoundAddress[] = [];
    try {
      value = await this.readFolder(project.path);
    } catch {
      // A folder that is gone, or that cannot be read, declares nothing.
    }
    this.kept.set(project.id, { path: project.path, at: this.now().getTime(), value });
    return value;
  }

  /** What the files of a folder declare, with each guess asked of its platform. */
  private async readFolder(path: string): Promise<ProjectFoundAddress[]> {
    const entries = await this.listFolder(path);
    const names = addressFiles(entries);
    // The workflows are read only for a repository: they name the pages of theirs.
    if (entries.includes(".github")) {
      for (const name of await this.listFolder(join(path, ".github/workflows"))) {
        if (/\.ya?ml$/.test(name)) names.push(".github/workflows/" + name);
      }
    }
    // Read as they come, set in the order they were named: the first file to declare an address is the one that says where it comes from.
    const bodies = await Promise.all(names.map((name) => this.fileOf(join(path, name))));
    const files: Record<string, string> = {};
    names.forEach((name, index) => {
      const body = bodies[index];
      if (body !== null && body !== undefined) files[name] = body;
    });
    const found: ProjectFoundAddress[] = [];
    for (const candidate of findAddressCandidates(files)) {
      const url = candidate.platform === null ? candidate.url : await this.verified(candidate.url);
      if (url !== null) found.push({ url, label: candidate.label, source: candidate.source });
    }
    return found;
  }

  private async fileOf(path: string): Promise<string | null> {
    try {
      return await this.readFile(path);
    } catch {
      // None of the files read here has to be there.
      return null;
    }
  }

  /** What a platform answered for an address, kept a while: an address it serves stays, one it does not is asked again at the next reading. */
  private async verified(url: string): Promise<string | null> {
    const known = this.answered.get(url);
    if (known && known.value !== null && this.now().getTime() - known.at < this.answerTtlMs) return known.value;
    const value = await this.answers(url);
    this.answered.set(url, { at: this.now().getTime(), value });
    return value;
  }
}
