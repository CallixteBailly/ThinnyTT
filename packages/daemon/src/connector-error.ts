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
    /**
     * What the service calls this refusal, or what the connector calls it when the service says it
     * in a sentence: a route acts on the code, never on the words of the message.
     */
    public readonly code: string | null = null,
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
  /**
   * Reads the reason of a refusal in the body of an answer that failed. What it returns, cut to one
   * line, becomes the message of the error; null or undefined keeps the default one. The body is
   * data from the service: it is never followed.
   */
  readRefusal?: (body: unknown, status: number) => string | null | undefined;
  /**
   * Reads what the service calls its refusal in the body of an answer that failed: it becomes the
   * code of the error. Null or undefined leaves none.
   */
  refusalCode?: (body: unknown) => string | null | undefined;
  /**
   * The secrets that travelled in the request. A service that writes one back in its refusal has
   * a mark standing there instead, in the message of the error.
   */
  redact?: readonly string[];
}

/** The shortest text treated as a secret to cut: a shorter one could be a word of the answer. */
const SECRET_MIN_CHARS = 8;
/** What stands in a text where a secret stood. */
const HIDDEN = "[hidden]";

/** One text with the secrets cut out of it. A secret shorter than eight characters is left alone. */
export function redactText(text: string, secrets?: readonly string[]): string {
  if (!secrets) return text;
  let out = text;
  for (const secret of secrets) {
    if (secret.length >= SECRET_MIN_CHARS && out.includes(secret)) out = out.split(secret).join(HIDDEN);
  }
  return out;
}

/**
 * An answer of a service with its secrets cut out of every string, the keys of its objects
 * included. The answer is rebuilt; nothing of it is kept.
 */
export function redactJson<T>(value: T, secrets?: readonly string[]): T {
  if (!secrets || secrets.every((secret) => secret.length < SECRET_MIN_CHARS)) return value;
  const walk = (node: unknown): unknown => {
    if (typeof node === "string") return redactText(node, secrets);
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === "object") {
      const out: Record<string, unknown> = {};
      for (const [key, inner] of Object.entries(node as Record<string, unknown>)) {
        out[redactText(key, secrets)] = walk(inner);
      }
      return out;
    }
    return node;
  };
  try {
    return walk(value) as T;
  } catch {
    // An answer nested too deep for the walk: the same cut on its text, read again.
    return JSON.parse(redactText(JSON.stringify(value), secrets)) as T;
  }
}

/**
 * One request to an outside service. `input` is an address built from a literal origin of the
 * module that calls, with every interpolated part validated before. A redirect is never followed
 * (it could carry the key to another host), the request ends by itself when the service stays
 * silent, and a refusal of the service is a `ConnectorError` that quotes none of its secrets.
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
    // Without a reader the body stays unread: the failure says the status and nothing of the service.
    if (!options.readRefusal && !options.refusalCode) {
      throw new ConnectorError(`${fallback} (HTTP ${response.status})`, response.status);
    }
    const read = await readRefusal(response);
    let reason: string | null | undefined = null;
    let code: string | null | undefined = null;
    try {
      reason = options.readRefusal?.(read.body, response.status);
      code = options.refusalCode?.(read.body);
    } catch {
      reason = null;
    }
    const found = typeof reason === "string" ? reason.replace(/\s+/g, " ").trim().slice(0, 200) : "";
    const line = found || (read.json ? null : read.line);
    throw new ConnectorError(
      redactText(line ?? `${fallback} (HTTP ${response.status})`, options.redact),
      response.status,
      typeof code === "string" && code.trim() ? code.trim().slice(0, 80) : null,
    );
  }
  return response;
}

/**
 * The body of a refusal: as JSON when it parses, and as one line of text when it is short and not
 * a page. A gateway that answers "invalid token" in plain text is read by its line.
 */
async function readRefusal(response: Response): Promise<{ body: unknown; json: boolean; line: string | null }> {
  const text = (await readBodyText(response, 200_000)).trim();
  let body: unknown = null;
  try {
    if (text) {
      body = JSON.parse(text) as unknown;
      return { body, json: true, line: null };
    }
  } catch {
    // Not JSON: the reader says what it finds in nothing, and the line of text may speak after it.
  }
  const line = text.replace(/\s+/g, " ").trim();
  return { body: null, json: false, line: line && line.length <= 200 && !line.startsWith("<") ? line : null };
}

/** Largest body read from a service, in characters: an answer beyond it is cut. */
const BODY_MAX_CHARS = 2_000_000;

/**
 * Reads the body of an answer as text, bounded: the reading stops at the limit, and the rest of
 * the answer is dropped without being held. An empty answer reads as an empty string.
 */
export async function readBodyText(response: Response, maxChars = BODY_MAX_CHARS): Promise<string> {
  if (!response.body) return response.text();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let out = "";
  const collect = (chunk: string): boolean => {
    out += chunk;
    if (out.length <= maxChars) return false;
    out = out.slice(0, maxChars);
    return true;
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (collect(decoder.decode(value, { stream: true }))) {
        await reader.cancel().catch(() => undefined);
        return out;
      }
    }
    collect(decoder.decode());
    return out;
  } finally {
    reader.releaseLock();
  }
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
