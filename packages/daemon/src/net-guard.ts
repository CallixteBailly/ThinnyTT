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
  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateOrReservedIpv6(ip: string): boolean {
  const normalized = ip.toLowerCase().replace(/^\[|\]$/g, "");
  if (normalized === "::1" || normalized === "::") return true;
  if (normalized.startsWith("fe80:") || normalized.startsWith("fc") || normalized.startsWith("fd")) {
    return true;
  }
  const mappedV4 = normalized.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mappedV4) {
    return isPrivateOrReservedIpv4(mappedV4[1]!);
  }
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
