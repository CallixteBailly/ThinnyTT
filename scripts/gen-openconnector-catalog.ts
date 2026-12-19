import { readFileSync, writeFileSync } from "node:fs";

/**
 * Writes the list of the services of OpenConnector that travels in the app, so that the settings
 * show it and search it before any token is in place. Two files go in, both read off a runtime of
 * OpenConnector on the loopback of the machine that runs this script: the answer of
 * `GET /v1/providers`, and the titles of the actions of each service (`GET /v1/actions?service=...`
 * reduced to [id, description, nature] for each). One file comes out, compact, with the version it
 * was read from and the notice of its licence.
 * Usage, from the root of the repository:
 *   bun scripts/gen-openconnector-catalog.ts <providers.json> <action-titles.json> <version> <output.json>
 */
const [providersFile, titlesFile, version, outputFile] = process.argv.slice(2);
if (!providersFile || !titlesFile || !version || !outputFile) {
  console.error("usage: bun scripts/gen-openconnector-catalog.ts <providers.json> <action-titles.json> <version> <output.json>");
  process.exit(1);
}

/** A service as the runtime names it: lower case letters, digits, "_" and "-". */
const SERVICE = /^[a-z0-9_-]{1,100}$/;
/** An action as the runtime names it: a service, a dot, then a name without a slash or a space. */
const ACTION = /^[a-z0-9_-]{1,100}\.[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/;
/** The four ways a service connects, as the catalog names them. */
const AUTH_TYPES = ["no_auth", "api_key", "custom_credential", "oauth2"];
/** What an action does, as the catalog says it; empty when it says nothing. */
const NATURES = ["read", "write", "destructive"];
/** Longest description kept: a search reads the first words, and the interface shows a line. */
const DESCRIPTION_MAX_CHARS = 240;
const NOTICE =
  "Catalog of OpenConnector {version} (https://github.com/oomol-lab/open-connector), under the OpenConnector " +
  "License, a modified Apache License 2.0; Copyright 2026 OOMOL. The names and marks of the providers remain " +
  "the property of their owners: they are listed for identification and interoperability only.";

type ServiceRow = [string, string, string | null, string[], string, string[], number, [number, number, number]];
type Title = [string, string, string];

/** Text on one line, cut to its length. An em dash becomes a simple dash: the interface never shows one. */
function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").replace(/\u2014/g, "-").trim().slice(0, max) : "";
}

/** A home page, only when it is an http or https address: nothing else is shown as a link. */
function homepage(value: unknown): string | null {
  const url = text(value, 300);
  return /^https?:\/\/[^\s<>"]+$/.test(url) ? url : null;
}

const providers = JSON.parse(readFileSync(providersFile, "utf8")) as { data?: unknown };
const rows = Array.isArray(providers.data) ? (providers.data as Record<string, unknown>[]) : [];
const titles = JSON.parse(readFileSync(titlesFile, "utf8")) as unknown;
const titleRows: Array<[unknown, unknown]> = Array.isArray(titles) ? (titles as Array<[unknown, unknown]>) : [];

// One row per service.
const perService = new Map<string, Record<string, unknown>>();
for (const row of rows) {
  const service = text(row.service, 100);
  if (!SERVICE.test(service)) throw new Error(`a service is not named as the runtime names it: ${service || "(empty)"}`);
  if (perService.has(service)) throw new Error(`a service is listed twice: ${service}`);
  perService.set(service, row);
}

const actions = new Map<string, Title[]>();
for (const [serviceText, list] of titleRows) {
  const service = text(serviceText, 100);
  if (!perService.has(service)) continue;
  const kept: Title[] = [];
  for (const item of Array.isArray(list) ? list : []) {
    const [id, description, natureText] = Array.isArray(item) ? item : [];
    const actionId = text(id, 240);
    // An action belongs to its service: its id starts with the name of the service and a dot.
    if (!actionId.startsWith(`${service}.`) || !ACTION.test(actionId)) continue;
    const nature = NATURES.includes(String(natureText)) ? String(natureText) : "";
    kept.push([actionId, text(description, DESCRIPTION_MAX_CHARS), nature]);
  }
  kept.sort((a, b) => a[0].localeCompare(b[0]));
  actions.set(service, kept);
}

const services: ServiceRow[] = [];
const scenarios = new Set<string>();
for (const service of [...perService.keys()].sort((a, b) => a.localeCompare(b))) {
  const row = perService.get(service)!;
  const categories: string[] = [];
  for (const category of Array.isArray(row.categories) ? row.categories.slice(0, 12) : []) {
    const named = (typeof category === "object" && category !== null ? category : {}) as { displayName?: unknown; id?: unknown };
    const label = text(named.displayName, 60) || text(typeof category === "string" ? category : named.id, 60);
    if (label && !categories.includes(label)) categories.push(label);
  }
  const scenario = text(row.scenario, 40) || "other";
  scenarios.add(scenario);
  const authTypes = (Array.isArray(row.authTypes) ? row.authTypes : [])
    .map((type) => text(type, 40))
    .filter((type) => AUTH_TYPES.includes(type))
    .filter((type, index, all) => all.indexOf(type) === index);
  const titlesOfService = actions.get(service) ?? [];
  const counts: [number, number, number] = [0, 0, 0];
  for (const [, , nature] of titlesOfService) {
    if (nature === "read") counts[0] += 1;
    else if (nature === "write") counts[1] += 1;
    else if (nature === "destructive") counts[2] += 1;
  }
  services.push([service, text(row.displayName, 120) || service, homepage(row.homepageUrl), categories, scenario, authTypes, titlesOfService.length, counts]);
}

const actionCount = [...actions.values()].reduce((sum, list) => sum + list.length, 0);
const out = {
  source: { project: "oomol-lab/open-connector", version, generatedAt: new Date().toISOString().slice(0, 10), notice: NOTICE.replace("{version}", version) },
  scenarios: [...scenarios].sort((a, b) => a.localeCompare(b)),
  services,
  actions: [...actions.entries()].sort((a, b) => a[0].localeCompare(b[0])),
};
const json = JSON.stringify(out);
writeFileSync(outputFile, json);
console.log(`${outputFile}: ${services.length} services, ${actionCount} actions, ${(json.length / 1_000_000).toFixed(2)} MB, read from ${version}`);
