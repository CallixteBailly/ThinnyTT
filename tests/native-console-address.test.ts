import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONSOLE_QUERY, projectDeepLink, readAppLink, reportDeepLink } from "../packages/shared/src/links";

// A link of the app (thinnytt://project/<id>, thinnytt://report/<id of a task>) names a page. The
// shell reads it, waits for the daemon when the link launched the app, then loads the console with
// the matching query; the page reads that query and opens the page. The address the shell builds
// is Foundation: compiled here with the compiler the app uses and driven line by line, in a home of
// its own. The delegate of the application is not compiled by a probe (it needs the whole
// application): its wiring is read in its sources, as the test of the readiness does.

const ROOT = join(import.meta.dir, "..");
const SHELL = join(ROOT, "macos", "ThinnyShell");
const read = (path: string): string => readFileSync(join(ROOT, path), "utf8");
const compiled = spawnSync("clang", ["--version"], { encoding: "utf8" });
const available = compiled.error === undefined && compiled.status === 0;

const suite = available ? describe : describe.skip;

const PORT = 47890;
const HOST = "http://127.0.0.1";
/** The probe takes no argument: every command reaches it on its standard input. */
const NO_ARGUMENT: string[] = [];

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

suite("the links of the app, from a link to the address of the console", () => {
  let binary = "";
  const folders: string[] = [];

  beforeAll(() => {
    const work = mkdtempSync(join(tmpdir(), "thinny-links-"));
    folders.push(work);
    binary = join(work, "console-address-main");
    const build = spawnSync(
      "clang",
      [
        "-fobjc-arc",
        "-Wall",
        "-Wextra",
        "-Wno-unused-parameter",
        "-framework",
        "Foundation",
        "-I",
        join(SHELL, "src"),
        "-o",
        binary,
        join(SHELL, "src", "ThinnyModels.m"),
        join(SHELL, "src", "DaemonBridge.m"),
        join(SHELL, "tests", "console-address-main.m"),
      ],
      { encoding: "utf8" },
    );
    if (build.status !== 0) {
      throw new Error(`clang failed:\n${build.stderr}`);
    }
  });

  afterAll(() => {
    for (const folder of folders) rmSync(folder, { recursive: true, force: true });
  });

  /** A home of its own for a run: the probe writes nothing there, and reads no config from anywhere. */
  const homeWith = (): string => {
    const home = mkdtempSync(join(tmpdir(), "thinny-links-home-"));
    folders.push(home);
    return home;
  };

  const run = (home: string, lines: string[]): string[] => {
    const result = spawnSync(binary, NO_ARGUMENT, {
      input: `${lines.join("\n")}\n`,
      encoding: "utf8",
      env: { ...process.env, HOME: home },
    });
    if (result.status !== 0) throw new Error(`the probe failed:\n${result.stderr}`);
    return result.stdout.split("\n").filter((line) => line.length > 0);
  };

  /** The bridge is given its port and a token of its own before it builds an address: it then never reads the config of the real home. */
  const drive = (home: string, lines: string[]): string[] => run(home, [`port ${PORT}`, ...lines]);

  test("a link of the app names the id the shell reads from the first section of its path", () => {
    const links = [projectDeepLink("8f1c2d3e"), reportDeepLink("sch-job"), projectDeepLink("a/b c")];
    const answers = run(homeWith(), links.map((link) => `path ${link}`));
    expect(answers).toEqual(["8f1c2d3e", "sch-job", "a/b c"]);
    expect(answers).toEqual(links.map((link) => readAppLink(link)!.id));
  });

  test("a path without a section names nothing, and one that cannot be decoded is kept as it is written", () => {
    expect(run(homeWith(), ["path thinnytt://project", "path thinnytt://project/", "path thinnytt://project/%E0%A4%A"])).toEqual([
      "-",
      "-",
      "%E0%A4%A",
    ]);
  });

  test("the shell loads the console on the port of the daemon, with the query that names the page", () => {
    expect(
      drive(homeWith(), [
        `address ${CONSOLE_QUERY.project}=p-1`,
        `address ${CONSOLE_QUERY.report}=sch-1`,
        `address ${CONSOLE_QUERY.session}=s-1`,
        `address ${CONSOLE_QUERY.project}=`,
      ]),
    ).toEqual([
      String(PORT),
      `${HOST}:${PORT}/?project=p-1`,
      `${HOST}:${PORT}/?report=sch-1`,
      `${HOST}:${PORT}/?session=s-1`,
      `${HOST}:${PORT}/`,
    ]);
  });

  test("the widget keeps the address it always asked for a session", () => {
    expect(drive(homeWith(), ["session s-1", "session"])).toEqual([
      String(PORT),
      `${HOST}:${PORT}/?session=s-1`,
      `${HOST}:${PORT}/`,
    ]);
  });

  test("an id never brings a second key with it", () => {
    const [, address] = drive(homeWith(), [`address ${CONSOLE_QUERY.project}=a&report=x`]);
    const url = new URL(address!);
    expect([...url.searchParams.keys()]).toEqual(["project"]);
    expect(url.searchParams.get("project")).toBe("a&report=x");
  });
});

