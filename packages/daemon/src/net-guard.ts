import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * Explicit allowlist of public OpenAI-compatible LLM API hosts.
 * Using a static host allowlist + DNS private-IP check guarantees that
 * outbound LLM calls can never reach localhost, private networks, or
 * arbitrary third-party hosts.
 */
export const ALLOWED_LLM_HOSTS: Readonly<Record<string, string>> = {
  "api.openai.com": "api.openai.com",
  "api.anthropic.com": "api.anthropic.com",
  "api.z.ai": "api.z.ai",
  "open.bigmodel.cn": "open.bigmodel.cn",
  "openrouter.ai": "openrouter.ai",
  "api.mistral.ai": "api.mistral.ai",
  "api.groq.com": "api.groq.com",
  "api.deepseek.com": "api.deepseek.com",
  "api.together.xyz": "api.together.xyz",
  "api.fireworks.ai": "api.fireworks.ai",
  "api.x.ai": "api.x.ai",
  "api.perplexity.ai": "api.perplexity.ai",
  "generativelanguage.googleapis.com": "generativelanguage.googleapis.com",
};

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split(".").map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0) return true;
  // 192.88.99.0/24: the relay of 6to4, retired.
  if (a === 192 && b === 88 && c === 99) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  // 198.51.100.0/24 and 203.0.113.0/24: kept for documentation.
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

/** The eight groups of 16 bits of an IPv6 address, or null when the text is not one. */
function ipv6Groups(text: string): number[] | null {
  const body = text.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0] ?? "";
  const halves = body.split("::");
  if (halves.length > 2) return null;
  const groupsOf = (half: string): number[] | null => {
    const groups: number[] = [];
    const parts = half ? half.split(":") : [];
    for (let index = 0; index < parts.length; index += 1) {
      const part = parts[index] ?? "";
      if (part.includes(".")) {
        // The last group may be an IPv4 address, written as four numbers.
        if (index !== parts.length - 1) return null;
        const quad = part.split(".").map(Number);
        if (quad.length !== 4 || quad.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
        groups.push(((quad[0] ?? 0) << 8) | (quad[1] ?? 0), ((quad[2] ?? 0) << 8) | (quad[3] ?? 0));
        continue;
      }
      if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
      groups.push(parseInt(part, 16));
    }
    return groups;
  };
  const head = groupsOf(halves[0] ?? "");
  const tail = halves.length === 2 ? groupsOf(halves[1] ?? "") : [];
  if (!head || !tail) return null;
  const missing = 8 - head.length - tail.length;
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null;
  return [...head, ...new Array<number>(missing).fill(0), ...tail];
}

function isPrivateOrReservedIpv6(ip: string): boolean {
  const groups = ipv6Groups(ip);
  if (!groups || groups.length !== 8) return true;
  const g0 = groups[0] ?? 0;
  const g1 = groups[1] ?? 0;
  const g2 = groups[2] ?? 0;
  const g5 = groups[5] ?? 0;
  const g6 = groups[6] ?? 0;
  const g7 = groups[7] ?? 0;
  const zeros = (from: number, to: number) => groups.slice(from, to).every((group) => group === 0);
  // The unspecified address and the loopback.
  if (zeros(0, 8) || (zeros(0, 7) && g7 === 1)) return true;
  // The IPv4 address carried in the last 32 bits, judged as itself: the mapped range
  // (::ffff:a.b.c.d, in four numbers or in two hexadecimal groups), the compatible range
  // (::a.b.c.d), and NAT64 (64:ff9b::/96).
  const carried = isPrivateOrReservedIpv4(`${g6 >> 8}.${g6 & 255}.${g7 >> 8}.${g7 & 255}`);
  if (zeros(0, 5) && g5 === 0xffff) return carried;
  if (zeros(0, 6)) return carried;
  if (g0 === 0x64 && g1 === 0xff9b) {
    // The range of NAT64 for local use (64:ff9b:1::/48) nests its IPv4 address elsewhere: refused whole.
    return zeros(2, 6) ? carried : true;
  }
  // 6to4 (2002::/16) carries its IPv4 address in the two groups that follow.
  if (g0 === 0x2002) return isPrivateOrReservedIpv4(`${g1 >> 8}.${g1 & 255}.${g2 >> 8}.${g2 & 255}`);
  // Unique local (fc00::/7), link local (fe80::/10), site local (fec0::/10, retired), multicast (ff00::/8).
  if ((g0 & 0xfe00) === 0xfc00 || (g0 & 0xffc0) === 0xfe80 || (g0 & 0xffc0) === 0xfec0 || (g0 & 0xff00) === 0xff00) {
    return true;
  }
  // Discard only (100::/64), documentation (2001:db8::/32), and Teredo (2001::/32), which tunnels
  // an IPv4 address inside like 6to4 does.
  if (g0 === 0x0100 && zeros(1, 7)) return true;
  if (g0 === 0x2001 && g1 === 0x0db8) return true;
  if (g0 === 0x2001 && g1 === 0x0000) return true;
  return false;
}

