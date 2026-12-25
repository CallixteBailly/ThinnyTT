# Qwen3-TTS voice, part 1: The engine in the daemon Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A local speech engine in the daemon: Qwen3-TTS 1.7B (CustomVoice, VoiceDesign, Base) run by MLX in a Python worker, installed from the API, that speaks a text with a preset voice or with a voice created from a description.

**Architecture:** A Python worker (`packages/daemon/tts/qwen_worker.py`) keeps the models in memory and answers JSON lines on stdin/stdout; it is embedded in the binary of the daemon. `TtsEngine` (`packages/daemon/src/tts.ts`) starts it, queues the requests, loads and unloads the models, and keeps the created voices (a row in SQLite, the kept sample in a WAV beside). An installer (`tts-install.ts`) makes the Python environment with `uv` and downloads the models with a progress. Ten routes under `/api/tts` expose it. Three fields join the settings.

**Tech Stack:** Bun, TypeScript, SQLite through `bun:sqlite`, Python 3.12 with `mlx-audio==0.6.12` made by `uv`. No new dependency in the repository.

**Spec:** `docs/superpowers/specs/2026-12-17-qwen3-tts-voice-design.md` (read all of it: the measurements decide the design). The second plan, `2026-12-17-qwen3-tts-2-voice-tab.md`, speaks the replies in the shell and shows the tab Voix.

## Global Constraints

- Never commit or push: the owner commits himself (Mimosa commit gate). A task that ends leaves its change in the working tree.
- No em dash (U+2014) in any file, tests, Python and plans included. A hyphen or a colon instead.
- Another ZCode session edits the same tree and deploys from it: read a file again right before each edit, keep each hunk small, and never leave the tree with a red test or a typecheck that fails at the end of a task (the other session runs everything before its deployments). The files it touches the most: `server.ts`, `db.ts`, `assistant.ts`, `orchestrator.ts`, `packages/shared/src/index.ts`, `App.tsx`, `api.ts`, `i18n.ts`, `console.css`. Put everything that can live apart in a new file.
- Tests: one file with `bun test ./packages/<name>/tests/<file>.test.ts` from the repo root (a path that starts with `./` or `/`; never a bare relative path nor a pattern). Never a bare `bun test`. A test never reads or writes the real `~/.thinnytt`: a temporary folder stands in (a fake engine is injected in every server of the tests).
- The Mimosa hook: a source file is written with the Write or Edit tool, never by the shell; every SQL value is a bound parameter; never write a key literal; no argument of a program in a path that a file is written to without a check.
- The Fact-Forcing Gate denies the first edit or creation of every file once: state the facts it asks for in the text, then retry the identical call.
- `grep` is ugrep on this machine: use `/usr/bin/grep` for a scan (BSD: no `-P`).
- The standard output of the worker carries the protocol alone (the code of Task 2 sends everything else to stderr).
- The versions are pinned: `mlx-audio==0.6.12`, the three models `mlx-community/Qwen3-TTS-12Hz-1.7B-{CustomVoice,VoiceDesign,Base}-8bit`.
- Numbers of the design: a queue of eight requests, at most two models in memory, 30 minutes before the models leave, `hello` 60 s, a load 120 s, a synthesis 120 s, a text of 1 to 1000 characters, a description of 1 to 400, a name of 1 to 40, an instruction of style of at most 200.

## Files

| File | Does |
|---|---|
| `packages/shared/src/tts.ts` (new) | The types, the constants and the pure rules of the voice. |
| `packages/shared/src/index.ts` | `VoiceMode` gains `qwen`; `ThinnySettings` and `DEFAULT_SETTINGS` gain `ttsVoice` and `ttsInstruct`; exports `./tts`. |
| `packages/shared/tests/tts.test.ts` (new) | The rules. |
| `packages/daemon/tts/qwen_worker.py` (new) | The worker. |
| `packages/daemon/src/embedded-files.d.ts` (new) | `declare module "*.py"` for the import with `{ type: "file" }`. |
| `packages/daemon/src/tts-worker-source.ts` (new) | The path of the embedded worker. |
| `packages/daemon/tests/tts-worker.test.ts` (new) | The real worker in `--selftest`. |
| `packages/daemon/src/tts.ts` (new) | `TtsEngine`, `TtsError`, `validateTtsSettingsPatch`. |
| `packages/daemon/src/tts-voices.ts` (new) | `TtsVoiceStore`: the rows, the kept samples, the drafts. |
| `packages/daemon/src/tts-install.ts` (new) | `installEngine`, `findUv`, `environmentReady`, `freeDiskBytes`, `modelPresent`. |
| `packages/daemon/src/tts-routes.ts` (new) | `handleTtsRoute`. |
| `packages/daemon/src/db.ts` | The table `tts_voices` and its three methods. |
| `packages/daemon/src/server.ts` | The engine, the routes, the validation of the settings, the prewarm, the stop. |
| `packages/daemon/src/remote-access.ts` | A phone is refused `/api/tts`. |
| `packages/daemon/tests/support/ttsEngine.ts` (new) | A fake worker and a temporary home for the tests. |
| `packages/daemon/tests/support/quietServer.ts` | Injects a fake engine by default. |
| `packages/daemon/tests/tts-engine.test.ts`, `tts-voices.test.ts`, `tts-install.test.ts`, `tts-routes.test.ts`, `tts-settings.test.ts` (new) | The engine, the voices, the installer, the routes, the settings. |
| `README.md` | A section on the voice. |

---

### Task 1: The rules of the voice (shared)

**Files:**
- Create: `packages/shared/src/tts.ts`
- Create: `packages/shared/tests/tts.test.ts`
- Modify: `packages/shared/src/index.ts` (search by name: `export type VoiceMode`, the interface `ThinnySettings`, `DEFAULT_SETTINGS`, and the last `export * from "./..."`: the lines move with the other session)

**Interfaces:**
- Produces: `TtsModelKey`, `TtsModelSpec`, `TTS_MODELS`, `TTS_TOTAL_BYTES`, `TTS_MLX_AUDIO_VERSION`, `QWEN_SPEAKERS`, `TtsSpeaker`, `isQwenSpeaker`, `TtsVoiceRef`, `DEFAULT_TTS_VOICE`, `parseTtsVoice`, `ttsVoiceValue`, `ttsModelForVoice`, `splitSpeechSentences`, `gigabytes`, `TTS_LANGUAGE_NAMES`, `TTS_REFERENCE_TEXT`, `TTS_SAMPLE_TEXT`, `TTS_DESIGN_EXAMPLES`, `TtsDesignedVoice`, `TtsDraftMeta`, `TtsProgress`, `TtsModelInfo`, `TtsWorkerState`, `TtsEngineState`, `TtsStatus`, `TTS_DRAFT_PATTERN`, `isTtsDraftName`.

- [ ] **Step 1: Write the failing test**

Create `packages/shared/tests/tts.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import {
  DEFAULT_TTS_VOICE,
  QWEN_SPEAKERS,
  TTS_DESIGN_EXAMPLES,
  TTS_DRAFT_PATTERN,
  TTS_MODELS,
  TTS_REFERENCE_TEXT,
  TTS_SAMPLE_TEXT,
  TTS_TOTAL_BYTES,
  gigabytes,
  isTtsDraftName,
  parseTtsVoice,
  splitSpeechSentences,
  ttsModelForVoice,
  ttsVoiceValue,
} from "../src/index";

describe("the voice of Qwen3-TTS", () => {
  test("three models in 8 bits, 9.26 GB in all, the package pinned", () => {
    expect(TTS_MODELS.map((m) => m.key)).toEqual(["custom_voice", "voice_design", "base"]);
    expect(TTS_MODELS.map((m) => m.repo)).toEqual([
      "mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit",
      "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit",
      "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit",
    ]);
    expect(TTS_TOTAL_BYTES).toBe(3080141538 + 3080140867 + 3104158788);
    expect(gigabytes(TTS_TOTAL_BYTES)).toBe(9.3);
    expect(gigabytes(0)).toBe(0);
    expect(gigabytes(471_000_000)).toBe(0.5);
  });

  test("nine speakers, each with a name, the default voice is Vivian", () => {
    expect(QWEN_SPEAKERS.map((s) => s.id)).toEqual(["serena", "vivian", "uncle_fu", "ryan", "aiden", "ono_anna", "sohee", "eric", "dylan"]);
    expect(new Set(QWEN_SPEAKERS.map((s) => s.name)).size).toBe(9);
    expect(DEFAULT_TTS_VOICE).toBe("preset:vivian");
  });

  test("the current voice is read and written, and anything else is the default", () => {
    expect(parseTtsVoice("preset:serena")).toEqual({ kind: "preset", speaker: "serena" });
    expect(parseTtsVoice("designed:6d1c")).toEqual({ kind: "designed", voiceId: "6d1c" });
    expect(parseTtsVoice("ryan")).toEqual({ kind: "preset", speaker: "ryan" });
    expect(parseTtsVoice("preset:nobody")).toEqual(parseTtsVoice(DEFAULT_TTS_VOICE));
    expect(parseTtsVoice("designed:")).toEqual(parseTtsVoice(DEFAULT_TTS_VOICE));
    expect(parseTtsVoice("")).toEqual(parseTtsVoice(DEFAULT_TTS_VOICE));
    expect(parseTtsVoice(null)).toEqual(parseTtsVoice(DEFAULT_TTS_VOICE));
    expect(parseTtsVoice("designed:../../etc")).toEqual(parseTtsVoice(DEFAULT_TTS_VOICE));
    expect(ttsVoiceValue({ kind: "preset", speaker: "serena" })).toBe("preset:serena");
    expect(ttsVoiceValue({ kind: "designed", voiceId: "ab12" })).toBe("designed:ab12");
  });

  test("a preset voice speaks with CustomVoice, a created one with Base", () => {
    expect(ttsModelForVoice({ kind: "preset", speaker: "ryan" })).toBe("custom_voice");
    expect(ttsModelForVoice({ kind: "designed", voiceId: "ab12" })).toBe("base");
  });

  test("the sentences of a text, for the page in a plain browser", () => {
    expect(splitSpeechSentences("Une phrase. Deuxieme phrase ! Troisieme ?")).toEqual([
      "Une phrase.",
      "Deuxieme phrase !",
      "Troisieme ?",
    ]);
    expect(splitSpeechSentences("  \n\n ")).toEqual([]);
    expect(splitSpeechSentences("Il a dit \"viens\". Puis : rien; la suite «bonjour».\nFin.")).toEqual([
      "Il a dit \"viens\".",
      "Puis : rien;",
      "la suite «bonjour».",
      "Fin.",
    ]);
    const long = Array.from({ length: 60 }, (_, i) => `mot${i}`).join(" ");
    const cut = splitSpeechSentences(long);
    expect(cut.length).toBeGreaterThan(1);
    expect(cut.every((part) => part.length <= 180)).toBe(true);
    expect(cut.join(" ")).toBe(long);
  });

  test("a draft has one shape of name", () => {
    expect(isTtsDraftName("7-fr")).toBe(true);
    expect(isTtsDraftName("1999999999-en")).toBe(true);
    expect(isTtsDraftName("07-fr")).toBe(false);
    expect(isTtsDraftName("7-nl")).toBe(false);
    expect(isTtsDraftName("7-fr.wav")).toBe(false);
    expect(isTtsDraftName("../7-fr")).toBe(false);
    expect(TTS_DRAFT_PATTERN.test("7-fr")).toBe(true);
  });

  test("the fixed texts exist in both languages", () => {
    for (const lang of ["fr", "en"] as const) {
      expect(TTS_REFERENCE_TEXT[lang].length).toBeGreaterThan(80);
      expect(TTS_SAMPLE_TEXT[lang].length).toBeGreaterThan(30);
      expect(TTS_DESIGN_EXAMPLES[lang]).toHaveLength(3);
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test ./packages/shared/tests/tts.test.ts`
Expected: FAIL (the module `./tts` is not exported).

- [ ] **Step 3: Write `packages/shared/src/tts.ts`**

