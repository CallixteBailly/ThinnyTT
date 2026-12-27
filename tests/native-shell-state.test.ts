import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// What the shell asks for when it connects to the daemon (the lag round). The shell keeps two
// things of the state: the state of the Slime and the settings. The whole state carries every
// session of the base and weighs megabytes: the shell reads the two apart, on their own routes.
// The delegate of the application is not compiled by a probe: the wiring is read in the sources,
// and the path of each route is read on both sides of the link.

const ROOT = join(import.meta.dir, "..");
const read = (path: string): string => readFileSync(join(ROOT, path), "utf8");

/** The body of a method of Objective-C, from its opening brace to the brace that closes it. */
function bodyOf(source: string, signature: string): string {
  const start = source.indexOf(signature);
  expect(start).toBeGreaterThanOrEqual(0);
  const opened = source.indexOf("{", start);
  let depth = 0;
  for (let index = opened; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}" && depth > 0) {
      depth -= 1;
      if (depth === 0) return source.slice(opened, index + 1);
    }
  }
  throw new Error(`no body found after: ${signature}`);
}

describe("the state the shell reads when it connects", () => {
  const bridge = read("macos/ThinnyShell/src/DaemonBridge.m");
  const server = read("packages/daemon/src/server.ts");

  test("is read at the opening of the WebSocket", () => {
    const body = bodyOf(bridge, "didOpenWithProtocol:(nullable NSString *)protocol {");
    expect(body).toContain("[self fetchSnapshot:");
  });

  test("asks the state of the Slime and the settings apart, never the whole state", () => {
    const body = bodyOf(
      bridge,
      "- (void)fetchSnapshot:(void (^ _Nullable)(ThinnySlimeState * _Nullable state,",
    );
    expect(body).toContain('authorizedRequestForPath:@"/api/slime-state" method:@"GET"');
    expect(body).toContain('authorizedRequestForPath:@"/api/settings" method:@"GET"');
    // The whole state holds every session of the base: the shell used none of them.
    expect(body).not.toContain('"/api/state"');
    expect(body).not.toContain('json[@"sessions"]');
  });

  test("hands both to the delegate as the whole state handed them", () => {
    const body = bodyOf(
      bridge,
      "- (void)fetchSnapshot:(void (^ _Nullable)(ThinnySlimeState * _Nullable state,",
    );
    expect(body).toContain('json[@"slimeState"]');
    expect(body).toContain("daemonBridge:self didReceiveSlimeState:");
    expect(body).toContain('json[@"settings"]');
    expect(body).toContain("daemonBridge:self didReceiveSettings:");
    // The completion is called once both answers came, with what came.
    expect(body).toContain("dispatch_group_notify");
  });

  test("goes to routes the daemon serves, under the same paths on both sides", () => {
    expect(server).toContain('method === "GET" && pathname === "/api/slime-state"');
    expect(server).toContain('method === "GET" && pathname === "/api/settings"');
  });
});