describe("the wiring of a link of the app, read on both sides", () => {
  const delegate = read("macos/ThinnyShell/src/AppDelegate.m");
  const window = read("macos/ThinnyShell/src/MainWindowController.m");
  const bridge = read("macos/ThinnyShell/src/DaemonBridge.m");
  const api = read("packages/ui/src/api.ts");
  const app = read("packages/ui/src/App.tsx");
  const bundle = read("scripts/build-app.sh");

  test("the shell opens a console for the two hosts of the links of the app, with the id of their path", () => {
    const body = bodyOf(delegate, "- (void)application:(NSApplication *)application openURLs:(NSArray<NSURL *> *)urls {");
    expect(body).toContain('[host isEqualToString:@"project"] || [host isEqualToString:@"report"]');
    expect(body).toContain("ThinnyFirstPathSection(url)");
    expect(body).toContain("[self openConsoleOnQuery:named];");
  });

  test("a page named before the daemon is connected waits for the connection, then opens", () => {
    const open = bodyOf(delegate, "- (void)openConsoleOnQuery:(nullable NSDictionary<NSString *, NSString *> *)query {");
    expect(open).toContain("!self.daemonBridge.isConnected");
    expect(open).toContain("self.pendingConsoleQuery = query;");
    expect(open).toContain("[self.mainWindowController showWindowAtQuery:query];");
    expect(bodyOf(delegate, "- (void)daemonBridgeDidConnect:(DaemonBridge *)bridge {")).toContain(
      "[self.mainWindowController showWindowAtQuery:query];",
    );
  });

  test("a window already open loads the page the query names", () => {
    expect(bodyOf(window, "- (void)showWindowWithSessionId:(nullable NSString *)sessionId {")).toContain(
      "[self showWindowAtQuery:query];",
    );
    const show = bodyOf(window, "- (void)showWindowAtQuery:(nullable NSDictionary<NSString *, NSString *> *)query {");
    expect(show).toContain("[self.daemonBridge dashboardURLWithQuery:query]");
    expect(show).toContain("} else if (namesAPage) {");
    expect(
      bodyOf(bridge, "- (nullable NSURL *)dashboardURLWithQuery:(nullable NSDictionary<NSString *, NSString *> *)query {"),
    ).toContain("[NSURLQueryItem queryItemWithName:key value:value]");
  });

  test("the page reads the keys the shared package names, and opens the project or the task page", () => {
    expect(api).toContain("CONSOLE_QUERY.session");
    expect(api).toContain("CONSOLE_QUERY.project");
    expect(api).toContain("CONSOLE_QUERY.report");
    expect(app).toContain('startAddress.project ? "projects" : "chat"');
    expect(app).toContain("useState<string | null>(startAddress.project)");
    expect(app).toContain("useState<string | null>(startAddress.report)");
    expect(app).toContain("openSchedulePageRef.current(asked);");
  });

  test("the app bundle declares the scheme of the links", () => {
    expect(bundle).toContain("<key>CFBundleURLTypes</key>");
    expect(bundle).toContain("<string>thinnytt</string>");
  });
});
