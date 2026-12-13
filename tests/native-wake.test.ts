import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The wake phrase matcher of the native shell is pure Foundation, so it is compiled here with the
// same compiler the app uses and driven line by line. Without clang (no command line tools) the
// shell could not be built either: the suite says so and moves on.
const SRC = join(import.meta.dir, "..", "macos", "ThinnyShell");
const compiled = spawnSync("clang", ["--version"], { encoding: "utf8" });
const available = compiled.error === undefined && compiled.status === 0;

const suite = available ? describe : describe.skip;

suite("native wake phrase matcher", () => {
  let binary: string | null = null;
  let workDir = "";

  beforeAll(() => {
    workDir = mkdtempSync(join(tmpdir(), "thinny-wake-"));
    const out = join(workDir, "wake-phrase");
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
        join(SRC, "src"),
        "-o",
        out,
        join(SRC, "src", "WakePhrase.m"),
        join(SRC, "tests", "wake-phrase-main.m"),
      ],
      { encoding: "utf8" },
    );
    if (build.status !== 0) {
      throw new Error(`clang failed:\n${build.stderr}`);
    }
    binary = out;
  });

  afterAll(() => {
    if (workDir) rmSync(workDir, { recursive: true, force: true });
  });

  const run = (lines: string[]): string[] => {
    if (!binary) throw new Error("matcher not compiled");
    const result = spawnSync(binary, { input: lines.join("\n") + "\n", encoding: "utf8" });
    if (result.status !== 0) {
      throw new Error(`matcher exited with ${result.status}: ${result.stderr}`);
    }
    return result.stdout.replace(/\n$/, "").split("\n");
  };

  test("hears a greeting followed by the name, wherever the recogniser puts accents or capital letters", () => {
    expect(
      run([
        "heard\tJarvis\tHello Jarvis",
        "heard\tJarvis\tbonjour Jarvis donne-moi la météo",
        "heard\tJarvis\tje regarde un film, hello jarvis",
        "heard\tJarvis\tOkay, Jarvis ? Quelle heure est-il",
        "heard\tJarvis\tSalut Jarvis",
        "heard\tJarvis\tbon jour Jarvis",
        "heard\tAlfred\tHey Alfred",
        "heard\tZoé\tbonjour Zoé",
        "heard\tC-3PO\tsalut C-3PO",
      ]),
    ).toEqual(["1", "1", "1", "1", "1", "1", "1", "1", "1"]);
  });

  test("forgives a letter dropped, added or cut by the recogniser, and a word between the greeting and the name", () => {
    expect(
      run([
        "heard\tAlfred\thello alfre",
        "heard\tJarvis\tbonjour jarvis",
        "heard\tJarvis\thello jon jarvis",
        "heard\tMister Bean\tbonjour misterbean",
        "heard\tJarvis\they jar vis",
      ]),
    ).toEqual(["1", "1", "1", "1", "1"]);
  });

  test("does not wake on the name alone, on another name, or without a greeting", () => {
    expect(
      run([
        "heard\tJarvis\tJarvis",
        "heard\tJarvis\tje m'appelle Jarvis",
        "heard\tJarvis\thello",
        "heard\tJarvis\thello monsieur",
        "heard\tJarvis\tle film Iron Man est bien",
        "heard\tJarvis\t",
        "heard\tAlfred\tHello Jarvis",
        "heard\tJarvis\thello a b jarvis",
        "heard\tJarvis\tbonjour john alfred",
      ]),
    ).toEqual(["0", "0", "0", "0", "0", "0", "0", "0", "0"]);
  });

  test("looks at the end of a long standby transcript only", () => {
    expect(run(["heard\tJarvis\thello jarvis un deux trois quatre cinq six sept huit neuf dix onze douze"])).toEqual(["0"]);
    expect(run(["heard\tJarvis\tun deux trois quatre cinq six sept huit neuf dix onze douze hello jarvis"])).toEqual(["1"]);
  });

  test("strips a wake phrase that opens an order, and nothing else", () => {
    expect(
      run([
        "strip\tJarvis\tBonjour Jarvis, quelle est la météo ?",
        "strip\tJarvis\thello jarvis",
        "strip\tJarvis\tquelle est la météo",
        "strip\tJarvis\teuh bonjour jarvis ouvre chrome",
        "strip\tJarvis\tun deux trois bonjour jarvis ouvre chrome",
        "strip\tJarvis\técris un mail qui dit bonjour Jarvis",
        "strip\tAlfred\thello Alfred donne l'heure",
      ]),
    ).toEqual([
      "quelle est la météo ?",
      "",
      "quelle est la météo",
      "ouvre chrome",
      "un deux trois bonjour jarvis ouvre chrome",
      "écris un mail qui dit bonjour Jarvis",
      "donne l'heure",
    ]);
  });

  test("names the phrase and the words the standby recogniser is biased with", () => {
    expect(run(["phrase\tAlfred", "ctx\tAlfred", "ctx\t   "])).toEqual([
      "hello Alfred",
      "Alfred | hello Alfred | hey Alfred | okay Alfred | bonjour Alfred | salut Alfred",
      "",
    ]);
  });
});