```ts
import type { ResolvedLanguage } from "./index";

/** The three models of Qwen3-TTS 1.7B, in 8 bits, converted for MLX. */
export type TtsModelKey = "custom_voice" | "voice_design" | "base";

export interface TtsModelSpec {
  key: TtsModelKey;
  repo: string;
  /** What the page calls it. */
  label: string;
  bytes: number;
}

export const TTS_MLX_AUDIO_VERSION = "0.6.12";

export const TTS_MODELS: readonly TtsModelSpec[] = [
  { key: "custom_voice", repo: "mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit", label: "CustomVoice", bytes: 3080141538 },
  { key: "voice_design", repo: "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit", label: "VoiceDesign", bytes: 3080140867 },
  { key: "base", repo: "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit", label: "Base", bytes: 3104158788 },
];

export const TTS_TOTAL_BYTES: number = TTS_MODELS.reduce((sum, model) => sum + model.bytes, 0);

export interface TtsSpeaker {
  /** The name the model knows (lowercase, with underscores). */
  id: string;
  /** The name the page shows. */
  name: string;
}

export const QWEN_SPEAKERS: readonly TtsSpeaker[] = [
  { id: "serena", name: "Serena" },
  { id: "vivian", name: "Vivian" },
  { id: "uncle_fu", name: "Uncle Fu" },
  { id: "ryan", name: "Ryan" },
  { id: "aiden", name: "Aiden" },
  { id: "ono_anna", name: "Ono Anna" },
  { id: "sohee", name: "Sohee" },
  { id: "eric", name: "Eric" },
  { id: "dylan", name: "Dylan" },
];

export function isQwenSpeaker(id: string): boolean {
  return QWEN_SPEAKERS.some((speaker) => speaker.id === id);
}

export type TtsVoiceRef = { kind: "preset"; speaker: string } | { kind: "designed"; voiceId: string };

export const DEFAULT_TTS_VOICE = "preset:vivian";

/** The id of a created voice in a setting: letters, digits, hyphens, at most 64. */
const VOICE_ID = /^[A-Za-z0-9-]{1,64}$/;

/** Reads the setting `ttsVoice`. Anything unknown gives the default voice. */
export function parseTtsVoice(value: string | null | undefined): TtsVoiceRef {
  const text = typeof value === "string" ? value.trim() : "";
  const preset = /^preset:([a-z_]+)$/.exec(text);
  if (preset && isQwenSpeaker(preset[1]!)) return { kind: "preset", speaker: preset[1]! };
  if (isQwenSpeaker(text)) return { kind: "preset", speaker: text };
  const designed = /^designed:(.+)$/.exec(text);
  if (designed && VOICE_ID.test(designed[1]!)) return { kind: "designed", voiceId: designed[1]! };
  return { kind: "preset", speaker: "vivian" };
}

export function ttsVoiceValue(ref: TtsVoiceRef): string {
  return ref.kind === "preset" ? `preset:${ref.speaker}` : `designed:${ref.voiceId}`;
}

/** A preset voice speaks with CustomVoice, a created one with Base (it is cloned from its sample). */
export function ttsModelForVoice(ref: TtsVoiceRef): TtsModelKey {
  return ref.kind === "preset" ? "custom_voice" : "base";
}

/** What a reply may be in, with the name the model knows. */
export const TTS_LANGUAGE_NAMES: Record<ResolvedLanguage, string> = { fr: "French", en: "English" };

export const TTS_REFERENCE_TEXT: Record<ResolvedLanguage, string> = {
  fr: "Bonjour, je suis Thinny, ton assistant. Je peux lancer une session, préparer un rapport ou lire un message. Dis-moi ce que tu veux faire, et je m'en occupe.",
  en: "Hello, I am Thinny, your assistant. I can start a session, prepare a report or read a message. Tell me what you want done, and I will take care of it.",
};

export const TTS_SAMPLE_TEXT: Record<ResolvedLanguage, string> = {
  fr: "Bonjour, je suis Thinny. Voici ma voix : je lis tes réponses et je te réponds à voix haute.",
  en: "Hello, I am Thinny. This is my voice: I read your replies out loud and answer you.",
};

export const TTS_DESIGN_EXAMPLES: Record<ResolvedLanguage, readonly [string, string, string]> = {
  fr: [
    "Une voix de femme jeune, chaleureuse et posée, au timbre clair.",
    "Une voix d'homme grave et calme, à la diction nette.",
    "Une voix énergique, au débit vif et au ton enjoué.",
  ],
  en: [
    "A young female voice, warm and calm, with a clear timbre.",
    "A low, calm male voice with crisp diction.",
    "An energetic voice, quick and cheerful.",
  ],
};

export interface TtsDesignedVoice {
  id: string;
  name: string;
  description: string;
  /** The language of its kept sample. */
  language: ResolvedLanguage;
  /** The seed its sample was made with: the same seed gives the same audio again. */
  seed: number;
  createdAt: string;
}

/** What sits beside the audio of an attempt not kept yet. */
export interface TtsDraftMeta {
  seed: number;
  description: string;
  language: ResolvedLanguage;
  createdAt: string;
}

/** `<seed>-<language>`: the name of a draft, on the disk and in the routes. */
export const TTS_DRAFT_PATTERN = /^[1-9][0-9]{0,9}-(fr|en)$/;

export function isTtsDraftName(name: string): boolean {
  return TTS_DRAFT_PATTERN.test(name);
}

export type TtsEngineState = "missing" | "installing" | "ready" | "error";
export type TtsWorkerState = "stopped" | "starting" | "ready" | "failed";

export interface TtsProgress {
  step: "environment" | "download";
  /** The model being downloaded, or the step of the environment. */
  label: string;
  /** From 0 to 1 over the whole installation. */
  fraction: number;
  bytes: number;
  totalBytes: number;
}

export interface TtsModelInfo {
  present: boolean;
  /** What the model weighs on the disk when it is there, 0 otherwise. */
  bytes: number;
}

export interface TtsStatus {
  state: TtsEngineState;
  installing: boolean;
  progress: TtsProgress | null;
  error: { code: string; message: string } | null;
  models: Record<TtsModelKey, TtsModelInfo>;
  totalBytes: number;
  downloadedBytes: number;
  /** The Python environment is installed. */
  environment: boolean;
  worker: TtsWorkerState;
  resident: TtsModelKey[];
  /** The requests waiting and the one being answered. */
  queued: number;
  voices: TtsDesignedVoice[];
  diskFreeBytes: number | null;
  /** The environment is installed and the model of the current voice is on the disk. */
  voiceAvailable: boolean;
}

/** One decimal: 9.3 for the three models. */
export function gigabytes(bytes: number): number {
  return Math.round((bytes / 1_000_000_000) * 10) / 10;
}

/**
 * The sentences of a text, for the page in a plain browser (the shell has its own splitter).
 * A sentence ends at `.`, `!`, `?`, `;` or a line break; the signs that close it (a quote, a
 * bracket, a guillemet) stay attached. A clause without a mark is cut at its last space past
 * 180 characters, and never under 40.
 */
export function splitSpeechSentences(text: string): string[] {
  const result: string[] = [];
  let current = "";
  const flush = () => {
    const trimmed = current.trim();
    if (trimmed) result.push(trimmed);
    current = "";
  };
  for (let index = 0; index < text.length; index++) {
    const ch = text[index]!;
    current += ch;
    if (ch === "." || ch === "!" || ch === "?" || ch === ";" || ch === "\n") {
      while (index + 1 < text.length && "\"')]*_»".includes(text[index + 1]!)) {
        index += 1;
        current += text[index]!;
      }
      flush();
    } else if (current.length >= 180) {
      const lastSpace = current.lastIndexOf(" ");
      if (lastSpace > 40) {
        const head = current.slice(0, lastSpace).trim();
        if (head) result.push(head);
        current = current.slice(lastSpace + 1);
      }
    }
  }
  flush();
  return result;
}
```

The import at the top: `tts.ts` is imported by `index.ts`, which exports `ResolvedLanguage` too. A type-only import of `./index` from `tts.ts` is fine (types are erased), as `actions.ts` and `branches.ts` do.

- [ ] **Step 4: Wire `packages/shared/src/index.ts`**

Four hunks, each read again right before the edit:

1. `export type VoiceMode = "local" | "cloud";` becomes:

```ts
/** `local`: the voice of macOS. `qwen`: the local engine Qwen3-TTS. `cloud`: a synthesis by key API. */
export type VoiceMode = "local" | "qwen" | "cloud";
```

2. In `ThinnySettings`, after `autoSpeakReplies: boolean;`:

```ts
  /** The current voice of Qwen3-TTS: `preset:<speaker>` or `designed:<id>`. */
  ttsVoice: string;
  /** An instruction of style for the preset voices of Qwen3-TTS (at most 200 characters, often empty). */
  ttsInstruct: string;
```

3. In `DEFAULT_SETTINGS`, after `autoSpeakReplies: true,`:

```ts
  ttsVoice: DEFAULT_TTS_VOICE,
  ttsInstruct: "",
```

with `DEFAULT_TTS_VOICE` imported at the top from `./tts` (the import of the value comes before the `export * from "./tts";` line, placed with the other module exports).

4. `export * from "./tts";` beside the exports of `actions` and `branches`.

- [ ] **Step 5: Run the tests**

Run: `bun test ./packages/shared/tests/tts.test.ts`
Expected: 7 pass.
Run: `bun run --cwd packages/shared typecheck`
Expected: clean.

- [ ] **Step 6: Check the suite of the package**

Run: `bun test --timeout 20000 ./packages/shared/tests`
Expected: all green (a test that lists the settings may need the two fields).

---

### Task 2: The worker

**Files:**
- Create: `packages/daemon/tts/qwen_worker.py`
- Create: `packages/daemon/src/embedded-files.d.ts`
- Create: `packages/daemon/src/tts-worker-source.ts`
- Create: `packages/daemon/tests/tts-worker.test.ts`

**Interfaces:**
- Consumes: nothing of TypeScript (the repos and the version are constants of the Python, read by the test).
- Produces: the protocol of the spec (section "The worker (protocol)"), with `resident` in every result; `WORKER_SOURCE_PATH: string` (the path of the embedded file, read by `TtsEngine` through `Bun.file`).

- [ ] **Step 1: Write the failing test**

Create `packages/daemon/tests/tts-worker.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";

// The real worker, without a model: its protocol on a fake input. Skipped when the environment
// of the engine is not installed on this Mac (the models are 9 GB).
const PYTHON = join(homedir(), ".thinnytt", "tts-engine", "venv", "bin", "python");
const SCRIPT = join(import.meta.dir, "..", "tts", "qwen_worker.py");
const installed = existsSync(PYTHON);

describe("the worker of Qwen3-TTS", () => {
  test("the source holds the three repos and no em dash", () => {
    const source = readFileSync(SCRIPT, "utf8");
    for (const repo of ["CustomVoice-8bit", "VoiceDesign-8bit", "Base-8bit"]) expect(source).toContain(repo);
    expect(source).not.toContain("\u2014");
  });

  test.skipIf(!installed)("its selftest answers hello, status, and refuses an empty text", () => {
    const run = Bun.spawnSync([PYTHON, SCRIPT, "--selftest"], { stdout: "pipe", stderr: "pipe" });
    const lines = run.stdout.toString().trim().split("\n").map((line) => JSON.parse(line));
    expect(run.exitCode).toBe(0);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatchObject({ id: "1", ok: true, result: { mlxAudio: "0.6.12" } });
    expect(lines[1].ok).toBe(true);
    expect(Object.keys(lines[1].result.models).sort()).toEqual(["base", "custom_voice", "voice_design"]);
    expect(lines[2]).toMatchObject({ id: "3", ok: false, error: { code: "bad_request" } });
  }, 60_000);

  test.skipIf(!installed)("a line that is not a request makes it exit with 2", async () => {
    const out = mkdtempSync(join(tmpdir(), "thinny-tts-worker-"));
    try {
      const proc = Bun.spawn([PYTHON, SCRIPT, "--out", out], { stdin: "pipe", stdout: "pipe", stderr: "pipe" });
      proc.stdin.write("not json\n");
      proc.stdin.flush();
      proc.stdin.end();
      expect(await proc.exited).toBe(2);
      const lines = (await new Response(proc.stdout).text()).trim().split("\n").map((line) => JSON.parse(line));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({ ok: false, error: { code: "bad_request" } });
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 60_000);

  test.skipIf(!installed)("an exception nobody caught makes it exit with 3", () => {
    // A folder that cannot be created: main() fails before any request, nothing is written anywhere.
    const run = Bun.spawnSync([PYTHON, SCRIPT, "--out", "/dev/null/thinny-tts-nope/x"], { stdout: "pipe", stderr: "pipe" });
    expect(run.exitCode).toBe(3);
    expect(run.stdout.toString()).toBe("");
  }, 60_000);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test ./packages/daemon/tests/tts-worker.test.ts`
Expected: FAIL (the script is missing).

- [ ] **Step 3: Write `packages/daemon/tts/qwen_worker.py`**

