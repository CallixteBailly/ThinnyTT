import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// The readiness of the shell reaches the daemon (D7). The post of the start leaves before the
// daemon answers and is lost: the shell posts again as soon as it is connected. The delegate
// of the application is not compiled by a probe (it needs the whole application): its wiring
// is read in its sources, and the path of the route is read on both sides of the link.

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

describe("the readiness of the shell, posted to the daemon", () => {
  const delegate = read("macos/ThinnyShell/src/AppDelegate.m");
  const bridge = read("macos/ThinnyShell/src/DaemonBridge.m");

  test("is posted again as soon as the shell is connected to the daemon", () => {
    const body = bodyOf(delegate, "- (void)daemonBridgeDidConnect:(DaemonBridge *)bridge {");
    expect(body).toContain("[self postShellReadinessNow];");
  });

  test("is posted at the start and every sixty seconds, with what the voice controller reports", () => {
    expect(delegate).toContain("[self postShellReadinessNow];\n    self.readinessTimer = [NSTimer scheduledTimerWithTimeInterval:60.0");
    const body = bodyOf(delegate, "- (void)postShellReadinessNow {");
    expect(body).toContain("[self.daemonBridge postShellReadiness:[self.voiceController readiness]];");
  });

  test("goes to the route the daemon serves, under the same path on both sides", () => {
    const body = bodyOf(bridge, "- (void)postShellReadiness:(NSDictionary *)readiness {");
    expect(body).toContain('authorizedRequestForPath:@"/api/shell/readiness" method:@"POST"');
    const server = read("packages/daemon/src/server.ts");
    expect(server).toContain('pathname === "/api/shell/readiness"');
  });
});
