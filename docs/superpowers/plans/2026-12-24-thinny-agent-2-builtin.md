# The agent built into ThinnyTT: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An agent that runs inside the daemon (`agentType: "thinny"`), reads and edits files, searches, runs commands, compacts its context, asks before it leaves the folder of the project, and works with no other coding tool installed.

**Architecture:** One more adapter on the contract of a turn, so sessions, scheduled tasks, goals, approvals and the pages of the console work unchanged. Its parts live in `packages/daemon/src/thinny-agent/`: a loop over the client of models that the assistant already uses, seven tools of its own, a pure classifier of commands, an append-only transcript by session, and its own compaction. Its model is the route of the chat of the assistant.

**Tech Stack:** Bun 1.2+, TypeScript strict, `bun:test`, Node's `fs`, `child_process`; React for the three controls of the console.

**Spec:** `docs/superpowers/specs/2026-12-24-thinny-agent-design.md`, section « 2. The built-in agent » and « 5. The console ».

## Global Constraints

- Work in the worktree `/Users/anthonybailly/Projects/.sdd-work/wt-thinny-harness` (branch `feat/thinny-harness`) and nowhere else.
- Code, comments and tests in English. UI strings in French and in English.
- Strict TypeScript, two spaces, double quotes, semicolons.
- No em dash (U+2014) anywhere. No Lucide, no emoji in a heading, a label or a button, no glassmorphism, neutral borders, transitions of 200 ms at most, no hover-only control.
- The implementer commits nothing: the controller commits after the review.
- Credentials: the key of the route comes from `resolveRoute()` and goes to the call of the model and nowhere else. Never in a log, an error, a transcript, or a file. A test uses an invented string (`"test-key-not-a-secret"`), never a usable key.
- The daemon requests only the endpoints of the static table `LLM_PROVIDERS`, or the endpoint of a provider the owner added by hand (through `createLlmClient`): nothing here builds a URL.
- Run a test from the folder of its package: `cd packages/daemon && bun test ./tests/<name>`.
- A test never touches the real home: every file a test reads or writes is under a folder made by `mkdtempSync`.
- Constants, verbatim: `MAX_STEPS_PER_TURN = 150`, `AGENT_STEP_MAX_TOKENS = 16000`, `DEFAULT_CONTEXT_WINDOW = 128_000`, `TOOL_OUTPUT_PRUNE_CHARS = 8_000`, `BASH_DEFAULT_TIMEOUT_MS = 120_000`, `BASH_MAX_TIMEOUT_MS = 600_000`, `BASH_OUTPUT_CHARS = 30_000`, `BASH_OUTPUT_FULL_CHARS = 200_000`, `MAX_WRITE_BYTES = 1_048_576`, `READ_MAX_LINES = 2000`, `READ_MAX_BYTES = 262_144`.

---

### Task 1: The type `thinny`, the settings and the line of the catalogue

**Files:**
- Modify: `packages/shared/src/index.ts` (79 `AgentType`; 1121-1300 `ThinnySettings`; 1810 `AGENT_MODEL_PRESETS`; 1844 `TIER_MODELS`; 1899 `SpecialistsOverview.models`; 2263-2300 the normalizers and `DEFAULT_SETTINGS`)
- Modify: `packages/daemon/src/db.ts:3720-3735` (where the settings are normalized), `packages/daemon/src/models-catalog.ts:116-149`, `packages/daemon/src/server.ts` (`GET /api/models`, 2262)
- Modify: every `Record<AgentType, ...>` of `packages/ui/src` and `packages/daemon/src` the typecheck names
- Test: `packages/shared/tests/thinny-settings.test.ts` (new); `packages/daemon/tests/models-catalog.test.ts` (extend, or create if none exists)

**Interfaces:**
- Produces: `AgentType` gains `"thinny"`; `ThinnySettings.thinnyApprovals: "ask" | "never"` and `ThinnySettings.thinnyModel: string`; `normalizeThinnyApprovals(value: unknown): "ask" | "never"`; `buildModelsCatalog(assistantKeySaved: boolean, builtinModels: readonly string[] = [])` whose `agents.thinny` is `dedupeStrings([...builtinModels])`.

- [ ] **Step 1: Write the failing tests**

`packages/shared/tests/thinny-settings.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { AGENT_MODEL_PRESETS, DEFAULT_SETTINGS, TIER_MODELS, normalizeThinnyApprovals } from "../src";

describe("the settings of the built-in agent", () => {
  test("asks before it leaves the project, and names no model of its own", () => {
    expect(DEFAULT_SETTINGS.thinnyApprovals).toBe("ask");
    expect(DEFAULT_SETTINGS.thinnyModel).toBe("");
  });
  test("only the two words are kept, anything else asks", () => {
    expect(normalizeThinnyApprovals("never")).toBe("never");
    expect(normalizeThinnyApprovals("ask")).toBe("ask");
    expect(normalizeThinnyApprovals("yolo")).toBe("ask");
    expect(normalizeThinnyApprovals(undefined)).toBe("ask");
  });
  test("every table by agent has its line for thinny", () => {
    expect(AGENT_MODEL_PRESETS.thinny).toEqual([]);
    expect(TIER_MODELS.thinny).toEqual({ fast: "", balanced: "", powerful: "" });
  });
});
```

In `packages/daemon/tests/models-catalog.test.ts`:

```ts
test("the built-in agent has the models it was given, and only those", () => {
  const catalog = buildModelsCatalog(false, ["glm-5.4", "glm-5.4", "gpt-5.4"]);
  expect(catalog.agents.thinny).toEqual(["glm-5.4", "gpt-5.4"]);
  expect(buildModelsCatalog(false).agents.thinny).toEqual([]);
});
```

- [ ] **Step 2: Run them and see them fail**

Run: `cd packages/shared && bun test ./tests/thinny-settings && cd ../daemon && bun test ./tests/models-catalog`
Expected: FAIL (the exports do not exist).

- [ ] **Step 3: Implement**

- `export type AgentType = "thinny" | "claude" | "zcode" | "hermes" | "acp";`
- In `ThinnySettings`: `thinnyApprovals: "ask" | "never";` with the doc « Asks the owner before the built-in agent leaves the folder of the project. `never`: only a refusal stops it. » and `thinnyModel: string;` (« The model of the built-in agent. Empty: the model of the chat of the assistant. »). In `DEFAULT_SETTINGS`: `thinnyApprovals: "ask"`, `thinnyModel: ""`.
- `export function normalizeThinnyApprovals(value: unknown): "ask" | "never" { return value === "never" ? "never" : "ask"; }`
- `AGENT_MODEL_PRESETS.thinny = []`, `TIER_MODELS.thinny = { fast: "", balanced: "", powerful: "" }`.
- In `db.ts`, where `autoCompactPercent` is normalized: `merged.thinnyApprovals = normalizeThinnyApprovals(merged.thinnyApprovals); merged.thinnyModel = typeof merged.thinnyModel === "string" ? merged.thinnyModel : "";`. Read how `PATCH /api/settings` writes a field and make sure both fields can be written (an allowlist of fields, if there is one, gains them).
- `models-catalog.ts`: the second parameter and `thinny: dedupeStrings([...builtinModels])` in `agents`.
- `server.ts` at `GET /api/models`: pass `[]` for now; Task 2 wires the real list.
- Add `thinny` to every `Record<AgentType, ...>` the typecheck names, with the neutral value of its kind (an empty string, an empty array). In `packages/ui/src/i18n.ts`, `AGENT_LABELS.thinny = "ThinnyTT"`.

- [ ] **Step 4: Typecheck and run the three suites**

Run: `cd /Users/anthonybailly/Projects/.sdd-work/wt-thinny-harness && bun run typecheck`
Expected: 0 error.