```python
#!/usr/bin/env python3
"""The worker of the Qwen3-TTS engine of ThinnyTT.

One request at a time, one JSON object per line. A request comes on stdin; its answer goes to
the protocol stream: {"id", "ok": true, "result"} or {"id", "ok": false, "error": {"code",
"message"}}. Notices {"event": "log", "level", "message"} go there too. Everything the
libraries print is sent to stderr: the protocol stream is a copy of the standard output made
before the standard output itself was sent to stderr.

Modes:
    qwen_worker.py --out DIR [--max-resident N]   answers the requests until "quit"
    qwen_worker.py --download MODEL               downloads one model and exits (0 or 1)
    qwen_worker.py --selftest                     answers three requests on a fake input and exits
"""
from __future__ import annotations

import argparse
import importlib.metadata
import json
import os
import platform
import re
import signal
import sys
import time
import traceback
import wave
from collections import OrderedDict

MODELS = OrderedDict(
    [
        ("custom_voice", "mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit"),
        ("voice_design", "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit"),
        ("base", "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit"),
    ]
)
REQUIRED_FILES = ("model.safetensors", "config.json", "speech_tokenizer/model.safetensors")
LANGUAGE_CODES = {"French": "french", "English": "english"}
TEXT_MAX = 1000
SEED_MAX = 2**31 - 1
SAFE_ID = re.compile(r"[^A-Za-z0-9_-]")

_protocol = os.fdopen(os.dup(1), "w", buffering=1)
os.dup2(2, 1)
sys.stdout = sys.stderr

mx = None
numpy = None
MAX_RESIDENT = 2
OUT_DIR = "."
# The models in memory, the least recently used first.
_models: "OrderedDict[str, tuple]" = OrderedDict()


class WorkerError(Exception):
    """A request that cannot be answered: its code and one line."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def emit(payload: dict) -> None:
    _protocol.write(json.dumps(payload, ensure_ascii=False) + "\n")


def answer(request_id, result=None, error=None) -> None:
    if result is None:
        emit({"id": request_id, "ok": False, "error": {"code": error[0], "message": error[1][:300]}})
    else:
        emit({"id": request_id, "ok": True, "result": result})


def log(level: str, message: str) -> None:
    emit({"event": "log", "level": level, "message": message[:300]})


def resident() -> list:
    return list(_models.keys())


def text_param(params: dict, name: str, max_len: int, required: bool = True):
    value = params.get(name)
    if value is None or value == "":
        if required:
            raise WorkerError("bad_request", f"{name} is required")
        return None
    if not isinstance(value, str):
        raise WorkerError("bad_request", f"{name} must be a text")
    value = value.strip()
    if not value:
        if required:
            raise WorkerError("bad_request", f"{name} is required")
        return None
    if len(value) > max_len:
        raise WorkerError("bad_request", f"{name} is longer than {max_len} characters")
    return value


def model_key(params: dict) -> str:
    key = text_param(params, "model", 32)
    if key not in MODELS:
        raise WorkerError("unknown_model", f"unknown model {key!r}")
    return key


def seed_param(params: dict) -> int:
    seed = params.get("seed")
    if isinstance(seed, bool) or not isinstance(seed, int) or not 1 <= seed <= SEED_MAX:
        raise WorkerError("bad_request", f"seed must be an integer from 1 to {SEED_MAX}")
    return seed


def hello() -> dict:
    try:
        versions = {
            "python": platform.python_version(),
            "mlxAudio": importlib.metadata.version("mlx-audio"),
            "mlx": importlib.metadata.version("mlx"),
        }
    except importlib.metadata.PackageNotFoundError as err:
        raise WorkerError("import_failed", f"a package of the engine is missing: {err}")
    return dict(versions, resident=resident())


def model_path(key: str) -> str:
    """The folder of the model on the disk: nothing is downloaded here."""
    if key not in MODELS:
        raise WorkerError("unknown_model", f"unknown model {key!r}")
    try:
        from huggingface_hub import snapshot_download
    except Exception as err:  # the environment is broken
        raise WorkerError("import_failed", f"huggingface_hub could not be imported: {err}")
    try:
        path = snapshot_download(MODELS[key], local_files_only=True)
    except Exception as err:
        raise WorkerError("model_missing", f"the model {key} is not on the disk ({type(err).__name__})")
    missing = [name for name in REQUIRED_FILES if not os.path.exists(os.path.join(path, name))]
    if missing:
        raise WorkerError("model_missing", f"the model {key} lacks {', '.join(missing)}")
    return path


def status() -> dict:
    models = {}
    for key in MODELS:
        try:
            models[key] = {"present": True, "path": model_path(key)}
        except WorkerError:
            models[key] = {"present": False, "path": None}
    return {"models": models, "resident": resident()}


def load_model(key: str):
    """The model, from memory or from the disk. The least recently used leaves when two are in."""
    hit = _models.get(key)
    if hit is not None:
        _models.move_to_end(key)
        _models[key] = (hit[0], time.time())
        return hit[0]
    path = model_path(key)
    global mx, numpy
    if mx is None:
        import mlx.core as mx_module
        import numpy as numpy_module

        mx = mx_module
        numpy = numpy_module
    from mlx_audio.tts.utils import load_model as mlx_load_model

    started = time.perf_counter()
    model = mlx_load_model(path)
    _models[key] = (model, time.time())
    log("info", f"model {key} loaded in {round((time.perf_counter() - started) * 1000)} ms")
    while len(_models) > MAX_RESIDENT:
        gone = _models.popitem(last=False)[0]
        mx.clear_cache()
        log("info", f"model {gone} left memory")
    return model


def unload(key) -> None:
    if key is None:
        if not _models:
            return
        for gone in list(_models.keys()):
            _models.pop(gone)
    elif key in _models:
        _models.pop(key)
    else:
        return
    if mx is not None:
        mx.clear_cache()


def write_wav(path: str, audio, sample_rate: int) -> int:
    """A WAV, mono, PCM 16 bits. Returns the number of samples."""
    samples = numpy.clip(numpy.asarray(audio, dtype=numpy.float32).reshape(-1), -1.0, 1.0)
    pcm = (samples * 32767.0).astype(numpy.int16)
    with wave.open(path, "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(int(sample_rate))
        out.writeframes(pcm.tobytes())
    return int(samples.shape[0])


def synthesize(params: dict, request_id) -> dict:
    key = model_key(params)
    text = text_param(params, "text", TEXT_MAX)
    language_name = text_param(params, "language", 16)
    code = LANGUAGE_CODES.get(language_name)
    if code is None:
        raise WorkerError("bad_request", "language must be French or English")
    seed = seed_param(params)
    # Everything is checked before a model is loaded.
    speaker = None
    instruct = None
    reference = None
    reference_text = None
    if key == "custom_voice":
        speaker = (text_param(params, "speaker", 32) or "").lower()
        instruct = text_param(params, "instruct", 200, required=False)
    elif key == "voice_design":
        instruct = text_param(params, "instruct", 400)
    else:
        reference = text_param(params, "refAudio", 4096)
        reference_text = text_param(params, "refText", TEXT_MAX)
        if not os.path.isfile(reference):
            raise WorkerError("bad_request", "refAudio is not a file")
    model = load_model(key)
    if speaker is not None:
        known = [name.lower() for name in model.get_supported_speakers()]
        if speaker not in known:
            raise WorkerError("unknown_speaker", f"unknown speaker {speaker!r}")
    mx.random.seed(seed)
    started = time.perf_counter()
    if key == "custom_voice":
        chunks = model.generate_custom_voice(text=text, speaker=speaker, language=code, instruct=instruct)
    elif key == "voice_design":
        chunks = model.generate_voice_design(text=text, instruct=instruct, language=code)
    else:
        chunks = model.generate(text=text, ref_audio=reference, ref_text=reference_text, lang_code=code)
    results = list(chunks)
    if not results:
        raise WorkerError("synthesis_failed", "the model gave no audio")
    audio = numpy.concatenate([numpy.asarray(result.audio, dtype=numpy.float32).reshape(-1) for result in results])
    sample_rate = int(results[0].sample_rate)
    name = SAFE_ID.sub("", str(request_id)) or "out"
    path = os.path.join(OUT_DIR, f"{name}.wav")
    samples = write_wav(path, audio, sample_rate)
    return {
        "path": path,
        "sampleRate": sample_rate,
        "durationMs": round(samples * 1000 / sample_rate),
        "elapsedMs": round((time.perf_counter() - started) * 1000),
        "tokens": int(sum(getattr(result, "token_count", 0) for result in results)),
        "resident": resident(),
    }


def handle(request: dict) -> dict:
    method = request.get("method")
    params = request.get("params")
    if params is None:
        params = {}
    if not isinstance(params, dict):
        raise WorkerError("bad_request", "params must be an object")
    if method == "hello":
        return hello()
    if method == "status":
        return status()
    if method == "load":
        key = model_key(params)
        started = time.perf_counter()
        load_model(key)
        return {"model": key, "loadMs": round((time.perf_counter() - started) * 1000), "resident": resident()}
    if method == "unload":
        unload(text_param(params, "model", 32, required=False))
        return {"resident": resident()}
    if method == "synthesize":
        return synthesize(params, request.get("id"))
    raise WorkerError("unknown_method", f"unknown method {method!r}")


def serve() -> int:
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))

    def on_broken_pipe(*_):
        sys.exit(0)

    signal.signal(signal.SIGPIPE, on_broken_pipe)
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            request = json.loads(line)
        except ValueError:
            answer(None, error=("bad_request", "a line that is not JSON"))
            return 2
        if not isinstance(request, dict) or not isinstance(request.get("method"), str):
            answer(None, error=("bad_request", "a line without a method"))
            return 2
        if request["method"] == "quit":
            return 0
        try:
            answer(request.get("id"), handle(request))
        except WorkerError as err:
            answer(request.get("id"), error=(err.code, str(err)))
        except Exception as err:  # a request that fails never stops the worker
            answer(request.get("id"), error=("internal", f"{type(err).__name__}: {err}"))
    return 0


def download(key: str) -> int:
    if key not in MODELS:
        print(json.dumps({"event": "error", "code": "unknown_model", "message": key}), file=_protocol)
        return 2
    try:
        from huggingface_hub import snapshot_download

        path = snapshot_download(MODELS[key])
    except Exception as err:
        print(json.dumps({"event": "error", "code": "download_failed", "message": str(err)[:300]}), file=_protocol)
        return 1
    print(json.dumps({"event": "downloaded", "model": key, "path": path}), file=_protocol)
    return 0


def selftest() -> int:
    """hello, status, and a text refused: nothing is loaded, nothing is written. The three
    answers go to the protocol stream, where the test reads them."""
    checks = [
        {"id": "1", "method": "hello", "params": {}},
        {"id": "2", "method": "status", "params": {}},
        {
            "id": "3",
            "method": "synthesize",
            "params": {"model": "custom_voice", "text": "", "language": "French", "speaker": "vivian", "seed": 1},
        },
    ]
    for request in checks:
        try:
            answer(request["id"], handle(request))
        except WorkerError as err:
            answer(request["id"], error=(err.code, str(err)))
    return 0


def main(argv) -> int:
    global MAX_RESIDENT, OUT_DIR
    parser = argparse.ArgumentParser(description="The worker of the Qwen3-TTS engine of ThinnyTT")
    parser.add_argument("--out", default=".", help="where the audio is written")
    parser.add_argument("--max-resident", type=int, default=2)
    parser.add_argument("--download", choices=list(MODELS.keys()))
    parser.add_argument("--selftest", action="store_true")
    args = parser.parse_args(argv)
    if args.download:
        return download(args.download)
    if args.selftest:
        return selftest()
    OUT_DIR = args.out
    MAX_RESIDENT = max(1, args.max_resident)
    os.makedirs(OUT_DIR, exist_ok=True)
    return serve()


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except KeyboardInterrupt:
        sys.exit(0)
    except Exception:  # an exception nobody caught: the engine reads the code and starts a worker again
        traceback.print_exc()
        sys.exit(3)
```

Notes for the implementer:
- `import traceback` joins the imports (after `import time`): an exception nobody caught exits with 3, its traceback on stderr. The test covers it with a folder that cannot be given to `--out`.
- `selftest` answers each check on the protocol stream and returns 0; the test asserts the shape of the three answers. The third must be refused before any model is loaded: `text_param` runs first in `synthesize`.
- `speaker` is checked against the speakers of the loaded model (the model alone knows them).
- In `download`, the event is written with `print(..., file=_protocol)`: it goes to the original standard output, where the installer reads it.
- A library may write on the file descriptor 1 in C: `os.dup2(2, 1)` sends that to stderr too.

- [ ] **Step 4: Write the declaration and the path**

`packages/daemon/src/embedded-files.d.ts`:

```ts
// A file embedded in the binary of the daemon (Bun: an import with `{ type: "file" }`).
declare module "*.py" {
  const path: string;
  export default path;
}
```

`packages/daemon/src/tts-worker-source.ts`:

```ts
import workerSource from "../tts/qwen_worker.py" with { type: "file" };

/** The path of the worker as Bun embedded it: read with `Bun.file`, valid from a compiled binary too. */
export const WORKER_SOURCE_PATH: string = workerSource;
```

- [ ] **Step 5: Run the tests**

Run: `bun test ./packages/daemon/tests/tts-worker.test.ts`
Expected: the first test passes; the two others pass on his Mac (the environment is installed there) and are skipped elsewhere.
Run: `bun run --cwd packages/daemon typecheck`
Expected: clean (the declaration makes the import of a `.py` a `string`).

- [ ] **Step 6: Prove the embedding in a compiled binary**

The proof was made during the design on a probe (a `.py` imported with `{ type: "file" }` was read from a binary compiled by `bun build --compile` and started from `/`). The daemon itself is proven in Task 7, Step 4, by a search for the name of a model in the binary.

---

### Task 3: The engine

