import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// The workflow is read as text, one line at a time, the way a test of a
// stylesheet reads its CSS: this repository holds no YAML library and none
// is added, so the assertions hold on the exact lines and their indentation.
const workflow = readFileSync(
  join(import.meta.dir, "..", "..", "..", ".github", "workflows", "ci.yml"),
  "utf8",
);
const lines = workflow.split("\n");

/** The index of a line written exactly as given, indentation included. */
function line(exact: string, from = 0): number {
  const index = lines.indexOf(exact, from);
  expect(index, `expected the exact line "${exact}" in ci.yml`).toBeGreaterThanOrEqual(0);
  return index;
}

/** The index of the first line holding a fragment, searched from a start. */
function fragment(needle: string, from = 0): number {
  const index = lines.findIndex((text, at) => at >= from && text.includes(needle));
  expect(index, `expected a line holding "${needle}" in ci.yml`).toBeGreaterThanOrEqual(0);
  return index;
}

/** The lines of one job, from its key to the key of the next job. */
function job(name: string): string[] {
  const start = line(`  ${name}:`);
  let end = lines.length;
  for (let at = start + 1; at < lines.length; at += 1) {
    if (/^  [a-z][a-z-]*:$/.test(lines[at])) {
      end = at;
      break;
    }
  }
  return lines.slice(start, end);
}

/** Each fragment must appear after the previous one, so the order holds. */
function ordered(fragments: string[], section: string[]): void {
  let at = 0;
  for (const needle of fragments) {
    const index = section.findIndex((text, from) => from >= at && text.includes(needle));
    expect(index, `expected "${needle}" after the previous step`).toBeGreaterThanOrEqual(at);
    at = index + 1;
  }
}

// The two jobs share the same head: checkout, Bun 1.3.14, the cache of the
// packages of Bun, then the frozen install of the lockfile.
const sharedHead = [
  "uses: actions/checkout@v7",
  "uses: oven-sh/setup-bun@v2",
  "uses: actions/cache@v6",
  "run: bun install --frozen-lockfile",
];

describe("the CI workflow", () => {
  test("is named ci and answers to pushes, pull requests and manual runs on main", () => {
    const on = line(`"on":`);
    line("  push:", on);
    const branchesOnPush = line("    branches:", on);
    line("      - main", branchesOnPush);
    const pull = line("  pull_request:", on);
    line("    branches:", pull);
    line("      - main", pull);
    line("  workflow_dispatch:", pull);
    line("name: ci");
  });

  test("asks only to read the repository and cancels a push replaced on the same branch", () => {
    const permissions = line("permissions:");
    line("  contents: read", permissions);
    const concurrency = line("concurrency:");
    line("  cancel-in-progress: true", concurrency);
    fragment("group: ${{ github.workflow }}-${{ github.ref }}", concurrency);
    const jobs = line("jobs:");
    expect(permissions).toBeLessThan(jobs);
    expect(concurrency).toBeLessThan(jobs);
  });

  test("the changes job lists the files that decide of the macOS job", () => {
    const changes = job("changes");
    expect(changes).toContain("    runs-on: ubuntu-latest");
    expect(changes).toContain("    timeout-minutes: 30");
    expect(changes).toContain("          fetch-depth: 0");
    const grep = fragment("grep -Eq", line("  changes:"));
    expect(lines[grep]).toContain("macos/");
    expect(lines[grep]).toContain("tests/native-");
    expect(lines[grep]).toContain("scripts/build-app\\.sh");
    expect(changes.join("\n")).toContain(`echo "macos=true" >> "$GITHUB_OUTPUT"`);
  });

  test("the changes job guards the diff against an unknown history", () => {
    const changes = job("changes");
    // A push that replaced history lands a before SHA no ref of the remote
    // points to, so the full fetch never fetched it: the check of the object
    // must sit before the diff, or the job fails on an unknown revision and
    // the run turns red while linux is green.
    const guardAt = changes.findIndex((text) => text.includes("git cat-file -e"));
    expect(guardAt).toBeGreaterThanOrEqual(0);
    const diffAt = changes.findIndex((text) => text.includes('git diff --name-only "$BEFORE_SHA"'));
    expect(diffAt).toBeGreaterThan(guardAt);
    // The zero SHA, like an unknown history, lists nothing: a listing of the
    // whole tree would always hold scripts/build-app.sh and open the gate of
    // the Mac for a push that carries no change of the Mac.
    const zeroAt = changes.findIndex((text) =>
      text.includes("0000000000000000000000000000000000000000"),
    );
    expect(zeroAt).toBeGreaterThanOrEqual(0);
    const emptyAt = changes.findIndex((text, at) => at > zeroAt && text.includes('changed=""'));
    expect(emptyAt).toBeGreaterThan(zeroAt);
    expect(emptyAt).toBeLessThan(guardAt);
  });

  test("the linux job builds the archive, the image and keeps the archive", () => {
    const linux = job("linux");
    expect(linux).toContain("    runs-on: ubuntu-latest");
    expect(linux).toContain("    timeout-minutes: 30");
    expect(linux).toContain("          bun-version: 1.3.14");
    expect(linux).toContain("          key: ${{ runner.os }}-bun-${{ hashFiles('**/bun.lock') }}");
    expect(linux).toContain("          path: dist/linux/thinnytt-linux-x64.tar.gz");
    ordered(
      [
        ...sharedHead,
        "run: bun run typecheck",
        "run: bun run test",
        "run: bash scripts/build-linux.sh x64",
        "run: docker build -f scripts/linux/Dockerfile --build-arg PACKAGE=thinnytt-linux-x64 -t thinnytt dist/linux",
        "uses: actions/upload-artifact@v7",
      ],
      linux,
    );
  });

  test("the macos job waits for a manual run or a change of the Mac, then builds and tests end to end", () => {
    const macos = job("macos");
    expect(macos).toContain("    needs: changes");
    expect(macos.join("\n")).toContain("github.event_name == 'workflow_dispatch'");
    expect(macos.join("\n")).toContain("needs.changes.outputs.macos == 'true'");
    expect(macos).toContain("    runs-on: macos-latest");
    expect(macos).toContain("    timeout-minutes: 30");
    expect(macos).toContain("          bun-version: 1.3.14");
    ordered(
      [
        ...sharedHead,
        "run: bun run typecheck",
        "run: bun run test",
        "run: bun run build:app",
        "run: bun run test:e2e",
      ],
      macos,
    );
  });

  test("stays a strict YAML of two spaces, without a tab", () => {
    expect(workflow.includes("\t")).toBe(false);
    expect(workflow.endsWith("\n")).toBe(true);
    for (const text of lines) {
      const indent = text.length - text.trimStart().length;
      expect(indent % 2, `odd indentation in "${text}"`).toBe(0);
    }
  });
});