### Task 2: The route of the model

**Files:**
- Create: `packages/daemon/src/thinny-agent/types.ts`
- Modify: `packages/daemon/src/assistant.ts` (a public method beside `chatRoute`, 3568)
- Modify: `packages/daemon/src/server.ts` (`GET /api/models`)
- Test: `packages/daemon/tests/thinny-model-route.test.ts` (new)

**Interfaces:**
- Produces:
  - `interface AgentModelRoute { providerId: string; apiKey: string; baseUrl?: string; model: string; label: string }`
  - `interface AgentModelClient { chat(request: LlmChatRequest): Promise<LlmChatResult> }`
  - `AssistantSupervisor.chatModelRoute(): Promise<AgentModelRoute | null>`
  - In a new file `packages/daemon/src/thinny-agent/model-route.ts`: `STRONG_MODELS: Readonly<Record<string, string>>` (`anthropic: "claude-sonnet-4-6"`, `openai: "gpt-5.4"`, `google: "gemini-2.5-pro"`, `deepseek: "deepseek-reasoner"`, `mistral: "mistral-large-latest"`, `groq: "moonshotai/kimi-k2-instruct"`, `openrouter: "anthropic/claude-sonnet-4.6"`, `xai: "grok-4"`, `zai: "glm-5.4"`, `zai-coding-plan: "glm-5.4"`) and `builtinModel(route: AgentModelRoute, thinnyModel: string, sessionModel = ""): string`: the model the session asks for when it names one, else `thinnyModel` when it is not blank, else the strong model of the provider, else the model of the route. The chat of the assistant takes a light model made for the voice (`glm-5.3-flash` on this machine): the agent does not follow it there.
  - `GET /api/models` gives `agents.thinny` = `[builtinModel(route, settings.thinnyModel)]` (nothing when there is no route).

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, test } from "bun:test";
import { MemoryByokKeyStore } from "../src/byok";
import { builtinModel } from "../src/thinny-agent/model-route";
import { startQuietServer } from "./support/quietServer";

describe("the route of the model of the built-in agent", () => {
  test("the lane deep of the BYOK page when it is on", async () => {
    const server = await startQuietServer({ ownAssistant: true });
    try {
      const store = new MemoryByokKeyStore();
      await store.set("deepseek", "test-key-not-a-secret");
      server.assistant.setByokKeysForTest(store);
      await server.db.updateSettings({ byokEnabled: true, byokDeep: { providerId: "deepseek", model: "deepseek-reasoner" } });
      const route = await server.assistant.chatModelRoute();
      expect(route).toEqual({ providerId: "deepseek", apiKey: "test-key-not-a-secret", model: "deepseek-reasoner", label: "deepseek / deepseek-reasoner" });
    } finally {
      await server.stop();
    }
  });

  test("the chat route of the settings otherwise, and null when none is configured", async () => {
    const server = await startQuietServer({ ownAssistant: true });
    try {
      expect(await server.assistant.chatModelRoute()).toBeNull();
      await server.db.updateSettings({ assistantProvider: "auto", assistantModel: "glm-5.3-flash" });
      process.env.THINNY_ASSISTANT_KEY = "test-key-not-a-secret";
      try {
        expect(await server.assistant.chatModelRoute()).toEqual({ providerId: "zai-coding-plan", apiKey: "test-key-not-a-secret", model: "glm-5.3-flash", label: "zai-coding-plan / glm-5.3-flash" });
      } finally {
        delete process.env.THINNY_ASSISTANT_KEY;
      }
    } finally {
      await server.stop();
    }
  });

  test("the strong model of the provider, not the light one of the chat", () => {
    const route = { providerId: "zai-coding-plan", apiKey: "test-key-not-a-secret", model: "glm-5.3-flash", label: "" };
    expect(builtinModel(route, "")).toBe("glm-5.4");
    expect(builtinModel(route, " glm-5.3 ")).toBe("glm-5.3");
    expect(builtinModel(route, "", "glm-4.7")).toBe("glm-4.7");
    expect(builtinModel({ ...route, providerId: "some-gateway" }, "")).toBe("glm-5.3-flash");
  });
});
```

Read `startQuietServer`, `AssistantSupervisor` and `byok.ts` for how the keys are injected into the assistant (`this.byokKeys`): add the smallest public seam the test needs (a setter named for tests, or an option of the constructor), and nothing more. The chat route reads `process.env` and the home through `homedir()`: read `chatRoute` and `pickCompatProviderId`, and make the test hold whatever they read (the variables of the environment are set and removed by the test itself).

- [ ] **Step 2: Run it and see it fail**

Run: `cd packages/daemon && bun test ./tests/thinny-model-route`
Expected: FAIL (`chatModelRoute` is not a method).

- [ ] **Step 3: Write the types and the method**

`packages/daemon/src/thinny-agent/types.ts`:

```ts
import type { LlmChatRequest, LlmChatResult } from "../llm-client";

/** Where a turn of the built-in agent gets its model. The key goes to the call and nowhere else. */
export interface AgentModelRoute {
  providerId: string;
  apiKey: string;
  /** The endpoint of a provider the owner added by hand, for those alone. */
  baseUrl?: string;
  model: string;
  /** What the console says of it: the provider and the model. */
  label: string;
}

/** The client of models the loop talks to: the one of the assistant, or one written by a test. */
export interface AgentModelClient {
  chat(request: LlmChatRequest): Promise<LlmChatResult>;
}
```

In `assistant.ts`, beside `chatRoute`:

```ts
  /**
   * The provider, the key and the model the chat of the assistant goes to: what the built-in
   * agent runs on when its settings name no model. Null when none is configured.
   */
  public async chatModelRoute(): Promise<AgentModelRoute | null> {
    const settings = this.orchestrator.db.getSettings();
    const route = this.chatRoute(settings);
    const plan = await this.byokPlan(settings, route?.providerId ?? null);
    const candidate = plan?.deep[0];
    if (candidate) {
      return {
        providerId: candidate.providerId,
        apiKey: candidate.key,
        ...(candidate.baseUrl ? { baseUrl: candidate.baseUrl } : {}),
        model: candidate.model,
        label: `${candidate.providerId} / ${candidate.model}`,
      };
    }
    if (!route) return null;
    return {
      providerId: route.providerId,
      apiKey: route.key,
      model: route.model,
      label: `${route.providerId} / ${route.model}`,
    };
  }
```

In `server.ts` at `GET /api/models`: the models of the built-in agent are `[builtinModel(route, settings.thinnyModel)].filter(Boolean)` when `route = await <the assistant>.chatModelRoute()` is not null, else `[]`.

`packages/daemon/src/thinny-agent/model-route.ts`:

```ts
import type { AgentModelRoute } from "./types";

/**
 * The model the built-in agent starts with on a provider: the one that reasons. The chat of the
 * assistant takes a light model, made for the voice: the agent does not follow it there.
 */
export const STRONG_MODELS: Readonly<Record<string, string>> = {
  anthropic: "claude-sonnet-4-6",
  openai: "gpt-5.4",
  google: "gemini-2.5-pro",
  deepseek: "deepseek-reasoner",
  mistral: "mistral-large-latest",
  groq: "moonshotai/kimi-k2-instruct",
  openrouter: "anthropic/claude-sonnet-4.6",
  xai: "grok-4",
  zai: "glm-5.4",
  "zai-coding-plan": "glm-5.4",
};