**Files:**
- Create: `packages/daemon/src/tts.ts`
- Create: `packages/daemon/tests/support/ttsEngine.ts`
- Create: `packages/daemon/tests/tts-engine.test.ts`

**Interfaces:**
- Consumes: everything of Task 1; `WORKER_SOURCE_PATH` (Task 2); the store of Task 5 through the interface `TtsVoiceStoreLike` below (the fake of the support file stands in until Task 5).
- Produces:

```ts
export type TtsErrorCode =
  | "engine_missing" | "model_missing" | "worker_failed" | "worker_crashed" | "timeout" | "engine_busy"
  | "bad_request" | "not_found" | "draft_missing" | "install_running" | "uv_missing" | "disk_full"
  | "python_unavailable" | "package_failed" | "download_failed" | "install_cancelled" | "internal";

export class TtsError extends Error {
  constructor(public readonly code: TtsErrorCode, message: string, public readonly status: number);
}

export interface WorkerHandle {
  send(line: string): void;
  onLine(handler: (line: string) => void): void;
  onExit(handler: (code: number | null) => void): void;
  kill(): void;
}
/** Starts the worker. The tests give a fake. */
export type WorkerSpawner = (python: string, script: string, outDir: string) => WorkerHandle;

export interface CommandRunner {
  run(command: string[], options: { cwd?: string; env?: Record<string, string> }): Promise<{ code: number; stdout: string; stderr: string }>;
}

export interface TtsSettingsLike {
  voiceMode: string;
  ttsVoice: string;
  ttsInstruct: string;
}

export interface TtsVoiceStoreLike {
  readonly dir: string;
  list(): TtsDesignedVoice[];
  samplePath(id: string): string | null;
  draftWavPath(draft: string): string | null;
  draftMeta(draft: string): TtsDraftMeta | null;
  writeDraft(input: { seed: number; language: ResolvedLanguage; audio: Uint8Array; description: string; createdAt: string }): string;
}

export type SynthesisRequest =
  | { kind: "preset"; speaker: string; instruct: string | null; text: string; language: ResolvedLanguage }
  | { kind: "designed"; reference: string; referenceText: string; text: string; language: ResolvedLanguage }
  | { kind: "design"; description: string; text: string; language: ResolvedLanguage; seed: number };

export interface SynthesisResult {
  audio: Uint8Array;
  durationMs: number;
  elapsedMs: number;
  sampleRate: number;
  model: TtsModelKey;
}

export interface TtsEngineOptions {
  homeDir: string;
  voices: TtsVoiceStoreLike;
  settings: () => TtsSettingsLike;
  onStatus?: (status: TtsStatus) => void;
  spawn?: WorkerSpawner;
  run?: CommandRunner;
  now?: () => number;
  idleUnloadMs?: number;
  /** For a load and a synthesis (120 s by default). */
  requestTimeoutMs?: number;
  randomSeed?: () => number;
}

export class TtsEngine {
  constructor(options: TtsEngineOptions);
  readonly voices: TtsVoiceStoreLike;
  /** The folder of the engine: `<homeDir>/.thinnytt/tts-engine`. */
  get home(): string;
  /** Reads the disk again (the environment, the models, the free bytes) and keeps the rest. */
  refreshStatus(): TtsStatus;
  status(): TtsStatus;
  install(): Promise<void>;
  cancelInstall(): Promise<void>;
  /** Loads the model of the current voice when Qwen3-TTS is the engine. Never throws. */
  prewarm(): Promise<void>;
  synthesize(request: SynthesisRequest): Promise<SynthesisResult>;
  speak(text: string, options: { language: ResolvedLanguage; voice?: string; draft?: string }): Promise<SynthesisResult>;
  design(description: string, language: ResolvedLanguage): Promise<{ draft: string; seed: number; durationMs: number; elapsedMs: number }>;
  stop(): Promise<void>;
}

/** The three settings of the voice checked for a patch: null when they pass, else the sentence of the refusal. */
export function validateTtsSettingsPatch(patch: Record<string, unknown>): string | null;
```

- [ ] **Step 1: Write the fake worker and the failing tests**

Create `packages/daemon/tests/support/ttsEngine.ts`. `FakeWorker implements WorkerHandle` answers the protocol in memory (it never starts Python). It keeps: `present: Set<TtsModelKey>` (the models on the disk), `environment = false`, `resident: TtsModelKey[]`, `requests: Array<{ id: string; method: string; params: Record<string, unknown> }>` (every request received), `starts` (how many workers were started), `delayMs = 0`, `hangNext = false` (the next request is never answered), `exitOnNext = false` (the next request kills the worker before its answer), `killed = false`, `lastWrittenPath: string | null`, `installResult: "ok" | "never" = "ok"`. Its handlers:

```ts
send(line: string): void {
  const request = JSON.parse(line) as { id?: string; method: string; params?: Record<string, unknown> };
  this.requests.push({ id: request.id ?? "", method: request.method, params: request.params ?? {} });
  if (request.method === "quit") return;
  if (this.exitOnNext) {
    this.exitOnNext = false;
    setTimeout(() => this.exit(1), 1);
    return;
  }
  const wait = this.delayMs + (this.hangNext ? 1e9 : 0);
  this.hangNext = false;
  setTimeout(() => {
    if (this.dead) return;
    const id = request.id ?? "";
    if (request.method === "hello") return this.reply(id, { python: "3.12.5", mlxAudio: "0.6.12", mlx: "0.32.4", resident: this.resident });
    if (request.method === "status") {
      return this.reply(id, { models: Object.fromEntries(MODEL_KEYS.map((key) => [key, { present: this.present.has(key), path: null }])), resident: this.resident });
    }
    if (request.method === "load") {
      const model = String(request.params!.model) as TtsModelKey;
      if (!this.resident.includes(model)) {
        this.resident.push(model);
        while (this.resident.length > 2) this.resident.shift();
      }
      return this.reply(id, { model, loadMs: 3, resident: this.resident });
    }
    if (request.method === "unload") {
      this.resident = [];
      return this.reply(id, { resident: [] });
    }
    if (request.method === "synthesize") {
      const path = join(this.outDir, `${id || "out"}.wav`);
      writeFileSync(path, Buffer.alloc(2044, 1));
      this.lastWrittenPath = path;
      return this.reply(id, { path, sampleRate: 24000, durationMs: 100, elapsedMs: 5, tokens: 3, resident: this.resident });
    }
    this.reply(id, undefined, "unknown_method");
  }, wait);
}
```

with `reply(id, result, code?)` writing the JSON line to the handlers of `onLine`, `exit(code)` calling the handlers of `onExit` and marking `dead`, `kill()` marking `dead` and `killed`, and `markPresent(key)` adding to `present`. The WAV is a real header of 44 bytes followed by zeros, so that a reader sees a file over 40 bytes.

`makeTtsEngine(extra: Partial<TtsEngineOptions> = {}, settingsOverride?: TtsSettingsLike)` returns `{ engine, fake, dir, voices, settings, cleanup }`: a temporary folder as `homeDir` (`mkdtempSync`), `process.env.HF_HUB_CACHE` pointed at `<dir>/hub` (restored by `cleanup`), `voices = new TtsVoiceStore(new ThinnyDatabase(":memory:"), join(dir, "tts"))` (until Task 5 exists: an object of the same shape written in the support file, replaced by the store in Task 5), `settings` an object `{ voiceMode: "local", ttsVoice: "preset:vivian", ttsInstruct: "" }` given through `() => settings`, a spawner that returns the same fake unless it is dead (then a new one, with the same `present` and `environment`), `idleUnloadMs: 60_000`, `randomSeed: () => 4242`. `markReady(keys: TtsModelKey[])` on the helper sets `fake.environment = true` and marks the models present, each through the files the presence check reads (`<hub>/models--<repo with dashes>/snapshots/abc/` with `model.safetensors`, `config.json` and `speech_tokenizer/model.safetensors`, empty).

Create `packages/daemon/tests/tts-engine.test.ts`:

```ts
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { TtsError, TtsEngine, validateTtsSettingsPatch } from "../src/tts";
import { makeTtsEngine } from "./support/ttsEngine";

afterEach(() => delete process.env.HF_HUB_CACHE);

describe("the engine of Qwen3-TTS", () => {
  test("not installed: the state is missing and a synthesis is refused with engine_missing", async () => {
    const { engine, cleanup } = makeTtsEngine();
    try {
      expect(engine.status()).toMatchObject({ state: "missing", environment: false, worker: "stopped", voiceAvailable: false });
      await expect(engine.speak("Bonjour.", { language: "fr" })).rejects.toMatchObject({ code: "engine_missing", status: 503 });
    } finally {
      await engine.stop();
      cleanup();
    }
  });

  test("a preset voice goes to CustomVoice with the instruction of the settings and a seed", async () => {
    const made = makeTtsEngine();
    try {
      made.markReady(["custom_voice"]);
      made.settings.ttsVoice = "preset:serena";
      made.settings.ttsInstruct = "Calme et clair.";
      const result = await made.engine.speak("Bonjour.", { language: "fr" });
      expect(result.durationMs).toBe(100);
      expect(result.sampleRate).toBe(24000);
      expect(result.model).toBe("custom_voice");
      expect(made.fake.requests.find((r) => r.method === "synthesize")?.params).toMatchObject({
        model: "custom_voice", text: "Bonjour.", language: "French", speaker: "serena", instruct: "Calme et clair.", seed: 4242,
      });
      expect(made.engine.status()).toMatchObject({ state: "ready", resident: ["custom_voice"], worker: "ready", queued: 0 });
      expect(existsSync(made.fake.lastWrittenPath)).toBe(false); // the audio is read, then deleted
    } finally {
      await made.engine.stop();
      made.cleanup();
    }
  });

  test("the model of another voice is asked before its synthesis; a model missing answers model_missing", async () => {
    const made = makeTtsEngine();
    try {
      made.markReady(["custom_voice"]);
      made.settings.ttsVoice = "designed:ab12";
      await expect(made.engine.speak("Bonjour.", { language: "fr" })).rejects.toMatchObject({ code: "not_found", status: 404 });
      made.voices.createForTest({ id: "ab12", language: "fr", seed: 3 });   // the helper of the support file writes a row and its sample
      await expect(made.engine.speak("Bonjour.", { language: "fr" })).rejects.toMatchObject({ code: "model_missing", status: 503 });
      expect(made.fake.requests.some((r) => r.method === "synthesize")).toBe(false);
    } finally {
      await made.engine.stop();
      made.cleanup();
    }
  });

  test("an attempt is kept as a draft with its seed, and spoken again from the draft", async () => {
    const made = makeTtsEngine();
    try {
      made.markReady(["voice_design", "base"]);
      const draft = await made.engine.design("Une voix grave.", "fr");
      expect(draft.seed).toBe(4242);
      expect(draft.draft).toBe("4242-fr");
      expect(made.voices.draftMeta("4242-fr")).toMatchObject({ seed: 4242, description: "Une voix grave.", language: "fr" });
      expect(made.fake.requests.find((r) => r.method === "synthesize")?.params).toMatchObject({
        model: "voice_design", language: "French", instruct: "Une voix grave.", seed: 4242,
      });
      expect(readFileSync(made.voices.draftWavPath("4242-fr")!, "bytes").length).toBeGreaterThan(40);
      await made.engine.speak("Un essai plus long.", { language: "fr", draft: "4242-fr" });
      const clone = made.fake.requests.filter((r) => r.method === "synthesize")[1]?.params;
      expect(clone).toMatchObject({ model: "base", language: "French", text: "Un essai plus long." });
      expect(clone?.refText).toBe(TTS_REFERENCE_TEXT.fr);
      expect(String(clone?.refAudio).endsWith(join("drafts", "4242-fr.wav"))).toBe(true);
    } finally {
      await made.engine.stop();
      made.cleanup();
    }
  });

  test("the requests wait their turn, and beyond eight the caller is told engine_busy", async () => {
    const made = makeTtsEngine();
    try {
      made.markReady(["custom_voice"]);
      made.fake.delayMs = 30;
      const calls = Array.from({ length: 11 }, (_, i) =>
        made.engine.synthesize({ kind: "preset", speaker: "vivian", instruct: null, text: `Phrase ${i}.`, language: "fr" }),
      );
      const settled = await Promise.allSettled(calls);
      const refused = settled.filter((s) => s.status === "rejected") as PromiseRejectedResult[];
      expect(refused.length).toBe(2);
      expect(refused.every((s) => (s.reason as TtsError).code === "engine_busy")).toBe(true);
      expect(made.engine.status().queued).toBe(0);
    } finally {
      await made.engine.stop();
      made.cleanup();
    }
  });

  test("a worker that dies fails its request with worker_failed, and the next request starts a worker again", async () => {
    const made = makeTtsEngine();
    try {
      made.markReady(["custom_voice"]);
      made.fake.exitOnNext = true;
      await expect(
        made.engine.synthesize({ kind: "preset", speaker: "vivian", instruct: null, text: "Une.", language: "fr" }),
      ).rejects.toMatchObject({ code: "worker_failed", status: 503 });
      const result = await made.engine.synthesize({ kind: "preset", speaker: "vivian", instruct: null, text: "Deux.", language: "fr" });
      expect(result.durationMs).toBe(100);
      expect(made.starts).toBe(2);
    } finally {
      await made.engine.stop();
      made.cleanup();
    }
  });

  test("a request that hangs ends in timeout and the worker is killed", async () => {
    const made = makeTtsEngine({ requestTimeoutMs: 50 });
    try {
      made.markReady(["custom_voice"]);
      made.fake.hangNext = true;
      await expect(
        made.engine.synthesize({ kind: "preset", speaker: "vivian", instruct: null, text: "Une.", language: "fr" }),
      ).rejects.toMatchObject({ code: "timeout", status: 504 });
      expect(made.killed).toBe(true);
    } finally {
      await made.engine.stop();
      made.cleanup();
    }
  });

  test("the models leave after the idle time, and prewarm loads the model of the current voice alone", async () => {
    const made = makeTtsEngine({ idleUnloadMs: 40 });
    try {
      made.markReady(["custom_voice"]);
      made.settings.voiceMode = "qwen";
      made.settings.ttsVoice = "preset:ryan";
      await made.engine.prewarm();
      expect(made.fake.requests.some((r) => r.method === "load" && r.params.model === "custom_voice")).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(made.fake.requests.some((r) => r.method === "unload")).toBe(true);
      expect(made.engine.status().resident).toEqual([]);
      made.settings.voiceMode = "local";
      await made.engine.prewarm();
    } finally {
      await made.engine.stop();
      made.cleanup();
    }
  });

  test("a bad text, a bad draft and a bad voice are refused before anything is asked", async () => {
    const made = makeTtsEngine();
    try {
      made.markReady(["custom_voice"]);
      await expect(made.engine.speak("", { language: "fr" })).rejects.toMatchObject({ code: "bad_request", status: 400 });
      await expect(made.engine.speak("x".repeat(1001), { language: "fr" })).rejects.toMatchObject({ code: "bad_request" });
      await expect(made.engine.speak("Bonjour.", { language: "fr", draft: "../etc" })).rejects.toMatchObject({ code: "bad_request" });
      await expect(made.engine.speak("Bonjour.", { language: "fr", draft: "7-fr" })).rejects.toMatchObject({ code: "draft_missing", status: 404 });
      await expect(made.engine.speak("Bonjour.", { language: "fr", voice: "designed:nope" })).rejects.toMatchObject({ code: "not_found", status: 404 });
      await expect(made.engine.design("", "fr")).rejects.toMatchObject({ code: "bad_request" });
      expect(made.fake.requests.filter((r) => r.method === "synthesize")).toHaveLength(0);
    } finally {
      await made.engine.stop();
      made.cleanup();
    }
  });
});

describe("the settings of the voice", () => {
  test("a patch passes or is refused in one sentence", () => {
    expect(validateTtsSettingsPatch({})).toBeNull();
    expect(validateTtsSettingsPatch({ voiceMode: "qwen", ttsVoice: "preset:serena", ttsInstruct: "Calme." })).toBeNull();
    expect(validateTtsSettingsPatch({ voiceMode: "cloud" })).toBeNull();
    expect(validateTtsSettingsPatch({ ttsVoice: "designed:ab12" })).toBeNull();
    expect(validateTtsSettingsPatch({ voiceMode: "shout" })).toBe("voiceMode must be local, qwen or cloud");
    expect(validateTtsSettingsPatch({ ttsVoice: "preset:nobody" })).toBe("Unknown voice: preset:nobody");
    expect(validateTtsSettingsPatch({ ttsVoice: 4 })).toBe("ttsVoice must be a text");
    expect(validateTtsSettingsPatch({ ttsInstruct: "x".repeat(201) })).toBe("ttsInstruct is longer than 200 characters");
  });
});
```

