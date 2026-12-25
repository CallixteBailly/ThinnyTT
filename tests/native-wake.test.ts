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
        "heard\tThinny\tHello Thinny",
        "heard\tThinny\tbonjour Thinny donne-moi la météo",
        "heard\tThinny\tje regarde un film, hello thinny",
        "heard\tThinny\tOkay, Thinny ? Quelle heure est-il",
        "heard\tThinny\tSalut Thinny",
        "heard\tThinny\tbon jour Thinny",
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
        "heard\tThinny\tbonjour thinny",
        "heard\tThinny\thello jon thinny",
        "heard\tMister Bean\tbonjour misterbean",
        "heard\tThinny\they thin ny",
      ]),
    ).toEqual(["1", "1", "1", "1", "1"]);
  });

  test("does not wake on the name alone, on another name, or without a greeting", () => {
    expect(
      run([
        "heard\tThinny\tThinny",
        "heard\tThinny\tje m'appelle Thinny",
        "heard\tThinny\thello",
        "heard\tThinny\thello monsieur",
        "heard\tThinny\tle film Iron Man est bien",
        "heard\tThinny\t",
        "heard\tAlfred\tHello Thinny",
        "heard\tThinny\thello a b thinny",
        "heard\tThinny\tbonjour john alfred",
      ]),
    ).toEqual(["0", "0", "0", "0", "0", "0", "0", "0", "0"]);
  });

  test("looks at the end of a long standby transcript only", () => {
    expect(run(["heard\tThinny\thello thinny un deux trois quatre cinq six sept huit neuf dix onze douze"])).toEqual(["0"]);
    expect(run(["heard\tThinny\tun deux trois quatre cinq six sept huit neuf dix onze douze hello thinny"])).toEqual(["1"]);
  });

  test("strips a wake phrase that opens an order, and nothing else", () => {
    expect(
      run([
        "strip\tThinny\tBonjour Thinny, quelle est la météo ?",
        "strip\tThinny\thello thinny",
        "strip\tThinny\tquelle est la météo",
        "strip\tThinny\teuh bonjour thinny ouvre chrome",
        "strip\tThinny\tun deux trois bonjour thinny ouvre chrome",
        "strip\tThinny\técris un mail qui dit bonjour Thinny",
        "strip\tAlfred\thello Alfred donne l'heure",
      ]),
    ).toEqual([
      "quelle est la météo ?",
      "",
      "quelle est la météo",
      "ouvre chrome",
      "un deux trois bonjour thinny ouvre chrome",
      "écris un mail qui dit bonjour Thinny",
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