export function isPrivateOrReservedAddress(address: string): boolean {
  const ipType = isIP(address);
  if (ipType === 4) return isPrivateOrReservedIpv4(address);
  if (ipType === 6) return isPrivateOrReservedIpv6(address);
  return true;
}

function sanitizeApiPath(pathname: string): string {
  const cleaned = pathname.replace(/\/+$/, "");
  if (!cleaned) return "/v1";
  if (cleaned.includes("..") || cleaned.includes("\\") || /[^\w/.\-]/.test(cleaned)) {
    throw new Error("Invalid API path");
  }
  return cleaned;
}

/**
 * Validates an outbound server-side LLM URL against the HTTPS host allowlist.
 * Rejects non-HTTPS schemes, credentials, IP literals, localhost, private nets,
 * and hosts outside ALLOWED_LLM_HOSTS.
 */
export function validateOutboundLlmUrl(rawUrl: string): URL {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error("Base URL is required");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Invalid base URL");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("Only https URLs are allowed");
  }
  if (parsed.username || parsed.password) {
    throw new Error("URL credentials are not allowed");
  }
  if (parsed.port && parsed.port !== "443") {
    throw new Error("Only default HTTPS port 443 is allowed");
  }

  const hostKey = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const allowedHost = ALLOWED_LLM_HOSTS[hostKey];
  if (!allowedHost) {
    throw new Error(
      `Host "${hostKey}" is not in the allowed public LLM providers list`,
    );
  }

  const safePath = sanitizeApiPath(parsed.pathname);
  return new URL(`https://${allowedHost}${safePath}`);
}

/**
 * Full async SSRF guard: validates URL against ALLOWED_LLM_HOSTS AND resolves DNS
 * records to confirm every target IP is public. Returns a clean allowlisted URL string.
 */
export async function resolveAndValidateOutboundLlmUrl(
  rawUrl: string,
  dnsLookup: (host: string) => Promise<Array<{ address: string }>> = (h) => lookup(h, { all: true }),
): Promise<string> {
  const canonical = validateOutboundLlmUrl(rawUrl);
  const allowedHost = ALLOWED_LLM_HOSTS[canonical.hostname.toLowerCase()];
  if (!allowedHost) {
    throw new Error("Host not allowlisted");
  }

  let records: Array<{ address: string }>;
  try {
    records = await dnsLookup(allowedHost);
  } catch {
    throw new Error("Could not resolve outbound LLM host");
  }
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error("Outbound LLM host resolved to no addresses");
  }
  for (const rec of records) {
    if (isPrivateOrReservedAddress(rec.address)) {
      throw new Error("Outbound LLM host resolved to a private or loopback IP");
    }
  }

  return canonical.toString().replace(/\/+$/, "");
}

/**
 * Resolves the exact allowlisted chat/completions endpoint URL from a known provider host.
 * Returns a literal allowlisted origin + validated path so user input never controls the host.
 */
export async function resolveChatCompletionsEndpoint(
  rawBaseUrl: string,
  dnsLookup?: (host: string) => Promise<Array<{ address: string }>>,
): Promise<string> {
  const safeBase = await resolveAndValidateOutboundLlmUrl(rawBaseUrl, dnsLookup);
  return safeBase.endsWith("/chat/completions") ? safeBase : `${safeBase}/chat/completions`;
}