(`TTS_REFERENCE_TEXT` and `join` are imported; `createForTest` is a method of the helper's store object, removed when the real store of Task 5 replaces it: the test then inserts the row through `db.createTtsVoices`-like calls in the support file.)

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test ./packages/daemon/tests/tts-engine.test.ts`
Expected: FAIL (the module `../src/tts` is missing).

- [ ] **Step 3: Write `packages/daemon/src/tts.ts`**

The rules, in order:

1. **Reading the disk** (`refreshStatus`): `environment` is true when `<home>/venv/bin/python` exists and a folder `<home>/venv/lib/python3.*/site-packages/mlx_audio` exists. Each model is present when `modelPresent(repo)` says so (a private function here until Task 4 moves it to `tts-install.ts`: a folder `models--<repo with dashes>/snapshots/*` under the hub holds `model.safetensors`, `config.json` and `speech_tokenizer/model.safetensors`; the hub is `HF_HUB_CACHE`, else `HF_HOME/hub`, else `~/.cache/huggingface/hub`). `diskFreeBytes` comes from `statfsSync(homeDir)` (`bavail * bsize`), null on an error. `downloadedBytes` sums the bytes of the models present.
2. **State**: `installing` while an installation runs; `error` when the last one failed or when three workers died within five minutes (`worker_crashed`); `ready` when the environment and the three models are there; else `missing`.
3. **The worker** starts on the first request (`ensureWorker`): `spawn(python, WORKER_SOURCE_PATH, join(voices.dir, "tmp"))` with `python = join(home, "venv", "bin", "python")`, then `hello` (60 s). Its lines are parsed one by one: a line with the `id` of the request being answered settles it (`resident` is kept from its result); a `log` notice is kept (the last three). Its exit fails the request being answered (`worker_failed`), clears the worker, notes the time of the death, and pumps the queue.
4. **The queue**: `pending` (one) then `queue` (at most eight): a request beyond is refused at once with `engine_busy` (429). `pump()` takes the first when nothing is being answered.
5. **Timeouts**: `hello` 60 s, the rest `requestTimeoutMs` (120 s); the worker is killed, the request fails with `timeout` (504).
6. **The idle time**: after each answer a timer of `idleUnloadMs` (30 minutes) sends `unload` without a model. The worker stays.
7. **`synthesize(request)`**: the text is checked (1 to 1000 characters once trimmed); `environment` absent gives `engine_missing`; the model of the request absent gives `model_missing` (the disk is read again at most every 5 s); the params follow the kind (the language through `TTS_LANGUAGE_NAMES`, the seed `request.seed ?? randomSeed()`, the instruction `null` when empty); after the answer the WAV is read from `result.path`, which must start with `join(voices.dir, "tmp") + sep`, then deleted.
8. **`speak`**: `draft` given: its name is checked with `isTtsDraftName` (`bad_request`), its WAV read through `voices.draftWavPath` and its metadata through `voices.draftMeta` (`draft_missing` when either is missing), and the request is `designed` with that path as reference and `TTS_REFERENCE_TEXT[meta.language]` as text of reference. Otherwise the voice is `parseTtsVoice(voice ?? settings().ttsVoice)`: a preset gives the speaker and `settings().ttsInstruct || null`; a created one is found in `voices.list()` (`not_found`), with `voices.samplePath(id)` as reference (absent: `not_found`).
9. **`design`**: the description is checked (1 to 400), the seed drawn, the text is `TTS_REFERENCE_TEXT[language]`, the request is `design`; the audio goes to `voices.writeDraft`, which returns the name of the draft.
10. **`prewarm`**: nothing when `voiceMode` is not `qwen` (it sends `unload` instead, when a worker lives); nothing when the engine is not installed or the model of the current voice is absent; a `load` of the model of the current voice otherwise, in the background. An error is kept for the status and never thrown.
11. **`stop`**: the install is cancelled, the worker is told `quit` then killed, the requests waiting fail with `worker_failed`.
12. **`validateTtsSettingsPatch`**: the sentences of the test, exactly (`voiceMode must be local, qwen or cloud`, `ttsVoice must be a text`, `Unknown voice: <value>`, `ttsInstruct must be a text`, `ttsInstruct is longer than 200 characters`).

- [ ] **Step 4: Run the tests**

Run: `bun test ./packages/daemon/tests/tts-engine.test.ts`
Expected: all pass.
Run: `bun run --cwd packages/daemon typecheck`
Expected: clean.

---

### Task 4: The installer

**Files:**
- Create: `packages/daemon/src/tts-install.ts`
- Create: `packages/daemon/tests/tts-install.test.ts`
- Modify: `packages/daemon/src/tts.ts` (`modelPresent`, the hub and the free bytes come from the installer; `install` and `cancelInstall` call it)

**Interfaces:**
- Produces:

```ts
export interface CommandRunner { run(command: string[], options: { cwd?: string; env?: Record<string, string> }): Promise<{ code: number; stdout: string; stderr: string }> }

/** The folder of the cache of Hugging Face: HF_HUB_CACHE, else HF_HOME/hub, else ~/.cache/huggingface/hub. */
export function hfHubDir(env: Record<string, string | undefined> = process.env, homeDir: string = homedir()): string;
/** The bytes a model takes on the disk, 0 when absent: its real files counted once (the cache of Hugging Face 2.8 keeps the contents in a store shared by every repository and links to them; a download in progress is a regular `.incomplete` file beside them). */
export function modelBytesOnDisk(repo: string, hub: string): number;
export function modelPresent(repo: string, hub: string): boolean;
export function freeDiskBytes(folder: string): number | null;
/** Where uv is, or null. */
export function findUv(env: Record<string, string | undefined>, homeDir: string, exists: (path: string) => boolean = existsSync): string | null;
export function environmentReady(engineHome: string): boolean;
export function environmentVersion(engineHome: string): string | null;

export interface InstallContext {
  engineHome: string;
  workerSource: string;
  models: readonly TtsModelSpec[];
  hub: string;
  homeDir: string;
  run: CommandRunner;
  readWorkerSource: () => Promise<string>;
  onProgress: (progress: TtsProgress) => void;
  cancel: AbortSignal;
  /** Kills the command running when `cancel` fires. */
  kill: () => void;
  /** The free bytes, by default those of the home; a test gives its own. */
  freeBytes?: () => number | null;
}

/** Throws TtsError with the code of the step that failed. Resolves when the three models are on the disk. */
export async function installEngine(ctx: InstallContext): Promise<void>;
```

- [ ] **Step 1: Write the failing test**

Create `packages/daemon/tests/tts-install.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TTS_MODELS, TTS_TOTAL_BYTES } from "@thinnytt/shared";
import { type CommandRunner, findUv, freeDiskBytes, hfHubDir, installEngine, modelBytesOnDisk, modelPresent } from "../src/tts-install";

/** Plays the commands on a temporary home: what a step would write is written there. */
class FakeRunner implements CommandRunner {
  commands: string[][] = [];
  fail: { match: string; code: number; stderr: string } | null = null;
  holdOn: string | null = null;
  killed = false;
  private held: (() => void) | null = null;
  constructor(
    private home: string,
    private hub: string,
  ) {}

  kill() {
    this.killed = true;
    this.held?.();
    this.held = null;
  }

  async run(command: string[], _options: { cwd?: string; env?: Record<string, string> }) {
    this.commands.push(command);
    const joined = command.join(" ");
    if (this.fail && joined.includes(this.fail.match)) {
      return { code: this.fail.code, stdout: "", stderr: this.fail.stderr };
    }
    if (this.holdOn && joined.includes(this.holdOn)) {
      await new Promise<void>((resolve) => {
        this.held = resolve;
      });
      return { code: null as unknown as number, stdout: "", stderr: "" };
    }
    const file = (path: string, content: string | Buffer = "") => {
      mkdirSync(join(path, ".."), { recursive: true });
      writeFileSync(path, content);
    };
    if (joined.includes("uv venv")) file(join(this.home, "venv", "bin", "python"));
    if (joined.includes("uv pip install")) {
      file(join(this.home, "venv", "lib", "python3.12", "site-packages", "mlx_audio", "__init__.py"));
      file(join(this.home, "venv", "lib", "python3.12", "site-packages", "mlx_audio-0.6.12.dist-info", "METADATA"));
    }
    if (command.includes("--download")) {
      const key = command[command.indexOf("--download") + 1]!;
      const spec = TTS_MODELS.find((m) => m.key === key)!;
      const snap = join(this.hub, `models--${spec.repo.replace("/", "--")}`, "snapshots", "abc");
      mkdirSync(join(snap, "speech_tokenizer"), { recursive: true });
      writeFileSync(join(snap, "model.safetensors"), Buffer.alloc(16));
      writeFileSync(join(snap, "config.json"), "{}");
      writeFileSync(join(snap, "speech_tokenizer", "model.safetensors"), Buffer.alloc(16));
      const blobs = join(this.hub, `models--${spec.repo.replace("/", "--")}`, "blobs");
      mkdirSync(blobs, { recursive: true });
      writeFileSync(join(blobs, "aaa"), Buffer.alloc(1));
    }
    return { code: 0, stdout: "", stderr: "" };
  }
}

