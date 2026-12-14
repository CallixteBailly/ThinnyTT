import type { Fetcher } from "./telegram";

/**
 * What the connectors of the outside services share: one way to make a request, one way to read
 * an answer, and one kind of error. The connectors themselves live in their own modules; this
 * file holds the rules they all follow.
 */

/** A request to an outside service that failed. Its message never quotes a key. */
export class ConnectorError extends Error {
  constructor(
    message: string,
    /** The HTTP status the service answered, when it answered one. */
    public readonly status: number | null = null,
  ) {
    super(message);
    this.name = "ConnectorError";
  }
}

/** True when the service refused the key or the sign-in: the user has to act, retrying is useless. */
export function isAuthError(error: unknown): boolean {
  return error instanceof ConnectorError && (error.status === 401 || error.status === 403);
}

/** The message of a failure, for a status or a log: never more than one line of 200 characters. */
export function connectorErrorMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.replace(/\s+/g, " ").trim().slice(0, 200) || "Unknown error";
}

export interface ServiceRequestOptions {
  /** How long the service has to answer whole. */
  timeoutMs?: number;
  /** What the failure says when the service gives no reason of its own. */
  fallbackMessage?: string;
}

/**
 * One request to an outside service. `input` is an address built from a literal origin of the
 * module that calls, with every interpolated part validated before. A redirect is never followed
 * (it could carry the key to another host), the request ends by itself when the service stays
 * silent, and a refusal of the service is a `ConnectorError`.
 */
export async function serviceRequest(
  fetcher: Fetcher,
  input: string,
  init: RequestInit,
  options: ServiceRequestOptions = {},
): Promise<Response> {
  const fallback = options.fallbackMessage ?? "The service could not be reached";
  let response: Response;
  try {
    response = await fetcher(input, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
    });
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    throw new ConnectorError(timedOut ? "The service did not answer in time" : fallback);
  }
  if (!response.ok) {
    throw new ConnectorError(`${fallback} (HTTP ${response.status})`, response.status);
  }
  return response;
}

/** Largest body read from a service, in characters: an answer beyond it is cut. */
const BODY_MAX_CHARS = 2_000_000;

/** Reads the body of an answer as text, bounded. An empty answer reads as an empty string. */
export async function readBodyText(response: Response, maxChars = BODY_MAX_CHARS): Promise<string> {
  const text = await response.text();
  return text.length > maxChars ? text.slice(0, maxChars) : text;
}

/** The JSON of an answer, or null when the body is empty or is not JSON. */
export async function readJsonBody(response: Response, maxChars = BODY_MAX_CHARS): Promise<unknown> {
  const text = (await readBodyText(response, maxChars)).trim();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/**
 * The reason a service gives with its refusal, in one short line: Linear and the GraphQL services
 * answer `errors`, most REST services answer `message` or `error`. The fallback when none is there.
 * What comes back is cut and flattened: a payload is data from outside, never trusted text.
 */
export function serviceRefusal(body: unknown, fallback: string): string {
  if (!body || typeof body !== "object") return fallback;
  const record = body as Record<string, unknown>;
  const candidates: unknown[] = [
    record.message,
    record.error,
    record.detail,
    record.error_description,
  ];
  if (Array.isArray(record.errors)) {
    for (const item of record.errors.slice(0, 3)) {
      if (typeof item === "string") candidates.push(item);
      else if (item && typeof item === "object" && typeof (item as { message?: unknown }).message === "string") {
        candidates.push((item as { message: string }).message);
      }
    }
  }
  if (record.error && typeof record.error === "object") {
    const inner = record.error as Record<string, unknown>;
    candidates.push(inner.message, inner.error_user_msg, inner.title);
  }
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) {
      return candidate.replace(/\s+/g, " ").trim().slice(0, 200);
    }
  }
  return fallback;
}