/** The model of a turn: what the session asks for, else the setting, else the strong model of the provider. */
export function builtinModel(route: AgentModelRoute, thinnyModel: string, sessionModel = ""): string {
  const asked = sessionModel.trim();
  if (asked) return asked;
  const chosen = thinnyModel.trim();
  if (chosen) return chosen;
  return STRONG_MODELS[route.providerId] ?? route.model;
}
```

- [ ] **Step 4: Run the test and the typecheck**

Run: `cd /Users/anthonybailly/Projects/.sdd-work/wt-thinny-harness && bun run typecheck && cd packages/daemon && bun test ./tests/thinny-model-route`
Expected: PASS.

### Task 3: The classifier of commands

**Files:**
- Create: `packages/daemon/src/thinny-agent/command-policy.ts`
- Test: `packages/daemon/tests/thinny-command-policy.test.ts` (new)

**Interfaces:**
- Produces:
  - `type CommandClass = "safe" | "ask" | "deny"`
  - `interface CommandVerdict { decision: CommandClass; reason: string }`
  - `classifyCommand(command: string, workspace: string, home?: string): CommandVerdict`
  - `shellEnvironment(env: Record<string, string | undefined>): Record<string, string>`
  - `isSecretPath(absolutePath: string, home: string): { secret: boolean; reason: string }`

- [ ] **Step 1: Write the failing test**

Cases, each one line: the command, then the class expected.

| command | class |
|---|---|
| `ls -la` | safe |
| `cat src/index.ts \| grep -n "export"` | safe |
| `bun test` | safe |
| `bun run typecheck && echo ok` | safe |
| `git add -A && git commit -m "feat: x"` | safe |
| `mkdir -p src/agent && touch src/agent/a.ts` | safe |
| `rm -rf node_modules` | safe |
| `find . -name "*.ts" -not -path "./node_modules/*"` | safe |
| `echo "a; b" && printf '%s' "c && d"` | safe (the operators inside quotes are not cuts) |
| `git push origin main` | ask |
| `git reset --hard HEAD~1` | ask |
| `curl -s https://example.com` | ask |
| `bun install lodash` | ask |
| `node -e "console.log(1)"` | ask |
| `ps aux` | ask |
| `open .` | ask |
| `cat ~/.ssh/id_ed25519` | ask |
| `cat .env` | ask |
| `echo x > ~/notes.txt` | ask (a write outside) |
| `cp ~/Documents/a.txt ./a.txt` | safe (a read outside, a write inside) |
| `mv ./a.txt /tmp/a.txt` | ask |
| `sed -i '' 's/a/b/' src/a.ts` | safe |
| `cd .. && rm -rf build` | ask (the `cd` left the project) |
| `cd src && rm -rf build` | safe |
| `someprog --flag` | ask (unknown) |
| `echo "unclosed` | ask (cannot be read with certainty) |
| `sudo ls` | deny |
| `rm -rf /` | deny |
| `rm -rf ~` | deny |
| `rm -rf ./` (the project itself) | deny |
| `rm -rf ..` | deny |
| `rm -rf /*` | deny |
| `shutdown -h now` | deny |
| `ls && sudo rm x` | deny (a refusal wins) |
| `ls; rm -rf /` | deny |
| `$(sudo id)` | deny |
| `` `reboot` `` | deny |
| `sh -c "git push"` | ask |
| `find . -name x -exec rm {} \\;` | safe |
| `find / -name x -delete` | ask |
| `xargs rm` | safe |
| `THINNY_ASSISTANT_KEY=secret env` | ask |
| `env` | ask |

And for the environment:

```ts
test("the shell receives the allowlist and not one key", () => {
  const env = shellEnvironment({ PATH: "/usr/bin", HOME: "/Users/a", LANG: "fr_FR.UTF-8", THINNY_ASSISTANT_KEY: "test-key-not-a-secret", ZAI_API_KEY: "test-key-not-a-secret", HTTPS_PROXY: "http://p:1", NO_PROXY: "localhost", SECRET_TOKEN: "x" });
  expect(Object.keys(env).sort()).toEqual(["HOME", "HTTPS_PROXY", "LANG", "NO_PROXY", "PATH"]);
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `cd packages/daemon && bun test ./tests/thinny-command-policy`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement the reader and the tables**

A reader that walks the string once and emits, in order, the words, the operators (`;`, `&&`, `||`, `|`, `&`, `(`, `)`, `{`, `}`, a new line) and the redirects (`>`, `>>`, `<>` followed by their target). Quotes: single quotes keep everything; double quotes keep spaces and operators; a backslash escapes the next character. A backtick or `$(` opens a sub-command: it is cut out and classified as a command of its own, then the reader continues. An unterminated quote, parenthesis or backtick makes the whole command `ask`.

The rules, in this order, the first that decides:

1. A sub-command (`$(...)`, backticks, `sh -c`, `bash -c`, `zsh -c`, `eval`, `exec`, `xargs`, `command`, `time`, `nohup`, and `env` when a command follows it, `find -exec`, `find -execdir`, `find -ok`): its text is classified alone and merged (deny over ask over safe). When the text it holds is not a literal word (a variable), the piece is `ask`. In the command of a `find -exec`, `{}` reads as a path inside the folder where the search starts.
2. For each piece: the program is the first word that is not an assignment `NAME=value`. An assignment present makes the piece `ask` (it may hide a key, or change a behaviour), unless its name is one of `LANG`, `LC_ALL`, `LC_CTYPE`, `TERM`, `TZ`.
3. `deny` when the program is in the table of refusals: `sudo`, `su`, `doas`, `shutdown`, `reboot`, `halt`, `poweroff`, `diskutil`, `dd`, `mkfs`, `mkfs.apfs`, `newfs_apfs`, `fdisk`, `security`, `csrutil`, `spctl`, `softwareupdate`, `systemsetup`, `nvram`, `installer`, `tmutil` (`delete`), `crontab` (`-r`), `launchctl` (`remove`, `unload`, `bootstrap`, `bootout`); and `rm` recursive (`-r`, `-R`, or `-rf`) whose target resolves to `/`, the home, a parent of the project, the project itself, or `*` alone.
4. `ask` when the program is in the table of questions: `git` (`push`, `fetch --prune`, `reset --hard`, `clean`, `checkout` with `-- .` or `.` alone, `restore` with `.` alone, `stash` (`drop`, `clear`, `pop`), `branch` with `-D` or `-d`, `remote`, `config` with `--global` or `--system`, `filter-branch`, `update-ref`, `gc`, `prune`, `reflog` (`expire`, `delete`), `submodule`), `ps`, `kill`, `pkill`, `killall`, `open`, `osascript`, `defaults`, `launchctl`, `curl`, `wget`, `http`, `https`, `nc`, `netcat`, `ssh`, `scp`, `sftp`, `rsync`, `ftp`, `telnet`, `brew`, `port`, `mas`, `gh`, `docker`, `kubectl`, `terraform`, `aws`, `gcloud`, `az`, `npx`, `bunx`, `sqlite3`, `tmux`, `screen`, `say`, `afplay`, `screencapture`, `caffeinate`, `openssl`, `source`, `.` (the command), `export` (the command), `env` alone, `find` with `-delete` when its search starts outside the project, and with a subcommand or a flag: `pip`/`pip3` (`install`, `uninstall`), `uv` (`add`, `remove`), `cargo` (`install`, `uninstall`), `npm` (`install`, `i`, `uninstall`, `publish`, `add`), `pnpm` (`add`, `remove`, `publish`), `yarn` (`add`, `remove`, `publish`), `bun` (`install` with a name, `add`, `remove`, `publish`, `x`, `e`, `eval`), `node` (`-e`, `--eval`, `-p`, `--print`), `python`/`python3` (`-c`), `ruby` (`-e`), `perl` (`-e`), `chmod` with `-R`, `chown` with `-R`. A program in this table is safe without the subcommand or the flag named.
5. `ask` when a redirect writes outside the project, or when a program of the table of writers writes outside it (`cp`, `mv`, `rm`, `rmdir`, `mkdir`, `touch`, `tee`, `ln`, `truncate`, `install`, `ditto`, `rsync`, `tar` with `-x`, `unzip`, `gunzip`, `sed` with `-i`, `chmod`, `chown`, `dd` with `of=`): its arguments that are not options resolve against the folder of the piece, and the destination (the last argument for `cp`, `mv`, `rsync`, `install`, `ditto`; every argument for the others) must stay inside.
6. `ask` when a word that is not an option resolves to a file of secrets (`isSecretPath`).
7. `safe` when the program is in the table of what is known safe: `ls`, `cat`, `head`, `tail`, `less`, `more`, `wc`, `pwd`, `echo`, `printf`, `grep`, `egrep`, `fgrep`, `rg`, `ag`, `fd`, `tree`, `stat`, `file`, `du`, `df`, `which`, `whereis`, `type`, `whoami`, `date`, `uname`, `sw_vers`, `true`, `false`, `test`, `[`, `sort`, `uniq`, `cut`, `awk`, `tr`, `diff`, `basename`, `dirname`, `realpath`, `find`, `seq`, `jq`, `yq`, `md5`, `md5sum`, `shasum`, `base64`, `xxd`, `hexdump`, `plutil`, `codesign`, `xattr`, `bun`, `npm`, `pnpm`, `yarn`, `node`, `deno`, `python`, `python3`, `pip`, `pip3`, `uv`, `poetry`, `cargo`, `rustc`, `go`, `make`, `cmake`, `ninja`, `tsc`, `swift`, `xcodebuild`, `xcrun`, `gem`, `bundle`, `javac`, `java`, `gradle`, `mvn`, `dotnet`, `php`, `ruby`, `perl`, `lua`, `git`, `cp`, `mv`, `rm`, `rmdir`, `mkdir`, `touch`, `tee`, `ln`, `chmod`, `chown`, `sed`, `tar`, `zip`, `unzip`, `gunzip`, `gzip`, `cd`, `pushd`, `popd`, `sleep`, `wait`, `exit`, `yes`, `head`. A name is in one table alone.
8. A program the tables do not name: `ask`.

A `cd` changes the folder of the pieces after it (in the same chain); a `cd` outside the project makes `ask` every piece after it that writes.

`isSecretPath(absolutePath, home)`: true for a basename `.env`, `.env.*` but `.env.example`, `.env.sample`, `.env.template`, `.env.defaults`; `.npmrc`, `.netrc`, `.pypirc`, `.gitconfig`, `.git-credentials`, `.htpasswd`; `id_rsa`, `id_dsa`, `id_ecdsa`, `id_ed25519` and what starts with them; `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.jks`, `*.keystore`; `credentials`, `credentials.json`, `auth.json`, `token`, `tokens.json`, `secrets.json`, `secrets.yaml`; and any path with a segment `.ssh`, `.gnupg`, `.aws`, `.azure`, `.kube`, `.docker`, `.thinnytt`, `.config/gh`, `.config/gcloud`, `.cargo/credentials`; and the files of credentials of the agents: `.claude.json`, `.claude/.credentials.json`, `.codex/auth.json`, `.zcode/v2/config.json`, `.hermes/config.yaml`, `.hermes/.env`. The reason names the file, never its content.

`shellEnvironment`: `PATH` (that of the environment given, else `/usr/bin:/bin:/usr/sbin:/sbin`), `HOME`, `USER`, `LOGNAME`, `SHELL`, `LANG`, `LC_ALL`, `LC_CTYPE`, `TERM`, `TMPDIR`, `TZ`, `SSH_AUTH_SOCK`, and every variable whose name ends in `_PROXY` or `_proxy`. Nothing else, whatever its name.

- [ ] **Step 4: Run the test until green, then the typecheck**

Run: `cd /Users/anthonybailly/Projects/.sdd-work/wt-thinny-harness && bun run typecheck && cd packages/daemon && bun test ./tests/thinny-command-policy`
Expected: PASS, every case of the table.

### Task 4: The tools of files

**Files:**
- Create: `packages/daemon/src/thinny-agent/tools/files.ts`, `packages/daemon/src/thinny-agent/paths.ts`
- Modify: `packages/daemon/src/thinny-agent/types.ts` (the types of the tools)
- Test: `packages/daemon/tests/thinny-tools-files.test.ts` (new)

**Interfaces:**
- Consumes: `isSecretPath` (Task 3).
- Produces:
  - `resolveInWorkspace(workspace: string, path: string, home: string): { absolute: string; inside: boolean }`
  - `createFileTools(): AgentTool[]` giving `read_file`, `write_file`, `edit_file`, `list_files`
  - The types of the tools:

```ts
export interface AgentToolContext {
  /** The folder of the project: every write stays inside it. */
  cwd: string;
  signal: AbortSignal;
  /** The absolute paths of the files read in this turn: a file is written only after it was read. */
  readFiles: Set<string>;
  /** The folder of the owner. */
  home: string;
}

export interface AgentToolDecision {
  decision: "run" | "ask" | "deny";
  /** One sentence: on the card of approval, or told to the model with the refusal. */
  reason: string;
}

export interface AgentToolResult {
  ok: boolean;
  /** What the model reads, cut by the tool to what it can use. */
  output: string;
  /** The whole output for the page, when it is longer than what the model reads. */
  outputFull?: string;
  /** One line for the card. */
  summary: string;
  /** The files read, written or renamed, absolute. */
  filePaths?: string[];
}

export interface AgentTool {
  name: string;
  description: string;
  /** A JSON schema of the arguments: an object. */
  parameters: Record<string, unknown>;
  /** Says whether the call runs alone, asks the owner, or never runs. A question is returned only when the word of the owner is the only thing missing. */
  decide(args: Record<string, unknown>, ctx: AgentToolContext): AgentToolDecision;
  /**
   * Runs a call that was allowed: after `decide` said run, or after the owner approved an ask.
   * `approved` says whether the owner approved this call. `run` refuses what no approval lifts
   * (a file of secrets, a file written without being read, a size over the limit), and outside
   * the project it refuses unless `approved` is true. A refusal or a failure is a result with
   * `ok: false`, never a throw.
   */
  run(args: Record<string, unknown>, ctx: AgentToolContext, approved?: boolean): Promise<AgentToolResult>;
}
```

- [ ] **Step 1: Write the failing test**

Every case under a folder made by `mkdtempSync`, with `workspace = join(root, "project")` created, a file `src/a.ts` of three lines (`line1`, `line2`, `line3`), and `home = root`.

| case | expected |
|---|---|
| `resolveInWorkspace(ws, "src/a.ts", home)` | `{ absolute: join(ws, "src/a.ts"), inside: true }` |
| `resolveInWorkspace(ws, "../outside.txt", home)` | `inside: false` |
| a link `link` in the project that points at a folder outside, `resolveInWorkspace(ws, "link/x.txt", home)` | `inside: false` |
| `resolveInWorkspace(ws, "~/notes.txt", home)` | `{ absolute: join(home, "notes.txt"), inside: false }` |
| `read_file { path: "src/a.ts" }` | `ok: true`, three numbered lines, `filePaths` holds the absolute path, and `ctx.readFiles` holds it |
| `read_file { path: "src/a.ts", offset: 2, limit: 1 }` | one line, numbered `2` |
| `read_file { path: "nope.txt" }` | `ok: false`, the output says the file is not there |
| `read_file { path: ".env" }` (the file made by the test) | `decide` is `deny`, and the reason says a file of secrets |
| `read_file { path: "../outside.txt" }` | `decide` is `ask` |
| a binary file (a NUL byte in the first 8 KiB) | `ok: false`, says it is binary |
| `write_file { path: "src/a.ts", content: "x" }` before a read | `deny`, says to read it first |
| the same after `read_file` | `run`; the file holds `x` |
| `write_file { path: "new/dir.ts", content: "hi" }` | `run` with no read (a new file), the folder made |
| `write_file { path: "../outside.txt", content: "x" }` | `ask` |
| `write_file` with 1 048 577 characters | `deny` |
| `edit_file { path: "src/a.ts", old_string: "line", new_string: "two" }` with three occurrences and no `replace_all` | `deny`, says the text is not unique |
| the same with `replace_all: true` after a read | `run`, the three replaced, the output says 3 |
| `edit_file` with a text that is not there | `ok: false`, says so |
| `edit_file { old_string: "", new_string: "x" }` | `deny` |
| `edit_file { old_string: "line1", new_string: "line1" }` | `deny` |
| `list_files {}` with `node_modules/x.js` and `a/b/c/d/e.ts` present | `ok: true`, the output names `src/a.ts`, not `node_modules`, and no file of the fifth level |
| a write through the link that leaves the project, `write_file { path: "link/x.txt", content: "x" }` | `ask` |

- [ ] **Step 2: Run it and see it fail**

Run: `cd packages/daemon && bun test ./tests/thinny-tools-files`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement**

- `paths.ts`: `resolveInWorkspace` replaces a leading `~` by the home, resolves with `node:path` against the workspace, then takes the real path of the deepest folder that exists (`realpathSync` on the parent, walking up while it fails), joins the rest, and compares with the real path of the workspace: `inside` is true when the result is the workspace or under it (`absolute === ws || absolute.startsWith(ws + sep)`).
- `read_file`: `offset` (first line, 1) and `limit` (at most `READ_MAX_LINES`); a file over `READ_MAX_BYTES` is read by lines up to the limit and the result says it is long; the output is `     1\tline1` (the number right-aligned in six characters, a tab, the line); at the end a line `(lines 1-3 of 3)`.
- `write_file`: creates the folders of the path; writes with `writeFileSync(path, content, { mode: 0o644 })`.
- `edit_file`: reads, replaces (all, or checks that `old_string` is found exactly once), writes; the result says how many replacements.
- `list_files`: a walk of three levels from the path given (the project by default), skipping `node_modules`, `.git`, `dist`, `build`, `.next`, `.turbo`, `.cache`, `coverage`, `DerivedData`, `.sdd-work`; folders end with `/`; at most 500 entries, then a line says the list was cut.
- Each tool adds what it read or wrote to `ctx.readFiles` and to `filePaths`. An argument that is not of the shape asked (a missing path, a content that is not a string) gives a result `ok: false` saying which argument.

- [ ] **Step 4: Run the test until green, then the typecheck**

### Task 5: The tools of search and the shell

**Files:**
- Create: `packages/daemon/src/thinny-agent/tools/search.ts`, `packages/daemon/src/thinny-agent/tools/shell.ts`
- Test: `packages/daemon/tests/thinny-tools-search.test.ts`, `packages/daemon/tests/thinny-shell.test.ts` (new)

**Interfaces:**
- Consumes: `resolveInWorkspace` (Task 4), `classifyCommand`, `shellEnvironment` (Task 3).
- Produces: `createSearchTools(options: { rgPath?: string | null } = {}): AgentTool[]` (`grep`, `glob`); `createShellTool(options: { approvals: () => "ask" | "never"; env?: Record<string, string | undefined> }): AgentTool` (`bash`).

- [ ] **Step 1: Write the failing tests**

`thinny-tools-search.test.ts`: a project with `src/a.ts` holding `export const alpha = 1;` and `src/deep/b.ts` holding `alphaBeta` on its first line, and `node_modules/pkg/c.ts` holding `alpha`.

| case | expected |
|---|---|
| `grep { pattern: "alpha" }` | `ok: true`, two lines `src/a.ts:1:export const alpha = 1;` and `src/deep/b.ts:1:alphaBeta`, nothing from `node_modules` |
| `grep { pattern: "alpha", glob: "b.ts" }` | one line, the file `b.ts` |
| `grep { pattern: "zzz" }` | `ok: true`, the output says no match |
| `grep { pattern: "(" }` (not a valid expression) | `ok: false`, says the pattern is not valid |
| `grep { path: ".." }` | `ask` |
| `glob { pattern: "**/*.ts" }` | the two files, not `node_modules` |

The file runs its cases twice: with the `rg` of the machine, and with `rgPath: null` (the walk in JavaScript).

`thinny-shell.test.ts`:

| case | expected |
|---|---|
| `bash { command: "echo hello" }` | `ok: true`, the output holds `hello`, `summary: "echo hello"` |
| `bash { command: "echo \"[$THINNY_ASSISTANT_KEY]\"" }` with `env` holding `THINNY_ASSISTANT_KEY` | the output holds `[]`: the key did not reach the shell |
| `bash { command: "exit 3" }` | `ok: false`, the output says `exit code 3` |
| `bash { command: "sleep 5", timeout: 200 }` | `ok: false`, says it stopped after 0.2 s, and answers in under 3 s |
| `bash { command: "sleep 5 # marker-<unique>" }` with the signal aborted 200 ms after the start | `ok: false`, says it was cancelled, in under 3 s; then `pgrep -f "marker-<unique>"` finds no process |
| `bash { command: "yes | head -c 400000" }` | `ok: true`, `output` is at most 30 000 characters and says how much was cut, `outputFull` is at most 200 000 |
| `decide` of `git push` with `approvals()` = `"ask"` | `ask` |
| the same with `"never"` | `run` |
| `decide` of `sudo ls`, with `"never"` | `deny` |
| `run` of a command the classifier denies | `ok: false`, the output holds the reason, and nothing ran |
| a `cwd` that does not exist | `ok: false`, says the folder of the project is gone |

- [ ] **Step 2: Run them and see them fail**

- [ ] **Step 3: Implement**

- `grep`: with `rg`: `rg --line-number --no-heading --color never --max-columns 400 --with-filename [--glob <glob>] -- <pattern> <path>`; the lines are cut to 100 by the tool (at most 500 when `max_results` says so). Without `rg`: a walk in JavaScript skipping the folders `list_files` skips, the files under 2 MiB without a NUL byte in their first 8 KiB, the pattern by `new RegExp(pattern)` in a try (an invalid pattern is an error of the tool).
- `glob`: `rg --files --glob <pattern> <path>`, or the same walk filtered by the pattern (a `*` matches a name, `**/` any depth, `?` one character).
- `bash`: `decide` is the verdict of `classifyCommand(command, ctx.cwd, ctx.home)`, where `ask` becomes `run` when `approvals()` is `"never"`. `run` spawns the shell of the machine with `<command>` through `spawnShellCommand` (`-fc` for zsh alone, `-c` for every other shell; `/bin/zsh -fc` on a Mac before the plan of portability of 2026-12-25) with `cwd`, the environment of `shellEnvironment(options.env ?? process.env)`, `detached: true`, `stdio: ["ignore", "pipe", "pipe"]`; both pipes feed one buffer, cut at `BASH_OUTPUT_FULL_CHARS`; on `close` the result has the exit code; a timeout (the argument, cut to `BASH_MAX_TIMEOUT_MS`, else `BASH_DEFAULT_TIMEOUT_MS`) or the signal aborted sends `SIGTERM` to the group (`process.kill(-pid, "SIGTERM")`), then `SIGKILL` two seconds later if it still stands; the output for the model is the head and the tail (`BASH_OUTPUT_CHARS / 2` each) with a line between saying how many characters were cut; the first line is `Exit code: N`, or `Stopped after N s`, or `Cancelled`.

- [ ] **Step 4: Run them until green, then the typecheck**

### Task 6: The transcript and the context

**Files:**
- Create: `packages/daemon/src/thinny-agent/transcript.ts`, `packages/daemon/src/thinny-agent/context.ts`
- Test: `packages/daemon/tests/thinny-transcript.test.ts`, `packages/daemon/tests/thinny-context.test.ts` (new)

**Interfaces:**
- Produces:
  - `openTranscript(sessionsDir: string, sessionId: string): AgentTranscript`
  - `interface AgentTranscript { readonly sessionId: string; readonly file: string; messages(): LlmChatMessage[]; append(message: LlmChatMessage): void; compact(upTo: number, summary: string, note: string): void; firstUserText(): string | null }`
  - `DEFAULT_CONTEXT_WINDOW = 128_000`, `contextWindowOf(model: string): number`, `estimateTokens(messages: readonly LlmChatMessage[]): number`, `pruneToolOutputs(messages: readonly LlmChatMessage[], maxChars = TOOL_OUTPUT_PRUNE_CHARS): LlmChatMessage[]`, `isContextOverflow(error: unknown): boolean`, `COMPACTION_PROMPT: string`

- [ ] **Step 1: Write the failing tests**

`thinny-transcript.test.ts`:

| case | expected |
|---|---|
| a new transcript, two messages appended | the file exists under `<dir>/<sessionId>.jsonl` with mode `0o600`, two lines, each with `v: 1`, `kind: "message"`, `at`, `message`; `messages()` gives them back |
| opened again with the same id | `messages()` gives the two: the session continues |
| a tool message of 20 000 characters | `messages()` gives it cut to 8 000 characters at most, head and tail, with a line saying how much was cut |
| `compact(2, "Earlier: a file was read.", "pressure")` after two messages and a third user message | the file has one line more (`kind: "compaction"`, `upTo: 2`, `summary`, `note`); `messages()` gives a user message with the summary between `<summary_of_earlier_work>` tags, then the third message |
| a file with a line that is not JSON (a torn write) | the line is ignored, the others are read |
| a session id that is not a UUID (`../../etc`) | `openTranscript` throws before touching the disk |
| `firstUserText()` | the first user message's content, null before one |

`thinny-context.test.ts`:

| case | expected |
|---|---|
| `contextWindowOf("claude-sonnet-4-6")` | 200 000 |
| `contextWindowOf("glm-5.4")` | 128 000 |
| `estimateTokens` of one message of 400 characters | 108 (400 / 4, then 8 a message) |
| `pruneToolOutputs` on a tool message of 9 000 characters | 8 000 characters at most, starting with the original head, ending with the original tail |
| `pruneToolOutputs` on a message of 100 characters | the same message |
| `isContextOverflow(new LlmApiError("maximum context length exceeded", 400))` | true |
| `isContextOverflow(new LlmApiError("rate limited", 429))` | false |
| `isContextOverflow(new Error("HTTP 400: input length and max_tokens exceed context limit"))` | true |

- [ ] **Step 2: Run them and see them fail**

- [ ] **Step 3: Implement**

- A line is written by `appendFileSync(file, JSON.stringify(line) + "\n")`; the file is created with the mode `0o600` (`closeSync(openSync(file, "a", 0o600))` before the first write, when it does not exist). The folder is made with `mkdirSync(..., { recursive: true, mode: 0o700 })`.
- `messages()` replays: a compaction drops the messages before `upTo` and puts the summary in their place; at the end `pruneToolOutputs`.
- `contextWindowOf`: a table of two: `/claude-/` 200 000, `/gemini-/` 1 000 000, else the default.
- `COMPACTION_PROMPT`: « You summarize the earlier part of a session of work for the model that continues it. Keep: what was asked, what was done (files, commands, results), what was decided, what is left. Names of files and commands exactly. At most 600 words. Answer with the summary alone. »

- [ ] **Step 4: Run them until green, then the typecheck**

### Task 7: The loop and the prompt

**Files:**
- Create: `packages/daemon/src/thinny-agent/loop.ts`, `packages/daemon/src/thinny-agent/prompt.ts`
- Test: `packages/daemon/tests/thinny-loop.test.ts` (new)

**Interfaces:**
- Consumes: `AgentModelClient`, `AgentTool`, `AgentToolContext` (Tasks 2 and 4); `openTranscript` (Task 6); `estimateTokens`, `pruneToolOutputs`, `isContextOverflow`, `contextWindowOf` (Task 6); `ToolLoopGuard` (`packages/daemon/src/tool-loop-guard.ts`); `buildToolCallEvent`, `buildToolResultEvent`, `TurnCallbacks`, `TurnResult` (`packages/daemon/src/adapters/types.ts`).
- Produces:

```ts
export const MAX_STEPS_PER_TURN = 150;
export const AGENT_STEP_MAX_TOKENS = 16000;

export interface AgentTurnInput {
  route: AgentModelRoute;
  client: AgentModelClient;
  tools: readonly AgentTool[];
  nativeSessionId: string | null;
  cwd: string;
  prompt: string;
  /** The model the session asks for. Empty: that of the route. */
  model: string;
  autoCompactPercent: number | null;
  approvals: "ask" | "never";
  /** The tools the session must not offer. */
  deniedTools: readonly string[] | undefined;
  callbacks: TurnCallbacks;
  signal: AbortSignal | undefined;
  sessionsDir: string;
  home: string;
}

export interface AgentTurnOutcome {
  result: TurnResult;
  /** The id of the transcript: the native session id of the session. */
  nativeSessionId: string;
}

export function buildSystemPrompt(input: { cwd: string; today: string }): string;

export async function runAgentTurn(input: AgentTurnInput): Promise<AgentTurnOutcome>;
```

- [ ] **Step 1: Write the model written in the test, then the tests**

A `ScriptedModel` in the test: it holds a list of replies and answers the calls in order.

```ts
class ScriptedModel implements AgentModelClient {
  public readonly requests: LlmChatRequest[] = [];
  public constructor(private readonly replies: Array<{ content?: string; toolCalls?: OpenAiToolCall[]; error?: Error }>) {}
  async chat(request: LlmChatRequest) {
    this.requests.push(request);
    const reply = this.replies[this.requests.length - 1];
    if (!reply) throw new Error("the scripted model has no reply left");
    if (reply.error) throw reply.error;
    return { content: reply.content ?? "", toolCalls: reply.toolCalls ?? [], latencyMs: 1 };
  }
}
```

(`OpenAiToolCall` is exported by `packages/daemon/src/model-stream.ts`: read its shape there.)

| case | expected |
|---|---|
| a reply with a tool call `read_file`, then a reply `content: "Done."` | two requests; the first carries the tools and the system prompt naming the folder; the second carries the tool call and the result of the tool as a `tool` message; the result is `ok: true`, `outputText: "Done."`; a `tool_call` event and a `tool_result` event with the same `toolCallId` reached `onMessage` |
| `callbacks.onDelta` | received `Do`, `ne.` in order (the scripted model calls `request.onDelta` twice) |
| a call of `bash` classed `ask`, with `onApprovalRequest` answering `"allow"` | `onApprovalRequest` received `toolName: "bash"` and a description holding the command; the tool ran (its `run` was called once, with `approved === true`) |
| the same with `"deny"` | the model received a `tool` message holding `Refused by the owner`; the tool did not run |
| a call classed `ask` and no `onApprovalRequest` given | the model received the refusal; the tool did not run |
| a tool whose `decide` says `deny` | no approval is asked; the model receives the reason |
| a tool whose `run` answers `ok: false` | the `tool_result` event is `failed`; the loop goes on |
| a tool that throws | the same as a result `ok: false` with the message of the error: the loop does not break |
| `signal` aborted while the model answers (the scripted model never answers before the signal) | `result.cancelled === true`, `ok: false` |
| the third call of a tool with the same arguments | blocked by the guard: the model receives the reason of the guard, the tool ran twice |
| a model that always asks for a tool | the turn ends `ok: false` with an error naming the cap of 150 steps, after 150 requests |
| a first error of context overflow, then a reply | the transcript holds a compaction, `onCompacted` was called once with `error: null`, and the step was run again: three requests in all |
| a session continued (`nativeSessionId` given, its transcript holding two messages) | the request carries the two messages then the order; the transcript has one line more |
| `deniedTools: ["bash"]` | the request carries no `bash` tool |
| a tool named in the model's reply that the list does not hold | the model receives `Unknown tool` as the result |
| a turn on a big transcript (a tool message of 300 000 characters) with `autoCompactPercent: 1` | `onContextUsage` was called with `size: 128000`; a compaction by pressure ran before the first request (the scripted model's first reply is the summary) |

- [ ] **Step 2: Run it and see it fail**

- [ ] **Step 3: Implement the loop and the prompt**

The prompt, in English, with the folder and the date:

```
You are the coding agent built into ThinnyTT. You work in the folder: {cwd}. Today is {today}.

Rules:
- Read a file before you change it. Change it with edit_file when you can; write_file is for a new file or a full rewrite.
- Stay inside the folder of work. A command that leaves it, that pushes or that publishes asks the owner first: it is normal, wait for the answer.
- Run the tests and the checks of the project with its own tools (read its package.json, Makefile, or the like) before you say you are done.
- Never commit nor push unless the order asks for it.
- Never print, copy or send a key, a token or a password. A file of secrets is refused: say so instead.
- A tool that answers with an error says why: read it, and do not repeat the same call.
- Finish with a short answer in the language of the order: what was done, what was not, what is left. No preamble, no list of the steps.
```

The order of a turn:

1. `sessionId = input.nativeSessionId ?? randomUUID()`; `store = openTranscript(input.sessionsDir, sessionId)`; when the id is new, `callbacks.onNativeSessionId?.(sessionId)` at once.
2. `messages = store.messages()`; the order is appended (`{ role: "user", content: input.prompt }`).
3. `controller = new AbortController()`; `input.signal` aborts it (`addEventListener("abort", ..., { once: true })`, removed at the end).
4. `system = buildSystemPrompt({ cwd, today })`; `model = input.model || input.route.model`; `window = contextWindowOf(model)`; `limit = window * (input.autoCompactPercent ?? 50) / 100`.
5. Before each step: if `estimateTokens(messages) > limit`, compact (below); `callbacks.onContextUsage?.({ used, size: window })`.
6. `client.chat({ model, messages: [system, ...messages], tools, maxTokens: AGENT_STEP_MAX_TOKENS, stream: true, onDelta: (delta) => callbacks.onDelta?.(delta), signal: controller.signal })`. The tools are those of the list minus `deniedTools`, as `{ name, description, parameters }`.
7. A step with no tool call is the answer: `outputText = reply.content`, appended to the transcript and the messages.
8. Otherwise the assistant message is appended (text and calls), then each call: the tool is looked up (unknown: the model receives `Unknown tool`); the guard counts it (blocked: the model receives the reason of the guard); `decide` is asked; an `ask` waits for `callbacks.onApprovalRequest?.({ toolName, description: reason, payload: args })` (no callback, or `"deny"`: the model receives `Refused by the owner`); then `run(args, ctx, approved)`, where `approved` is true when the owner answered `"allow"` and false for a call `decide` let run on its own. The events: `buildToolCallEvent({ toolName, toolInput: args, toolCallId })` before, `buildToolResultEvent({ toolName, toolCallId, output: result.outputFull ?? result.output, isError: !result.ok })` after, with `filePaths` added to both. The message for the model is `{ role: "tool", toolCallId, toolName, content: result.output }`.
9. The compaction: `messages = pruneToolOutputs(messages)`; if still over the limit (or `force`), the oldest half by characters, cut on a `user` message (never leaving a `tool` message first), goes to one call of the model without tools (`maxTokens: 2000`, the `COMPACTION_PROMPT` as system, the text of the messages as the user); `store.compact(upTo, summary, "pressure"` or `"overflow")`; `messages = store.messages()`; `callbacks.onCompacted?.({ before, after, error: null })`. A failure of the call: `onCompacted({ before, after: before, error })` and the turn goes on.
10. An error of `chat`: the signal aborted gives `{ ok: false, cancelled: true }`; `isContextOverflow` and not yet retried compacts with `force` and runs the step again once; anything else gives `{ ok: false, error: String(error.message).slice(0, 400) }` (the message of an `LlmApiError` never holds the key: `llm-client.ts` builds it so).
11. The end: `summary` is the first line of `outputText`, cut to 200 characters.

- [ ] **Step 4: Run it until green, then the typecheck**

### Task 8: The adapter and its registration

**Files:**
- Create: `packages/daemon/src/adapters/thinny.ts`
- Modify: `packages/daemon/src/orchestrator.ts` (the `defaults` at 446-471 and `this.adapters` after; `agentMatrix` for the reason), `packages/daemon/src/adapters/types.ts` (one optional method)
- Test: `packages/daemon/tests/thinny-adapter.test.ts` (new)

**Interfaces:**
- Consumes: everything of Tasks 2 to 7.
- Produces:
  - `AgentAdapter.unavailableReason?(): Promise<string | null>` (a code: `"no-model"` today; the console translates it).
  - `ThinnyAdapter`, with `ThinnyAdapterOptions { resolveRoute: () => Promise<AgentModelRoute | null>; getSettings: () => Pick<ThinnySettings, "thinnyApprovals" | "thinnyModel">; createClient?: (route: AgentModelRoute) => AgentModelClient; sessionsDir?: string; now?: () => Date }`.
  - `ThinnyOrchestrator.agentMatrix` fills `reason` from `unavailableReason` of each adapter.

- [ ] **Step 1: Write the failing test**

| case | expected |
|---|---|
| `new ThinnyAdapter({ resolveRoute: async () => null, getSettings }).detect()` | `installed: false` |
| the same with a route | `installed: true`, `version: "1.0.0"`, `binaryPath: null` |
| `capabilities` | `{ ...DEFAULT_CAPABILITIES, resume: true, streaming: true, approvals: true, contextGauge: true, mcpServers: false, deniedTools: true, unattended: true, selfSufficient: true }` (`mcpServers` turns true in plan 3, the day the agent takes the servers of a turn) |
| `discoverSessions()` | `[]` |
| a turn with a `ScriptedModel` through `createClient` | the result `ok: true`; `onNativeSessionId` received a UUID; the transcript exists under the `sessionsDir` of the test; a second turn with that id continues it |
| a turn with no route | `ok: false`, the error says no model is configured |
| `handle.cancel()` during a turn | the result `cancelled: true`, and `cancel()` resolves after the result |
| `readSessionOpening(id)` after a turn | `{ text: the order, parentTitle: null }`; null for an unknown id |
| the model chosen | `getSettings` gives `thinnyModel: "a"`, the turn asks `"b"`: the request carries `"b"`; the turn asks `""`: `"a"`; `thinnyModel` empty and the turn asks `""`: the strong model of the provider of the route (`builtinModel(route, "")`) |
| the tools given | the request of the first step carries `read_file`, `write_file`, `edit_file`, `list_files`, `grep`, `glob`, `bash`, and not `bash` when `deniedTools: ["bash"]` |
| `startQuietServer` with its own assistant: `GET /api/agents` | holds an entry `thinny` with `reason: "no-model"`; after `THINNY_ASSISTANT_KEY` is set and `assistantProvider` is `openai-compatible`, `installed: true` and `reason: null` |
| `GET /api/models` with that key | `agents.thinny` holds the model of the settings |

- [ ] **Step 2: Run it and see it fail**

- [ ] **Step 3: Implement**

```ts
export class ThinnyAdapter implements AgentAdapter {
  public readonly agentType = "thinny" as const;
  public readonly capabilities: AgentCapabilities = { ... };
  public readonly sessionsDir: string;

  public async detect(): Promise<AgentAvailability> {
    const route = await this.options.resolveRoute();
    return { agentType: "thinny", installed: route !== null, binaryPath: null, acpAvailable: false, version: "1.0.0" };
  }

  public async unavailableReason(): Promise<string | null> {
    return (await this.options.resolveRoute()) === null ? "no-model" : null;
  }

  public async discoverSessions(): Promise<DiscoveredSession[]> { return []; }

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    const controller = new AbortController();
    const resultPromise = this.turn(opts, controller);
    return { handle: { cancel: async () => { controller.abort(); await resultPromise; } }, resultPromise };
  }
}
```

`turn`: the route (null: the error), the settings, the model (`builtinModel(route, settings.thinnyModel, opts.model ?? "")`), the tools (`createFileTools()`, `createSearchTools()`, `createShellTool({ approvals: () => settings.thinnyApprovals })`), `runAgentTurn`, and a result that never throws: an exception of the loop gives `{ ok: false, error, outputText: "", summary: "" }`.

In `orchestrator.ts`: `defaults.thinny = new ThinnyAdapter({ resolveRoute: () => <the assistant>.chatModelRoute(), getSettings: () => this.db.getSettings() })` (read the name of the field that holds the assistant), `this.adapters.thinny = options.adapters?.thinny ?? defaults.thinny`, and in `agentMatrix`: `reason: (await this.adapters[entry.agentType].unavailableReason?.()) ?? null`.

- [ ] **Step 4: Run it until green, then the typecheck and the whole suite of the daemon**

### Task 9: The console

**Files:**
- Modify: `packages/ui/src/i18n.ts` (new keys), `packages/ui/src/components/settings/primitives.tsx:394`, `packages/ui/src/components/NewSessionPanel.tsx:24, 92-99`, `packages/ui/src/components/SchedulesPanel.tsx:63`, `packages/ui/src/components/settings/AgentsPane.tsx`, `packages/ui/src/settingsStrings.ts`, and the component that mounts `NewSessionPanel` with its `defaultAgent`
- Test: `packages/ui/tests/thinny-agent-ui.test.tsx` (new)

**Interfaces:**
- Consumes: `AgentType` with `thinny` (Task 1), `GET /api/agents` and `reason: "no-model"` (plan 1 and Task 8), `agents.thinny` of the catalogue (Task 1).
- Produces: the keys `thinnyNoModelReason` (« No model configured for the agent of ThinnyTT. Choose a provider for the assistant. » / « Aucun modèle configuré pour l'agent de ThinnyTT. Choisissez un fournisseur pour l'assistant. »), `thinnyUnavailable` (« Unavailable » / « Indisponible »), `openSettings` (reuse the key the console already has, if one exists), and for the settings `builtinSection` (« The built-in agent » / « L'agent intégré »), `builtinApprovalsLabel` (« Before it leaves the project » / « Avant de quitter le projet »), `builtinApprovalsAsk` (« Ask me » / « Me demander »), `builtinApprovalsNever` (« Never ask (refusals stay) » / « Ne jamais demander (les refus restent) »), `builtinApprovalsDesc` (« A command that writes outside the project, pushes or publishes asks you first. A refusal is never run. » / « Une commande qui écrit hors du projet, pousse ou publie vous demande d'abord. Un refus n'est jamais lancé. »), `builtinModelLabel` (« Model of the built-in agent » / « Modèle de l'agent intégré »), `builtinModelDesc` (empty: « The model of the assistant » / « Le modèle de l'assistant »).

- [ ] **Step 1: Write the failing test**

| case | expected |
|---|---|
| `AGENT_LABELS.thinny` | `"ThinnyTT"` |
| the options of a new session | `thinny` first, then `claude`, `zcode`, `hermes`, `acp` |
| the panel with an entry `thinny` not installed (`reason: "no-model"`) | the option of `thinny` carries the hint `Unavailable`; choosing it and submitting shows the reason and calls `onCreate` never |
| `effectiveDefaultAgent("claude", [{ agentType: "claude", installed: false }, { agentType: "thinny", installed: true }])` | `"thinny"` |
| `effectiveDefaultAgent("claude", [{ agentType: "claude", installed: true }])` | `"claude"` |
| the list of agents of a scheduled task | holds `thinny` |
| the settings page | shows the group of the built-in agent with the two choices and the field of the model |

- [ ] **Step 2: Run it and see it fail**

- [ ] **Step 3: Implement**

- `AGENT_TYPES` of `NewSessionPanel.tsx`, of `SchedulesPanel.tsx` and of `primitives.tsx`: `["thinny", "claude", "zcode", "hermes", "acp"]`.
- `NewSessionPanel` fetches `api.getAgents()` with the catalogue; the option of an agent not installed has `hint: t("thinnyUnavailable")`; when the chosen agent is not installed, the submit shows its reason (for `thinny`, `thinnyNoModelReason`) instead of creating the session, and under the select a button opens the settings (read how `ConsoleShell.tsx` opens the settings on a given page for Cmd+, and call the same handler).
- `effectiveDefaultAgent(defaultAgent: AgentType, agents: readonly AgentMatrixEntry[]): AgentType` (exported from `packages/ui/src/agentDefaults.ts`, a new file): `thinny` when the default agent is in the list, not installed, and not the ACP agent (whose rule is the command of the settings, as `AgentsPane.tsx:82-86` writes), else the default agent. The component that mounts the panel uses it with the agents of its status.
- In `AgentsPane.tsx`, a group after the one of the models, with a `SelectRow` (`id: "set-thinny-approvals"`) of the two choices and a `TextField` (`id: "set-thinny-model"`) of the model, on the settings `thinnyApprovals` and `thinnyModel` (read the exact props of `SelectRow` and `TextField` in `primitives.tsx` and match them).

- [ ] **Step 4: Run the tests of the console and the typecheck**

Run: `cd /Users/anthonybailly/Projects/.sdd-work/wt-thinny-harness && bun run typecheck && cd packages/ui && bun test`
Expected: 0 error; every test green.

### Task 10: The rehearsal on a trial daemon with a model served by a script (the controller)

**Files:**
- Create outside the worktree: `/Users/anthonybailly/Projects/.sdd-work/thinny-harness/fake-model.ts` (a server OpenAI-compatible over SSE on the port of its argument, which answers a scripted sequence: a call of `write_file`, a call of `bash`, then a text)

- [ ] **Step 1:** The trial daemon of the worktree runs on an empty home with BYOK on, a provider added by hand on `http://127.0.0.1:<port>`, its key in the variable of the environment `byokKeyEnvVars` names for it, and `byokDeep` bound to it: that is the one road by which a local server can be reached, the chat route accepting the hosts of the static table alone.
- [ ] **Step 2:** An order sent to the trial daemon on a folder of rehearsal: the console shows the cards of the two tools and the answer; the file is written; the transcript is under the home of the trial.
- [ ] **Step 3:** A command of the class `ask` (`git push`): the card of approval appears; allowed, it runs; refused, the answer says so.
- [ ] **Step 4:** Captures of the page of the session and of the card of approval under `/Users/anthonybailly/Projects/.sdd-work/thinny-harness/shots/`.