function fixture() {
  const home = mkdtempSync(join(tmpdir(), "thinny-tts-install-"));
  const hub = join(home, "cache", "hub");
  mkdirSync(hub, { recursive: true });
  const engineHome = join(home, ".thinnytt", "tts-engine");
  mkdirSync(engineHome, { recursive: true });
  const runner = new FakeRunner(engineHome, hub);
  const progress: string[] = [];
  const controller = new AbortController();
  const ctx = (extra: Record<string, unknown> = {}) => ({
    engineHome,
    workerSource: join(engineHome, "qwen_worker.py"),
    models: TTS_MODELS,
    hub,
    homeDir: home,
    run: runner,
    readWorkerSource: async () => "# worker\n",
    onProgress: (p: { label: string; fraction: number }) => progress.push(`${p.label}:${p.fraction.toFixed(2)}`),
    cancel: controller.signal,
    kill: () => runner.kill(),
    ...extra,
  });
  return { home, hub, engineHome, runner, progress, controller, ctx, cleanup: () => rmSync(home, { recursive: true, force: true }) };
}

describe("the installer of the engine", () => {
  test("the cache of Hugging Face follows its variables", () => {
    expect(hfHubDir({ HF_HUB_CACHE: "/a" }, "/h")).toBe("/a");
    expect(hfHubDir({ HF_HOME: "/b" }, "/h")).toBe(join("/b", "hub"));
    expect(hfHubDir({}, "/h")).toBe(join("/h", ".cache", "huggingface", "hub"));
  });

  test("uv is looked for in PATH and in three folders", () => {
    const known = new Set(["/Users/x/.local/bin/uv"]);
    expect(findUv({ PATH: "/usr/bin:/bin" }, "/Users/x", (p) => known.has(p))).toBe("/Users/x/.local/bin/uv");
    expect(findUv({ PATH: "/opt/tools:/bin" }, "/Users/x", (p) => p === "/opt/tools/uv")).toBe("/opt/tools/uv");
    expect(findUv({ PATH: "/bin" }, "/Users/x", () => false)).toBeNull();
  });

  test("a model is on the disk when its snapshot holds its three files", () => {
    const f = fixture();
    const repo = TTS_MODELS[0]!.repo;
    try {
      expect(modelPresent(repo, f.hub)).toBe(false);
      expect(modelBytesOnDisk(repo, f.hub)).toBe(0);
      const snap = join(f.hub, `models--${repo.replace("/", "--")}`, "snapshots", "abc");
      mkdirSync(join(snap, "speech_tokenizer"), { recursive: true });
      writeFileSync(join(snap, "model.safetensors"), Buffer.alloc(1000));
      writeFileSync(join(snap, "config.json"), "{}");
      expect(modelPresent(repo, f.hub)).toBe(false); // the speech tokenizer lacks
      writeFileSync(join(snap, "speech_tokenizer", "model.safetensors"), Buffer.alloc(500));
      expect(modelPresent(repo, f.hub)).toBe(true);
      expect(modelBytesOnDisk(repo, f.hub)).toBeGreaterThanOrEqual(1500);
    } finally {
      f.cleanup();
    }
  });

  test("the free bytes are a number", () => {
    expect(freeDiskBytes(tmpdir())).toBeGreaterThan(0);
  });

  test("it installs everything in order, writes the worker, then nothing more the second time", async () => {
    const f = fixture();
    try {
      await installEngine(f.ctx());
      expect(f.runner.commands.filter((c) => c.join(" ").includes("uv venv"))).toHaveLength(1);
      expect(f.runner.commands.filter((c) => c.join(" ").includes("uv pip install"))).toHaveLength(1);
      expect(f.runner.commands.filter((c) => c.includes("--download"))).toHaveLength(3);
      expect(f.progress[0]).toMatch(/^environment:/);
      expect(f.progress[f.progress.length - 1]).toBe("download:1.00");
      expect(readFileSync(f.ctx().workerSource as string, "utf8")).toBe("# worker\n");
      expect(modelPresent(TTS_MODELS[2]!.repo, f.hub)).toBe(true);
      const before = f.runner.commands.length;
      await installEngine(f.ctx());
      expect(f.runner.commands.slice(before)).toHaveLength(0);
    } finally {
      f.cleanup();
    }
  });

  test("a step that fails names its code and keeps what was done before", async () => {
    const f = fixture();
    try {
      f.runner.fail = { match: "uv pip install", code: 1, stderr: "no network" };
      await expect(installEngine(f.ctx())).rejects.toMatchObject({ code: "package_failed", message: expect.stringContaining("no network") });
      f.runner.fail = null;
      await installEngine(f.ctx());
      expect(f.runner.commands.filter((c) => c.join(" ").includes("uv venv"))).toHaveLength(1);
      expect(modelPresent(TTS_MODELS[0]!.repo, f.hub)).toBe(true);
    } finally {
      f.cleanup();
    }
  });

  test("the installation is cancelled while a model downloads", async () => {
    const f = fixture();
    try {
      f.runner.holdOn = "--download";
      const run = installEngine(f.ctx());
      await new Promise((resolve) => setTimeout(resolve, 30));
      f.controller.abort();
      await expect(run).rejects.toMatchObject({ code: "install_cancelled" });
      expect(f.runner.killed).toBe(true);
    } finally {
      f.cleanup();
    }
  });
});
```

`TTS_TOTAL_BYTES` is used by the installer for the progress (the import stays in the test if the test asserts the total once: `expect(TTS_TOTAL_BYTES).toBeGreaterThan(9e9)`).

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test ./packages/daemon/tests/tts-install.test.ts`
Expected: FAIL (the module is missing).

- [ ] **Step 3: Write `packages/daemon/src/tts-install.ts`**

The steps of the spec, in order, each one skipped when its work is already done:

1. `uv = findUv(process.env, ctx.homeDir)`: null gives `TtsError("uv_missing", "uv is missing: install it from https://astral.sh/uv, then try again", 503)`.
2. `needed = TTS_TOTAL_BYTES - downloaded`; `freeDiskBytes(ctx.homeDir) < needed + 1 GB` gives `disk_full` with both numbers in GB (`gigabytes`).
3. `venv/bin/python` absent: `run([uv, "venv", "--python", "3.12", join(engineHome, "venv")])`: a code other than 0 gives `python_unavailable` with the last line of stderr. (The gate is the Python binary, not `environmentReady`: a venv that exists but lacks the package must not be created again.)
4. `environmentVersion(ctx.engineHome) !== TTS_MLX_AUDIO_VERSION`: `run([uv, "pip", "install", "--python", python, `mlx-audio==${TTS_MLX_AUDIO_VERSION}`], { env: { VIRTUAL_ENV: join(engineHome, "venv") } })`: `package_failed`.
5. The worker: `const source = await ctx.readWorkerSource()`; written through a temp file and a rename to `join(engineHome, "qwen_worker.py")` when the file is absent or differs.
6. For each model absent: `onProgress({ step: "download", label: model.label, fraction, bytes, totalBytes: TTS_TOTAL_BYTES })` every 500 ms while `run([python, workerPath, "--download", model.key])` goes; `cancel.aborted` kills the command (the context gets `kill: () => void`) and throws `install_cancelled`; a code other than 0 gives `download_failed`.
7. The models are read again: one absent gives `download_failed`.

The progress of the environment is a tenth of the whole (`label` "Python" then "mlx-audio"), the downloads the rest, by the bytes measured.

`environmentVersion` reads the name of the folder `mlx_audio-<version>.dist-info` in `site-packages`.

`environmentReady`: `venv/bin/python` exists and a `site-packages/mlx_audio` folder exists under any `venv/lib/python3.*`.

- [ ] **Step 4: Wire the installer in `TtsEngine`**

`install()`: throws `install_running` (409) when one runs; sets `installing`, clears `error`; calls `installEngine` with the context above (`readWorkerSource: () => Bun.file(WORKER_SOURCE_PATH).text()`, `run: options.run ?? bunRunner` where `bunRunner` runs with `Bun.spawn` and collects stdout and stderr), each progress kept and sent to `onStatus`; then `refreshStatus()`, `void this.prewarm()`; an error is kept in `error` (code and message) and rethrown as `TtsError(code, message, code === "install_cancelled" ? 409 : 503)`.

`cancelInstall()`: aborts the controller of the installation in course.

- [ ] **Step 5: Run the tests**

Run: `bun test ./packages/daemon/tests/tts-install.test.ts ./packages/daemon/tests/tts-engine.test.ts`
Expected: all pass.
Run: `bun run --cwd packages/daemon typecheck`
Expected: clean.

---

### Task 5: The created voices

**Files:**
- Create: `packages/daemon/src/tts-voices.ts`
- Create: `packages/daemon/tests/tts-voices.test.ts`
- Modify: `packages/daemon/src/db.ts` (the table `tts_voices` and its three methods)
- Modify: `packages/daemon/tests/support/ttsEngine.ts` (the real store replaces the object of Task 3)

**Interfaces:**
- Produces:

```ts
export class TtsVoiceStore implements TtsVoiceStoreLike {
  constructor(db: ThinnyDatabase, dir: string);   // dir = <homeDir>/.thinnytt/tts
  readonly dir: string;
  list(): TtsDesignedVoice[];
  /** Keeps a draft under a name: its WAV moves to voices/<id>.wav, its row is written. */
  create(input: { name: string; draft: string; now?: string }): Promise<TtsDesignedVoice>;
  remove(id: string): Promise<boolean>;
  samplePath(id: string): string | null;
  draftWavPath(draft: string): string | null;
  draftMeta(draft: string): TtsDraftMeta | null;
  writeDraft(input: { seed: number; language: ResolvedLanguage; audio: Uint8Array; description: string; createdAt: string }): string;
  /** The drafts older than a day are deleted. Returns how many. */
  cleanDrafts(now?: number): number;
}

export function voiceNameProblem(name: string): string | null;   // null, or "the name must have 1 to 40 characters"
export function descriptionProblem(text: string): string | null; // null, or "the description must have 1 to 400 characters"
```

On `ThinnyDatabase`: `listTtsVoices(): TtsDesignedVoice[]`, `createTtsVoice(row): TtsDesignedVoice`, `deleteTtsVoice(id: string): boolean`.

- [ ] **Step 1: Write the failing test**

Create `packages/daemon/tests/tts-voices.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ThinnyDatabase } from "../src/db";
import { TtsVoiceStore, descriptionProblem, voiceNameProblem } from "../src/tts-voices";

describe("the created voices", () => {
  test("a name and a description pass or are refused", () => {
    expect(voiceNameProblem("Ma voix")).toBeNull();
    expect(voiceNameProblem("  ")).toBe("the name must have 1 to 40 characters");
    expect(voiceNameProblem("x".repeat(41))).toBe("the name must have 1 to 40 characters");
    expect(descriptionProblem("Une voix grave.")).toBeNull();
    expect(descriptionProblem("")).toBe("the description must have 1 to 400 characters");
  });

  test("a draft is written, read, kept under a name, listed, and forgotten", async () => {
    const home = mkdtempSync(join(tmpdir(), "thinny-tts-voices-"));
    const db = new ThinnyDatabase(":memory:");
    const store = new TtsVoiceStore(db, join(home, "tts"));
    try {
      const audio = new Uint8Array(44);
      const draft = store.writeDraft({ seed: 77, language: "fr", audio, description: "Une voix grave.", createdAt: "2026-12-17T10:00:00.000Z" });
      expect(draft).toBe("77-fr");
      expect(readFileSync(store.draftWavPath("77-fr")!, "bytes")).toEqual(audio);
      expect(store.draftMeta("77-fr")).toEqual({ seed: 77, description: "Une voix grave.", language: "fr", createdAt: "2026-12-17T10:00:00.000Z" });
      expect(store.draftMeta("../77-fr")).toBeNull();
      expect(store.draftMeta("78-fr")).toBeNull();

      const voice = await store.create({ name: "Grave", draft: "77-fr", now: "2026-12-17T10:05:00.000Z" });
      expect(voice).toMatchObject({ name: "Grave", description: "Une voix grave.", language: "fr", seed: 77, createdAt: "2026-12-17T10:05:00.000Z" });
      expect(store.draftWavPath("77-fr")).toBeNull();
      expect(readFileSync(store.samplePath(voice.id)!, "bytes")).toEqual(audio);
      expect(db.listTtsVoices().map((v) => v.id)).toEqual([voice.id]);
      expect(store.list()).toHaveLength(1);

      await expect(store.create({ name: "Encore", draft: "77-fr" })).rejects.toMatchObject({ code: "draft_missing" });
      await expect(store.create({ name: "  ", draft: "78-fr" })).rejects.toMatchObject({ code: "bad_request" });

      expect(await store.remove(voice.id)).toBe(true);
      expect(existsSync(join(home, "tts", "voices", `${voice.id}.wav`))).toBe(false);
      expect(db.listTtsVoices()).toEqual([]);
      expect(await store.remove(voice.id)).toBe(false);
    } finally {
      db.close();
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("the drafts older than a day are deleted, the others stay", () => {
    const home = mkdtempSync(join(tmpdir(), "thinny-tts-voices-"));
    const db = new ThinnyDatabase(":memory:");
    const store = new TtsVoiceStore(db, join(home, "tts"));
    try {
      const now = Date.parse("2026-12-17T12:00:00.000Z");
      store.writeDraft({ seed: 1, language: "fr", audio: new Uint8Array(4), description: "a", createdAt: new Date(now - 25 * 3600_000).toISOString() });
      store.writeDraft({ seed: 2, language: "en", audio: new Uint8Array(4), description: "b", createdAt: new Date(now - 3600_000).toISOString() });
      expect(store.cleanDrafts(now)).toBe(1);
      expect(store.draftMeta("1-fr")).toBeNull();
      expect(store.draftMeta("2-en")).not.toBeNull();
    } finally {
      db.close();
      rmSync(home, { recursive: true, force: true });
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test ./packages/daemon/tests/tts-voices.test.ts`
Expected: FAIL.

