import { describe, expect, test } from "bun:test";
import { readConsoleAddress, resolveApiUrl } from "../src/api";

const DAEMON = "http://127.0.0.1:47321";

describe("the address of the console", () => {
  test("names a session, a project or the page of a task, each read from its own key", () => {
    expect(readConsoleAddress("?session=s-1")).toEqual({ session: "s-1", project: null, report: null });
    expect(readConsoleAddress("?project=p-1")).toEqual({ session: null, project: "p-1", report: null });
    expect(readConsoleAddress("?report=sch-1")).toEqual({ session: null, project: null, report: "sch-1" });
    expect(readConsoleAddress("?project=p-1&report=sch-1")).toEqual({ session: null, project: "p-1", report: "sch-1" });
  });

  test("names nothing from an address that carries none of the keys, a blank value, or a near name", () => {
    const none = { session: null, project: null, report: null };
    expect(readConsoleAddress("")).toEqual(none);
    expect(readConsoleAddress("?project=%20%20&session=&tab=report")).toEqual(none);
    expect(readConsoleAddress("?projects=p-1&reportId=sch-1")).toEqual(none);
  });

  test("keeps an id as it is written, the spaces around it cut", () => {
    expect(readConsoleAddress("?project=%20a%2Fb%20")).toEqual({ session: null, project: "a/b", report: null });
  });
});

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
