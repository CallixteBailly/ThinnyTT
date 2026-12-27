/**
 * The addresses a project is reached at besides its folder: its production, a staging, whatever
 * its owner names. Each one opens in the browser, from the list of the projects and from the page
 * of its project. A web address alone (http or https) is kept: it is the only kind the console
 * opens outside itself, and a project is never handed a script or a file to run.
 */
export interface ProjectLink {
  /** Given by the daemon when the address is kept. Empty on one just read, before it is kept. */
  id: string;
  /** The word its owner reads it by: "Production", "Staging". */
  label: string;
  /** A web address, http or https. */
  url: string;
}

/** Addresses kept on a project, at the most. */
export const PROJECT_LINKS_MAX = 8;
/** Characters of the label of one address, at the most, in code points. */
export const PROJECT_LINK_LABEL_MAX = 40;
/** Characters of an address, at the most. */
export const PROJECT_LINK_URL_MAX = 500;

/** What is wrong with addresses sent for a project. `index` names the address at fault, from one. */
export type ProjectLinksRefusal =
  | { reason: "shape" }
  | { reason: "too_many" }
  | { reason: "label" | "address"; index: number };

export type ProjectLinksReading = { ok: true; links: ProjectLink[] } | ({ ok: false } & ProjectLinksRefusal);

const protocols = new Set(["http:", "https:"]);

/** True of a text a browser opens: http or https, a host, and not longer than what a project keeps. */
export function isWebAddress(text: unknown): boolean {
  if (typeof text !== "string") return false;
  const value = text.trim();
  if (value.length === 0 || value.length > PROJECT_LINK_URL_MAX) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return protocols.has(url.protocol) && url.hostname.length > 0;
}

/** A label as it is kept: trimmed, and short enough. Null when it is not a label. */
function keptLabel(label: unknown): string | null {
  if (typeof label !== "string") return null;
  const value = label.trim();
  if (value.length === 0 || Array.from(value).length > PROJECT_LINK_LABEL_MAX) return null;
  return value;
}

/** The one address of a list, or null when the entry is not one. */
function keptLink(entry: unknown): ProjectLink | null {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const { id, label, url } = entry as Record<string, unknown>;
  const name = keptLabel(label);
  if (name === null || !isWebAddress(url)) return null;
  return { id: typeof id === "string" ? id : "", label: name, url: (url as string).trim() };
}

/**
 * What an owner sends as the addresses of a project: a list of `{ label, url }` (with the id of an
 * address already kept). Nothing sent reads as no address. Anything else is refused as a whole:
 * the daemon writes none of it, and names what was wrong.
 */
export function readProjectLinks(raw: unknown): ProjectLinksReading {
  if (raw === null || raw === undefined) return { ok: true, links: [] };
  if (!Array.isArray(raw)) return { ok: false, reason: "shape" };
  if (raw.length > PROJECT_LINKS_MAX) return { ok: false, reason: "too_many" };
  const links: ProjectLink[] = [];
  for (const [position, entry] of raw.entries()) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return { ok: false, reason: "shape" };
    const { label, url } = entry as Record<string, unknown>;
    const index = position + 1;
    if (keptLabel(label) === null) return { ok: false, reason: "label", index };
    if (!isWebAddress(url)) return { ok: false, reason: "address", index };
    links.push(keptLink(entry)!);
  }
  return { ok: true, links };
}

/**
 * The addresses a project kept, from whatever the base holds: a JSON text or the list itself.
 * An entry that is not a whole address is left out; what reads as nothing is no address.
 */
export function normalizeProjectLinks(raw: unknown): ProjectLink[] {
  let value: unknown = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  const links: ProjectLink[] = [];
  for (const entry of value) {
    const link = keptLink(entry);
    if (link) links.push(link);
    if (links.length === PROJECT_LINKS_MAX) break;
  }
  return links;
}