- [ ] **Step 3: The table in `packages/daemon/src/db.ts`**

In the schema, after the table `remote_devices` (read the lines again right before the edit):

```sql
      CREATE TABLE IF NOT EXISTS tts_voices (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        language TEXT NOT NULL,
        seed INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
```

Three methods at the end of the class (bound parameters):

```ts
  /** The voices created from a description, the newest first. */
  public listTtsVoices(): TtsDesignedVoice[] {
    return this.db
      .query<{ id: string; name: string; description: string; language: string; seed: number; created_at: string }, []>(
        "SELECT id, name, description, language, seed, created_at FROM tts_voices ORDER BY created_at DESC",
      )
      .all()
      .map((row) => ({
        id: row.id,
        name: row.name,
        description: row.description,
        language: row.language === "en" ? "en" : "fr",
        seed: row.seed,
        createdAt: row.created_at,
      }));
  }

  public createTtsVoice(row: { id: string; name: string; description: string; language: "fr" | "en"; seed: number; createdAt: string }): TtsDesignedVoice {
    this.db
      .query("INSERT INTO tts_voices (id, name, description, language, seed, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(row.id, row.name, row.description, row.language, row.seed, row.createdAt);
    return { ...row };
  }

  public deleteTtsVoice(id: string): boolean {
    return this.db.query("DELETE FROM tts_voices WHERE id = ?").run(id).changes > 0;
  }
```

`TtsDesignedVoice` is imported as a type from `@thinnytt/shared` (the import that exists gains a name).

- [ ] **Step 4: Write `packages/daemon/src/tts-voices.ts`**

- `dir` is made (`voices`, `drafts`, `tmp`) at the construction.
- `writeDraft`: `<dir>/drafts/<seed>-<language>.wav` and `.json` (`{ seed, description, language, createdAt }`), the name from `isTtsDraftName`. Returns the name.
- `draftWavPath` and `draftMeta`: a name that is not a draft, or whose files are gone, give null. The path is always `join(dir, "drafts", name + ".wav")`: nothing of a request enters it unchecked.
- `create`: the name is checked first (`bad_request`), then the draft must exist (`draft_missing`); the id is `crypto.randomUUID()`; the WAV moves to `<dir>/voices/<id>.wav` (written before the row: a row without its file never exists); the sidecar is deleted; the row is written with the date of `now` or of the clock.
- `remove`: the row first, then the file.
- `cleanDrafts`: the sidecars older than a day, with their WAV.

- [ ] **Step 5: The support file uses the real store**

In `packages/daemon/tests/support/ttsEngine.ts`, the object of Task 3 gives way to `new TtsVoiceStore(new ThinnyDatabase(":memory:"), join(dir, "tts"))`; the test of the engine inserts its voice with `made.db.createTtsVoice({ id: "ab12", name: "Essai", description: "d", language: "fr", seed: 3, createdAt: "..." })` and writes its sample with `writeFileSync(made.voices.samplePath("ab12")!, ...)`, or through a small helper of the support file `seedVoice(made, { id })`.

- [ ] **Step 6: Run the tests**

Run: `bun test ./packages/daemon/tests/tts-voices.test.ts ./packages/daemon/tests/tts-engine.test.ts`
Expected: all pass.
Run: `bun run --cwd packages/daemon typecheck`
Expected: clean.

---

### Task 6: The routes, the settings, the server

**Files:**
- Create: `packages/daemon/src/tts-routes.ts`
- Create: `packages/daemon/tests/tts-routes.test.ts`
- Create: `packages/daemon/tests/tts-settings.test.ts`
- Modify: `packages/daemon/src/server.ts`, `packages/daemon/src/remote-access.ts`, `packages/daemon/tests/support/quietServer.ts`

**Interfaces:**
- Consumes: `TtsEngine`, `TtsVoiceStore`, `validateTtsSettingsPatch` (Tasks 3 to 5).
- Produces:

```ts
export interface TtsRouteContext {
  engine: TtsEngine;
  /** The voices of the engine, to forget one. */
  voices: TtsVoiceStore;
  currentVoice: () => string;
  currentLanguage: () => ResolvedLanguage;
  setCurrentVoice: (voice: string) => void;
  json: (body: unknown, status?: number) => Response;
  parseJson: (req: Request) => Promise<Record<string, unknown>>;
  audio: (bytes: Uint8Array, status?: number) => Response;
}
/** The routes under /api/tts. Answers null when the path is not one of them. */
export async function handleTtsRoute(ctx: TtsRouteContext, req: Request, method: string, pathname: string): Promise<Response | null>;
```

- [ ] **Step 1: Write the failing tests**

`packages/daemon/tests/support/quietServer.ts` gets an option `tts?: { fake: FakeWorker; markReady(keys: TtsModelKey[]): void; starts: number }` built on a temporary folder with a fake worker; `QuietServer` gains `tts: TtsEngine` and `ttsFake: FakeWorker`. `stop()` stops the engine and removes its folder. Read the file again right before each edit: it belongs to the other session too.

Create `packages/daemon/tests/tts-routes.test.ts`:

```ts
import { afterEach, describe, expect, test } from "bun:test";
import { startQuietServer, type QuietServer } from "./support/quietServer";

describe("the routes of the voice", () => {
  let server: QuietServer | null = null;
  afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test("the state of the engine, then a synthesis refused while nothing is installed", async () => {
    server = await startQuietServer();
    const status = ((await (await server.call("GET", "/api/tts")).json()) as { status: { state: string; models: Record<string, unknown>; voices: unknown[] } }).status;
    expect(status.state).toBe("missing");
    expect(Object.keys(status.models).sort()).toEqual(["base", "custom_voice", "voice_design"]);
    expect(status.voices).toEqual([]);
    const refused = await server.call("POST", "/api/tts/synthesize", { text: "Bonjour." });
    expect(refused.status).toBe(503);
    expect(((await refused.json()) as { code: string }).code).toBe("engine_missing");
    expect((await server.call("POST", "/api/tts/synthesize", { text: "" })).status).toBe(400);
    expect((await server.call("POST", "/api/tts/synthesize", { text: "x".repeat(1001) })).status).toBe(400);
  });

  test("a sentence with the current voice, an attempt, its audio, and the attempt kept", async () => {
    server = await startQuietServer();
    server.markTtsReady(["voice_design", "base"]);
    server.db.updateSettings({ voiceMode: "qwen", ttsVoice: "preset:serena", ttsInstruct: "Calme." });
    const spoken = await server.call("POST", "/api/tts/synthesize", { text: "Bonjour.", language: "fr" });
    expect(spoken.status).toBe(200);
    expect(spoken.headers.get("content-type")).toContain("audio/wav");
    expect(Number(spoken.headers.get("x-thinny-tts-duration-ms"))).toBeGreaterThan(0);
    expect((await spoken.arrayBuffer()).byteLength).toBeGreaterThan(40);
    expect(server.ttsFake.requests.find((r) => r.method === "synthesize")?.params).toMatchObject({ speaker: "serena", instruct: "Calme.", language: "French" });

    const attempt = await server.call("POST", "/api/tts/design", { description: "Une voix grave.", language: "fr" });
    expect(attempt.status).toBe(201);
    const draft = (await attempt.json()) as { draft: string; seed: number; durationMs: number };
    expect(draft.draft).toMatch(/^[1-9][0-9]*-fr$/);
    const audio = await server.call("GET", `/api/tts/drafts/${draft.draft}.wav`);
    expect(audio.headers.get("content-type")).toContain("audio/wav");
    expect((await server.call("GET", "/api/tts/drafts/1-fr.wav")).status).toBe(404);
    expect((await server.call("POST", "/api/tts/design", { description: "" })).status).toBe(400);

    const kept = await server.call("POST", "/api/tts/voices", { name: "Grave", draft: draft.draft });
    expect(kept.status).toBe(201);
    const voice = ((await kept.json()) as { voice: { id: string; description: string } }).voice;
    expect(voice.description).toBe("Une voix grave.");
    expect((await server.call("POST", "/api/tts/voices", { name: "Encore", draft: draft.draft })).status).toBe(404);
    expect((await server.call("POST", "/api/tts/synthesize", { text: "Un essai.", language: "fr", draft: "9-fr" })).status).toBe(404);
  });

  test("a kept voice: its sample, speaking with it, the list, forgetting it resets the current voice", async () => {
    server = await startQuietServer();
    server.markTtsReady(["voice_design", "base"]);
    server.db.updateSettings({ voiceMode: "qwen", ttsVoice: "preset:vivian" });
    const draft = ((await (await server.call("POST", "/api/tts/design", { description: "Une voix grave." })).json()) as { draft: string }).draft;
    const voice = ((await (await server.call("POST", "/api/tts/voices", { name: "Grave", draft })).json()) as { voice: { id: string } }).voice;
    const sample = await server.call("GET", `/api/tts/voices/${voice.id}/sample.wav`);
    expect(sample.headers.get("content-type")).toContain("audio/wav");

    server.db.updateSettings({ ttsVoice: `designed:${voice.id}` });
    const spoken = await server.call("POST", "/api/tts/synthesize", { text: "Bonjour.", language: "fr" });
    expect(spoken.status).toBe(200);
    expect(spoken.headers.get("x-thinny-tts-model")).toBe("base");
    expect(server.ttsFake.requests.filter((r) => r.method === "synthesize").at(-1)?.params).toMatchObject({ model: "base" });

    const list = ((await (await server.call("GET", "/api/tts/voices")).json()) as { voices: Array<{ id: string }> }).voices;
    expect(list.map((v) => v.id)).toEqual([voice.id]);
    const forgotten = await server.call("DELETE", `/api/tts/voices/${voice.id}`);
    expect(forgotten.status).toBe(200);
    expect(server.db.getSettings().ttsVoice).toBe("preset:vivian");
    expect((await server.call("DELETE", `/api/tts/voices/${voice.id}`)).status).toBe(404);
    expect((await server.call("GET", "/api/tts/voices/nope/sample.wav")).status).toBe(404);
  });

  test("the installation: started, running, refused twice, cancelled", async () => {
    server = await startQuietServer();
    server.ttsFake.installResult = "never";
    const started = await server.call("POST", "/api/tts/install");
    expect(started.status).toBe(202);
    expect((await server.call("POST", "/api/tts/install")).status).toBe(409);
    expect(((await (await server.call("GET", "/api/tts")).json()) as { status: { installing: boolean } }).status.installing).toBe(true);
    expect((await server.call("DELETE", "/api/tts/install")).status).toBe(200);
    expect(((await (await server.call("GET", "/api/tts")).json()) as { status: { installing: boolean } }).status.installing).toBe(false);
  });
});
```

In the support file of the server, `install` of the injected engine is replaced for the tests: it answers at once when `installResult` is `ok`, and waits until `cancelInstall` when it is `never`.

Create `packages/daemon/tests/tts-settings.test.ts`:

```ts
import { afterEach, describe, expect, test } from "bun:test";
import { isRemotePathAllowed } from "../src/remote-access";
import { startQuietServer, type QuietServer } from "./support/quietServer";

describe("the settings of the voice", () => {
  let server: QuietServer | null = null;
  afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test("the three fields are read with their defaults and refused when wrong", async () => {
    server = await startQuietServer();
    const settings = ((await (await server.call("GET", "/api/settings")).json()) as { settings: { voiceMode: string; ttsVoice: string; ttsInstruct: string } }).settings;
    expect(settings).toMatchObject({ voiceMode: "local", ttsVoice: "preset:vivian", ttsInstruct: "" });
    const ok = await server.call("PATCH", "/api/settings", { voiceMode: "qwen", ttsVoice: "preset:ryan", ttsInstruct: "Calme." });
    expect(ok.status).toBe(200);
    expect(server.db.getSettings()).toMatchObject({ voiceMode: "qwen", ttsVoice: "preset:ryan", ttsInstruct: "Calme." });
    const bad = await server.call("PATCH", "/api/settings", { ttsVoice: "preset:nobody" });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toBe("Unknown voice: preset:nobody");
    expect(server.db.getSettings().ttsVoice).toBe("preset:ryan");
  });

  test("a phone is refused everything under /api/tts", async () => {
    server = await startQuietServer();
    expect(isRemotePathAllowed("GET", "/api/tts")).toBe(false);
    expect(isRemotePathAllowed("POST", "/api/tts/synthesize")).toBe(false);
    expect(isRemotePathAllowed("GET", "/api/settings")).toBe(true);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun test ./packages/daemon/tests/tts-routes.test.ts ./packages/daemon/tests/tts-settings.test.ts`
