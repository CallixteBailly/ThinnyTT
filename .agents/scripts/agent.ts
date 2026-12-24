import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { affected, changes, root, summary, workspaces } from "./scope";

process.chdir(root);
const args = process.argv.slice(2);
const full = args.includes("--full");
const [action = "help", target = "changed", ...extra] = args.filter(arg => arg !== "--full");
const targets = [...workspaces, "agents", "native"];

function usage(code: number): never {
  console.log(`bun run agent context | budget
bun run agent check [changed|all|${targets.join("|")}|packages/<workspace>/tests/<file>.test.ts[x]] [--full]
Check the app bundle separately with bun run build:app && bun run test:e2e.`);
  process.exit(code);
}

function budget() {
  const size = (file: string) => readFileSync(file, "utf8").length;
  const skills = readdirSync(".agents/skills").filter(name => !name.startsWith("."));
  const sizes = skills.map(name => {
    const file = readFileSync(`.agents/skills/${name}/SKILL.md`, "utf8");
    const header = file.match(/^---\n([\s\S]*?)\n---\n/);
    if (!header) throw new Error(`Missing front matter for ${name}`);
    return { header: header[1].length, body: file.length - header[0].length };
  });
  const metadata = sizes.reduce((n, item) => n + item.header, 0);
  const bodies = sizes.reduce((n, item) => n + item.body, 0);
  console.log(`Local character counts · AGENTS.md ${size("AGENTS.md")} · ${skills.length} skill headers ${metadata} · on-demand bodies ${bodies}`);
}

function diagnostic(output: string) {
  if (output.length <= 3200) return output;
  // Bun prints the cause before the (fail) line. Skip unrelated setup logs.
  const failure = output.search(/^\(fail\) /m);
  const start = failure < 0 ? 0 : Math.max(0, failure - 1700);
  const end = start + 2400;
  const tail = output.slice(Math.max(end, output.length - 700));
  return output.slice(start, end) + "\n… rerun with --full …" + (tail ? "\n" + tail : "");
}

function run(label: string, cwd: string, args: string[]) {
  const result = spawnSync(process.execPath, args, {
    cwd, encoding: "utf8", stdio: full ? "inherit" : "pipe", maxBuffer: 16 * 1024 * 1024,
  });
  const output = full ? "" : `${result.stdout}\n${result.stderr}`.trim();
  if (result.status !== 0) {
    console.error(`Failed · ${label} · ${result.error?.message ?? result.signal ?? result.status}`);
    if (output) console.error(diagnostic(output));
    process.exit(result.status || 1);
  }
  const numbers = output.match(/^ *\d+ (?:pass|skip|todo|fail)$/gm)?.map(line => line.trim());
  console.log(`OK · ${label}${numbers ? " · " + numbers.join(", ") : ""}`);
}

function test(label: string, cwd: string, files: string[]) {
  if (cwd === "packages/daemon") {
    const requested = files.filter(path => path !== "tests").map(path => path.replace(/^\.\/tests\//, ""));
    run(label, ".", ["--no-env-file", "scripts/test-daemon.ts", "all", ...requested, ...(full ? ["--full"] : [])]);
    return;
  }
  run(label, cwd, ["test", "--timeout", "20000", ...(full ? [] : ["--only-failures"]), ...files]);
}

function check(scope: string) {
  if (scope === "agents") {
    run("agent types", ".", ["run", "tsc", "-p", ".agents/tsconfig.json"]);
    test("agent configuration", ".", ["./.agents/tests/config.test.ts"]);
  } else if (scope === "native") {
    const files = readdirSync("tests").filter(name => /^native-.*\.test\.ts$/.test(name));
    test("native tests excluding the bundle", "tests", files.map(name => "./" + name));
    console.log("Check the bundle separately · bun run build:app && bun run test:e2e");
  } else {
    const cwd = "packages/" + scope;
    run(scope + " types", cwd, ["run", "typecheck"]);
    test(scope + " tests", cwd, ["tests"]);
  }
}

function main() {
  if (extra.length || (action !== "check" && args.length > 1)) usage(2);
  if (action === "help" || action === "--help") usage(0);
  if (action === "budget") return budget();
  if (action === "context" || (action === "check" && target === "changed")) {
    const counts = changes();
    const selected = affected(counts);
    console.log(`Git · ${summary(counts) || "clean"} · checks · ${selected.join(", ") || "none"}`);
    if (action === "check") selected.forEach(check);
    return;
  }
  if (action !== "check") usage(2);
  if (target === "all") return targets.forEach(check);
  if (targets.includes(target)) return check(target);
  const file = target.match(/^packages\/(ui|daemon|shared)\/(tests\/(?:[\w-]+\/)*[\w.-]+\.test\.tsx?)$/);
  if (!file || !statSync(target, { throwIfNoEntry: false })?.isFile()) usage(2);
  test(target, "packages/" + file[1], ["./" + file[2]]);
}

main();
