import { describe, expect, test } from "bun:test";
import { resolveApiUrl } from "../src/api";

const DAEMON = "http://127.0.0.1:47321";

describe("Daemon API URL", () => {
  test("resolves a root-relative route on the daemon origin and keeps the query", () => {
    expect(resolveApiUrl("/api/state", DAEMON)).toBe(`${DAEMON}/api/state`);
    expect(resolveApiUrl("/api/sessions/a%2Fb/messages?text=bonjour", DAEMON)).toBe(
      `${DAEMON}/api/sessions/a%2Fb/messages?text=bonjour`
    );
    expect(resolveApiUrl("/api/state", "https://thinny.example/console/?token=x#pane")).toBe(
      "https://thinny.example/api/state"
    );
  });

  test("refuses anything that is not a route under /api/ on the daemon origin", () => {
    for (const bad of ["https://evil.example/api/state", "//evil.example/api/state", "/health", "api/state", "", "/api", "/api/../health", "/api/a b", "/api/a\\b"]) {
      expect(() => resolveApiUrl(bad, DAEMON)).toThrow();
    }
  });

  test("refuses a daemon origin that is not http or https", () => {
    expect(() => resolveApiUrl("/api/state", "file:///Applications/ThinnyTT.app/index.html")).toThrow();
    expect(() => resolveApiUrl("/api/state", "ftp://127.0.0.1")).toThrow();
  });
});
