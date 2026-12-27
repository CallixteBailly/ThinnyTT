/**
 * The addresses a project declares in its folder, found by the daemon and read alone: a production,
 * a staging, written in a file of environment or of configuration, or the default address of its
 * platform. Nothing of it is kept: each one is read again from the folder, and an address kept on
 * the project (`ProjectLink`) stands in for one found at the same address.
 */
export interface ProjectFoundAddress {
  /** A web address, http or https. */
  url: string;
  /** What the address is: read from the key that declares it, or from the platform that serves it. */
  label: ProjectAddressLabelId;
  /** The file of the folder that declares the address, or that names the project on its platform. */
  source: string;
}

/** The kinds an address found in a folder is read by. */
export type ProjectAddressLabelId = "production" | "staging" | "preview" | "site" | "vercel" | "pages" | "firebase" | "fly" | "heroku";

/** Every kind, from the one worth reading first. */
export const PROJECT_ADDRESS_LABEL_IDS: readonly ProjectAddressLabelId[] = [
  "production",
  "staging",
  "preview",
  "site",
  "vercel",
  "pages",
  "firebase",
  "fly",
  "heroku",
];

/** Addresses found in one folder, at the most. */
export const PROJECT_FOUND_ADDRESSES_MAX = 6;
/** Characters of the name of a file that declares an address, at the most. */
export const PROJECT_ADDRESS_SOURCE_MAX = 60;

const protocols = new Set(["http:", "https:"]);

/**
 * Two addresses open the same page when they differ only by their default port or their last
 * slash. Anything that is not a web address equals nothing.
 */
export function sameAddress(left: string, right: string): boolean {
  const a = addressKey(left);
  const b = addressKey(right);
  return a !== null && a === b;
}

function addressKey(text: string): string | null {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (!protocols.has(url.protocol)) return null;
  return url.protocol + "//" + url.host + url.pathname.replace(/\/+$/, "");
}

const labelIds = new Set<string>(PROJECT_ADDRESS_LABEL_IDS);

/** One address found in a folder, or null when the entry is not one. */
function foundAddress(entry: unknown): ProjectFoundAddress | null {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const { url, label, source } = entry as Record<string, unknown>;
  if (typeof url !== "string" || typeof label !== "string" || !labelIds.has(label)) return null;
  if (typeof source !== "string" || source.length === 0 || source.length > PROJECT_ADDRESS_SOURCE_MAX) return null;
  return { url: url.trim(), label: label as ProjectAddressLabelId, source };
}

/**
 * The addresses found in the folder of a project, from whatever the daemon answered. An entry that
 * is not a whole address is left out, and so is what reads as nothing.
 */
export function readProjectFoundAddresses(raw: unknown): ProjectFoundAddress[] {
  if (!Array.isArray(raw)) return [];
  const found: ProjectFoundAddress[] = [];
  for (const entry of raw) {
    const address = foundAddress(entry);
    if (address) found.push(address);
    if (found.length === PROJECT_FOUND_ADDRESSES_MAX) break;
  }
  return found;
}