Expected: FAIL (`/api/tts` answers 404).

- [ ] **Step 3: Write `packages/daemon/src/tts-routes.ts`**

- The path is matched by a switch on the method and a regex; anything else answers null.
- Every call to the engine catches `TtsError` and answers `json({ error: message, code }, status)`; an unknown exception answers `json({ error: "The voice engine failed", code: "internal" }, 500)`.
- `synthesize`: `{ text, language?, voice?, draft? }`; the language is `fr` or `en`, else `ctx.currentLanguage()`; the answer is `audio(wav)` with `X-Thinny-Tts-Duration-Ms`, `X-Thinny-Tts-Elapsed-Ms` and `X-Thinny-Tts-Model`.
- `design`: 201 with `{ draft, seed, durationMs, elapsedMs }`.
- `GET /api/tts/drafts/<name>.wav`: the name is checked with `isTtsDraftName`, the file read through `voices.draftWavPath`, 404 when absent.
- `voices`: the list; `POST` gives 201 or the error of the store (`bad_request` 400, `draft_missing` 404); `DELETE` forgets and, when the voice was the current one, `setCurrentVoice(DEFAULT_TTS_VOICE)`.
- `GET /api/tts/voices/<id>/sample.wav`: the id is checked with `/^[A-Za-z0-9-]{1,64}$/`, 404 when the sample is absent.
- `install`: `engine.install()` started without being awaited (its rejection is caught: the engine keeps the error in its status); `install_running` gives 409. `DELETE`: `engine.cancelInstall()` then 200 `{ cancelled: true }`.
- `GET /api/tts`: `{ status: engine.refreshStatus() }`.

- [ ] **Step 4: Wire `packages/daemon/src/server.ts`**

Seven hunks, each read again right before the edit:

1. The imports: `TtsEngine`, `validateTtsSettingsPatch` from `./tts`; `TtsVoiceStore` from `./tts-voices`; `handleTtsRoute` from `./tts-routes`; `DEFAULT_TTS_VOICE` is not needed here.
2. `DaemonServerOptions` gains `/** The engine of the voice. Built on the home of the owner when absent. */ tts?: TtsEngine;` and `DaemonServerHandle` gains `tts: TtsEngine`.
3. After the orchestrator exists:

```ts
  const tts =
    options.tts ??
    new TtsEngine({
      homeDir: homedir(),
      voices: new TtsVoiceStore(orchestrator.db, join(homedir(), ".thinnytt", "tts")),
      settings: () => orchestrator.db.getSettings(),
    });
```

4. Before `// Voice endpoints`:

```ts
  const ttsResponse = await handleTtsRoute(
    {
      engine: tts,
      voices: tts.voices as TtsVoiceStore,
      currentVoice: () => orchestrator.db.getSettings().ttsVoice,
      currentLanguage: () => orchestrator.db.getSettings().language,
      setCurrentVoice: (voice) => void orchestrator.updateSettings({ ttsVoice: voice }),
      json: (body, status) => jsonResponse(req, body, status),
      parseJson: (request) => parseJsonBody(request),
      audio: (bytes, status = 200) =>
        new Response(bytes, { status, headers: { "Content-Type": "audio/wav", ...corsHeaders(req) } }),
    },
    req,
    method,
    pathname,
  );
  if (ttsResponse) return ttsResponse;
```

5. In `PATCH /api/settings`, before the patch is applied:

```ts
    const ttsProblem = validateTtsSettingsPatch(body);
    if (ttsProblem) {
      return jsonResponse(req, { error: ttsProblem }, 400);
    }
```

and after `const updated = orchestrator.updateSettings(body);`:

```ts
    if (body.voiceMode !== undefined || body.ttsVoice !== undefined) {
      void tts.prewarm();
    }
```

6. After the server listens (before the `return {`): `void tts.prewarm();` and, once, `tts.voices` cleans its drafts (a call `void tts.cleanDrafts()` on the engine, which calls the store).
7. In `stop`: `await tts.stop();` first.

- [ ] **Step 5: A phone is refused**

In `packages/daemon/src/remote-access.ts`, in `isRemotePathAllowed`, after the line of the connectors:

```ts
  // The engine of the voice is installed and spoken from the Mac alone.
  if (pathname.startsWith("/api/tts")) return false;
```

- [ ] **Step 6: Run the tests**

Run: `bun test ./packages/daemon/tests/tts-routes.test.ts ./packages/daemon/tests/tts-settings.test.ts ./packages/daemon/tests/remote-access.test.ts`
Expected: all pass.
Run: `bun run --cwd packages/daemon typecheck`
Expected: clean.

---

### Task 7: The real engine, the suite, the rehearsal, the deployment

**Files:** none created, beside a section in `README.md`.

- [ ] **Step 1: Prove the real worker on this Mac**

The environment and the three models were installed by hand on his Mac during the design. From the repository:

```bash
cd /Users/anthonybailly/Projects/ThinnyTT && mkdir -p /tmp/thinny-tts-probe && printf '%s\n' '{"id":"1","method":"hello","params":{}}' '{"id":"2","method":"status","params":{}}' '{"id":"3","method":"synthesize","params":{"model":"custom_voice","text":"Bonjour, je suis Thinny.","language":"French","speaker":"vivian","seed":7}}' '{"id":"4","method":"quit","params":{}}' | ~/.thinnytt/tts-engine/venv/bin/python packages/daemon/tts/qwen_worker.py --out /tmp/thinny-tts-probe 2>/tmp/thinny-tts-probe/stderr.log
```

Expected: four lines of JSON; the first `ok` with `mlxAudio: "0.6.12"`; the second with the three models `present: true`; the third `ok` with a `path` under `/tmp/thinny-tts-probe`, a `durationMs` between 1500 and 4000 and an `elapsedMs` under 15000 (the first synthesis compiles the kernels); `afplay` on the WAV plays a voice. Nothing but the protocol on standard output (the logs of the libraries are in `stderr.log`).

- [ ] **Step 2: Run everything**

Run: `bun run typecheck`
Expected: clean on the three packages.
Run: `bun run test`
Expected: all green. If the single run dies at the swap limit of the Mac (`sysctl vm.swapusage`), run the packages apart: `bun test --timeout 20000 ./packages/shared/tests ./packages/ui/tests`, then the daemon by slices of files.
Run: `bun test /Users/anthonybailly/Projects/ThinnyTT/tests/e2e-bundle.test.ts`
Expected: green (on the bundle in service, before the deployment).

- [ ] **Step 3: Add the section of the README**

In `README.md`, after the section on the voice or the settings (search `voice`): a section "Voix Qwen3-TTS (optional)" in the language of the file: what it is (three models of 1.7B in 8 bits, 9.3 GB, run on the Apple chip), what it needs (an Apple Silicon Mac, `uv`, 10 GB free), how to install it (the tab Voix: "Qwen3-TTS" then "Installer"; or `curl -X POST -H "Authorization: Bearer <token>" http://127.0.0.1:47321/api/tts/install`), where it lives (`~/.thinnytt/tts-engine`, the cache of Hugging Face), and how to remove it (delete the two folders).

- [ ] **Step 4: Build and rehearse**

Read `startedAt` in `~/.thinnytt/daemon.json` (through `jq 'del(.token, .hookSecret)'`) and the dates of `dist/ThinnyTT.app/Contents/Resources/thinny-daemon` and of `Contents/Resources/ui`: another session may have built since this plan began. Read also the ledger of the other session (`.superpowers/sdd/2026-12-16-project-steering-2-actions/progress.md` and the ones after): if it is in the middle of a deployment, wait for its end.

```bash
mkdir -p /tmp/thinny-tts-1 && cd /Users/anthonybailly/Projects/ThinnyTT && bun build --compile packages/daemon/src/index.ts --outfile /tmp/thinny-tts-1/thinny-daemon && bun run build:ui
```

Prove the new code is inside the binary:

```bash
/usr/bin/grep -a -c -F "Qwen3-TTS-12Hz-1.7B-Base-8bit" /tmp/thinny-tts-1/thinny-daemon
```

Expected: 1 or more (the worker is embedded).

Rehearse on a fake home (an empty base; nothing of the user is read; the engine says `missing` there):

```bash
mkdir -p /tmp/thinny-tts-1/home && cd /Users/anthonybailly/Projects/ThinnyTT && env -i HOME=/tmp/thinny-tts-1/home PATH=/usr/bin:/bin THINNY_DB_PATH=/tmp/thinny-tts-1/x.sqlite THINNY_PORT=47998 THINNY_TOKEN=tts1-rehearsal THINNY_WRITE_DAEMON_JSON=false THINNY_UI_DIR=dist/ThinnyTT.app/Contents/Resources/ui /tmp/thinny-tts-1/thinny-daemon
```

in the background, then:

```bash
curl -s -H "Authorization: Bearer tts1-rehearsal" http://127.0.0.1:47998/api/tts
curl -s -o /dev/null -w "%{http_code}\n" -X POST -H "Authorization: Bearer tts1-rehearsal" -H "Content-Type: application/json" -d '{"text":"Bonjour."}' http://127.0.0.1:47998/api/tts/synthesize
```

Expected: the state `missing`, then 503. Stop the rehearsal with the task stopper, then delete `/tmp/thinny-tts-1`.

- [ ] **Step 5: Deploy**

Only if no session driven by the daemon is running or waiting: `GET /api/sessions?activeOnly=true` on the live daemon (its token read by `$(jq -r '.token' ~/.thinnytt/daemon.json)`, never printed).

1. `cd /Users/anthonybailly/Projects/ThinnyTT && ditto dist/ThinnyTT.app "dist/backup/ThinnyTT-before-qwen-tts-1-$(date +%Y-%m-%d-%H%M).app"`
2. Stop by pid: the `pid` of `daemon.json` is the daemon; its parent is the shell. `TERM` the shell, then the daemon a second later.
3. `cp /tmp/thinny-tts-1/thinny-daemon dist/ThinnyTT.app/Contents/Resources/thinny-daemon`
4. `rm -rf dist/ThinnyTT.app/Contents/Resources/ui && ditto packages/ui/dist dist/ThinnyTT.app/Contents/Resources/ui`
5. `cd /Users/anthonybailly/Projects/ThinnyTT && bun scripts/build-stamp.ts dist/ThinnyTT.app/Contents/Resources/build.json 0.1.0`
6. `codesign --force --deep --sign - --requirements '=designated => identifier "com.thinnytt.app"' dist/ThinnyTT.app`
7. `open dist/ThinnyTT.app`

- [ ] **Step 6: Verify what runs**

- `curl -s http://127.0.0.1:47321/health` answers a `build.builtAt` within minutes.
- On the live daemon, the token read by `$(jq -r '.token' ~/.thinnytt/daemon.json)` in a shell variable, never printed:
  - `GET /api/tts`: the state `ready` (the real home has the environment and the three models), `environment: true`, the three models present, `diskFreeBytes` a number.
  - `PATCH /api/settings {"ttsVoice":"preset:serena"}`: 200; with `preset:nobody`: 400.
  - `POST /api/tts/synthesize {"text":"Bonjour, je suis Thinny.","language":"fr"}`: 200, `audio/wav`, a duration over 1500 ms, in under 30 s (the model loads at the first call). `afplay` on the file plays a voice.
  - `POST /api/tts/design {"description":"Une voix de femme chaleureuse et posée.","language":"fr"}`: 201; `GET` the draft: `audio/wav`; `POST /api/tts/voices {"name":"Essai","draft":...}`: 201; `PATCH /api/settings {"ttsVoice":"designed:<id>"}`; `POST /api/tts/synthesize`: 200 with `X-Thinny-Tts-Model: base`; then `DELETE /api/tts/voices/<id>`: 200 and the setting comes back to `preset:serena`.
  - `GET /api/settings`: `voiceMode` is still `local` (the shell of plan 2 is not there yet: nothing is spoken with Qwen3-TTS until it is).
- `bun test /Users/anthonybailly/Projects/ThinnyTT/tests/e2e-bundle.test.ts`: green.
- Delete `/tmp/thinny-tts-probe` and `/tmp/thinny-tts-1`. Keep the backup until he has seen the tab.

- [ ] **Step 7: Tell him**

In French: what the engine does, the measurements that decided the third model, what was taken on his disk, what is not verified (nothing is spoken with Qwen3-TTS in the shell before the second plan), and that nothing is committed.
