# The agent of ThinnyTT and the capabilities of every adapter

Written on 2026-12-24 at 01:20 CET, in full autonomy, on the request below. Its rulings are
numbered in the ledger `.superpowers/sdd/2026-12-24-thinny-harness/progress.md`.

## Request

Verbatim, 2026-12-24, in chat, after the question of the architecture (« Mais du coup il y a un
gros problemes d'architecture là non ? ») and my answer in three points (no agent of its own,
the knowledge of the tools read outside the adapters, the capabilities never declared):

> C'est pour ça je t'ai donner les repo T3, Deepseek harness, paseo etc car là du coup c'est pas
> correct prend les recommandations ou même inspire toi de opensky aussi et
> https://github.com/open-jarvis/openjarvis
>
> /goal  je te laisse faire le nécessaire avec tout les droits plan implmeentaiton etc

## What he asks, and what this adds

| What he asks | What exists | What this adds |
|---|---|---|
| An agent of its own: ThinnyTT must work with no Claude Code, ZCode, Codex or Hermes installed | Every session is run by the program of a third-party tool. The assistant has a tool loop of ten rounds, no file tool, no shell. | An agent that runs inside the daemon, built as one more adapter, so a session, a scheduled task, a goal and a subagent work with nothing else installed. |
| The knowledge of each tool behind its adapter | The orchestrator, the catalogue of models and the skills name `.claude`, `.zcode`, `.hermes` and test the name of the agent to decide a feature. | Every adapter declares what it truly does. The orchestrator, the scheduler and the server read that. A matrix function by agent, shown and tested. |
| The tools of ThinnyTT for every agent | Only Claude Code receives the MCP server of the daemon. | Every agent whose protocol takes MCP servers receives it. The built-in agent takes it through the same channel. |
| The references | T3 Code, Paseo, DeepSeek Harness, OpenSky, OpenJarvis were read (briefs beside the ledger). | What they teach, taken by hand. |

## What the references teach, and what is taken

- T3 Code and Paseo have no agent of their own and say so: they drive the agents the owner
  already pays for. DeepSeek Harness is an agent from end to end. ThinnyTT takes the agent from
  the last, and from the first two the rules of an orchestrator.
- Taken from T3 Code (`docs/internals/03_providers.md`): declare only what the adapter truly
  enforces, never emulate a permission by answering approvals in its place, and a capability that
  fails at run time is a bug.
- Taken from Paseo (`server/agent/tools/paseo-tools.ts`, `agent-sdk-types.ts`): a small set of
  capability flags, and one catalog of tools delivered natively or through MCP. Paseo says the
  catalog is not a security boundary; so does this spec.
- Taken from DeepSeek Harness (`docs/subsystems/tools.md`, `docs/subsystems/compaction.md`,
  `packages/guard/`): a tool call ends in allow, deny or ask, where a refusal wins; tool outputs
  are pruned before anything is summarized; a tool has a declared timeout and a timed out call
  returns to the model as an error it can read; an append-only log where what the model saw is
  what is written.
- Taken from OpenJarvis (`tools/shell_exec.py`): the shell receives an allowlist environment
  (PATH, HOME, USER, LANG, TERM), a timeout of 30 s by default and 300 s at most, outputs cut
  at 100 KB.
- Taken from OpenSky (`app/controls/guard.js`): the model cannot grant itself a permission, and
  a result says to the model what happened in words.
- Not taken: the plugin framework, the event-sourced orchestrator and the deferred tool
  disclosure of T3 Code (a session has eight tools here, not eighty), the worktrees and the
  remote machines of Paseo, the messaging channels and the graph workflows of OpenJarvis.

## Facts (read in the tree of `main`, `bde0ce7`)

- `AgentType` is `"claude" | "zcode" | "hermes" | "acp"` (`packages/shared/src/index.ts:79`),
  and `Record<AgentType, ...>` is used for the presets of models (1810, 1844, 1899), the
  catalogue (1281) and the adapters of the orchestrator (`orchestrator.ts:446-471`).
- `AgentAdapter` (`packages/daemon/src/adapters/types.ts:286-310`) declares two optional flags,
  `acceptsMcpServers` (306) and `acceptsDeniedTools` (308). Only Claude Code sets them
  (`claude.ts:158-159`). They are read at `orchestrator.ts:1579`, `2381` and `3757`.
- The names of the agents are tested outside the adapters at `orchestrator.ts:1630-1632`
  (discovery), `1831` (links of subagents), `3264-3267` (events of hooks), `schedule.ts:108`
  (which agent a scheduled task may run) and `server.ts:1368` (the map of the agents).
- The private folders of the tools are read outside the adapters in `models-catalog.ts:27, 54, 84`
  (the model of each tool) and `skills.ts:27-33` (the folders of skills).
- The client of models `createLlmClient` (`llm-client.ts:375`) speaks three dialects, streams
  the text, gives the tool calls back whole, takes an `AbortSignal`, and returns no usage
  (`LlmChatResult`, 51-56). Its endpoints come from the static table `LLM_PROVIDERS`
  (`llm-providers.ts:7`), never from a value of the settings.
- On this machine on 2026-12-24 at 01:10: no key of the BYOK page is saved, the key of the
  assistant is saved, and the chat of the assistant goes to the third branch of `chatRoute`
  (`assistant.ts:3568`, the provider `auto`): the forfait Z.ai, on the light model `glm-5.3-flash`.
- `AgentAdapter` is implemented by the adapters and by three adapters of tests
  (`tests/support/quietServer.ts:14`, `computer-use-sessions.test.ts:549`,
  `task-recap.test.ts:57`).
- `main` holds neither the launcher of commands, nor the hooks, nor the verifier of goals, nor
  the definitions of subagents: that is the uncommitted work of another session. Nothing here
  depends on it.

## Words

- **Built-in agent**: the agent that runs inside the daemon, `agentType: "thinny"`. In the
  console: « ThinnyTT » and the mark « intégré ».
- **Capability**: one thing an adapter truly does, declared by the adapter alone.
- **Turn, step**: a turn is one order; a step is one call of the model plus the tools it calls.
- **Class of a command**: `safe` runs alone, `ask` shows a card of approval, `deny` never runs.

## Approaches weighed

1. **One more adapter inside the daemon** (taken). The turn contract already carries everything
   an agent needs: text and reasoning as they come, cards of tools, usage, the gauge of context,
   the note of compaction, approvals, cancellation. Sessions, scheduled tasks, goals, approvals
   and the pages of the console work with no change. One file more in the bundle.
2. **A harness of its own as a second program**, speaking ACP to the daemon, as DeepSeek Harness
   is a program. A clean isolation, but a second protocol to keep, a second program to ship in
   the bundle, and the callbacks of a turn (approvals, gauge, usage) to rebuild over ACP.
3. **An existing harness embedded** (OpenJarvis, DeepSeek Harness, OpenCode). Their weight
   (Python and Rust, pnpm) in a bundle of the Mac, and their loop to fit to a turn of ThinnyTT.
   T3 Code and Paseo, whose job it is, chose not to.
4. **The loop of the assistant with tools of files added**. Ten rounds at most, no compaction, no
   store of its own, and a loop written for a chat.

## Design

### 1. The capabilities (plan 1)

`AgentCapabilities` is declared in `packages/shared/src/index.ts`, so the console reads it:

```ts
export interface AgentCapabilities {
  discovery: boolean;      // finds in the store of its tool the sessions ThinnyTT did not start
  resume: boolean;         // continues a session its tool started before
  streaming: boolean;      // gives the text of its answer as it is written
  thinking: boolean;       // gives the reasoning of its model apart from the answer
  approvals: boolean;      // asks the owner through ThinnyTT before a sensitive action
  contextGauge: boolean;   // says how much of its context window is used
  usage: boolean;          // says the tokens it used
  mcpServers: boolean;     // hands the MCP servers of a turn to the agent, by the way its protocol has
  deniedTools: boolean;    // keeps from its model the tools ThinnyTT denies
  skills: boolean;         // loads the skills kept in the folders of its tool
  unattended: boolean;     // can be launched by a scheduled task with nobody watching
  selfSufficient: boolean; // reads, searches and runs by itself: needs no other tool
}
```

- `capabilities` is a required field of `AgentAdapter`. `acceptsMcpServers` and
  `acceptsDeniedTools` leave it. The adapters of tests declare theirs.
- Every adapter declares only what its code does, each flag read in its source by the implementer
  and written in a test beside it. `thinny` declares: discovery false, resume true, streaming
  true, thinking false, approvals true, contextGauge true, usage false, mcpServers true,
  deniedTools true, skills false, unattended true, selfSufficient true.
- The orchestrator, the scheduler and the server read the capabilities: which adapters are asked
  for their sessions, which receive the MCP server, which receive the denied tools, which a
  scheduled task may run, which the API names. No file outside `adapters/` tests the name of an
  agent to decide a feature.
- A guard test walks every adapter of the daemon and refuses one whose capabilities are missing,
  and refuses a test on the name of an agent outside `adapters/` (a search of the sources).
- `GET /api/agents` answers, for each agent: its type, whether it is installed, its version or
  the reason it is not, and its capabilities.
- The console shows the matrix in Réglages > Agents: one line per capability, one column per
  agent, a mark where the agent does it and a dash where it does not. An agent not installed is
  named in grey with its reason.

### 2. The built-in agent (plan 2)

`packages/daemon/src/adapters/thinny.ts` builds the turn; `packages/daemon/src/thinny-agent/`
holds its parts, one file each:

| File | What it does |
|---|---|
| `loop.ts` | The turn: builds the messages, calls the model, runs the tools, ends. At most 150 steps by turn (`MAX_STEPS_PER_TURN`); the third identical call is refused by the `ToolLoopGuard` that the assistant already uses. |
| `model-route.ts` | The provider and the key: those of the chat of the assistant (the lane `deep` of the BYOK page when it is on, else `chatRoute`), read through one public method of the assistant. The model: the one the session asks for, else `thinnyModel`, else the strong model of that provider (`STRONG_MODELS`: `glm-5.4` on Z.ai, `claude-sonnet-4-6` on Anthropic, `gpt-5.4` on OpenAI), else the model of the chat. The chat of the assistant takes a light model made for the voice: the agent does not follow it there. |
| `prompt.ts` | The system prompt, in English: the folder of work, the date, the tools and their rules, the answer short and in the language of the order. The blocks of the order (memory of the project, instructions, skills) arrive in the order itself, as for the other agents. |
| `transcript.ts` | The store of the agent: one JSONL file by session under `~/.thinnytt/sessions/thinny/`, where nothing is written but at the end of the file, one line by entry (message, step, compaction). `deriveMessages()` rebuilds what the model saw. Nothing is written that the model did not see. |
| `context.ts` | The gauge and the compaction. The window is read from the table of models when it is known, else 128 000 tokens. At the share of the setting (`autoCompactPercent`, 50 by default): the outputs of tools over 8 000 characters are cut to head and tail first, then the oldest half of the exchange is summarized by one call of the model without tools. An overflow of context answered by the provider triggers it at once, and the step is run again once. `onCompacted` says what was done. |
| `tools/files.ts` | `read_file` (lines, at most 2 000 by call, text only), `write_file`, `edit_file` (one match alone, or all), `list_files` (three levels, without `node_modules`, `.git`, `dist`, `build`). |
| `tools/search.ts` | `grep` and `glob`: `rg` of the machine when it is there, else a walk in JavaScript with the same rules. |
| `tools/shell.ts` | `bash`: the shell of the machine through the shell helper of the daemon (`spawnShellCommand`: `-fc` for zsh alone, `-c` for every other shell; `/bin/zsh` on a Mac, since the plan of portability of 2026-12-25), in the folder of the project, a timeout of 120 s by default and 600 s at most, the group of processes killed on a timeout or on a cancellation, the output cut to 30 000 characters with the whole output kept for the page. |
| `command-policy.ts` | `classifyCommand(command, workspace)`: `safe`, `ask` or `deny`, a pure function with no input but its two arguments. |
| `mcp-client.ts` | A client of MCP over stdio: it starts the server the daemon gives with the turn (`computer-use-mcp --socket <path>`), lists its tools, calls them. |

Rules of the files:

- The tools of files work inside the folder of the project. Outside it, a read or a write asks
  the owner; inside it, they run alone.
- `write_file` and `edit_file` write inside the folder of the project alone, after the path is
  resolved (a link that leaves the folder is refused). A file that exists is read in the turn
  before it is written. A write is at most 1 MiB.
- `read_file` refuses a file of secrets: `.env` and its variants but `.env.example`, `.npmrc`,
  `.netrc`, `.pypirc`, `id_rsa*`, `id_ed25519*`, `*.pem`, `*.key`, `*.p12`, anything under
  `.ssh`, `.gnupg`, `.aws`, `.azure`, `.kube`, `.thinnytt`, `.config/gh`, and the file of
  credentials of each agent. The model is told why, and to ask the owner.

Rules of the commands:

- `deny`: `sudo`, `su`, `doas`, `shutdown`, `reboot`, `halt`, `poweroff`, `diskutil`, `dd`,
  `mkfs*`, `security`, `csrutil`, `spctl`, `softwareupdate`, `nvram`, `installer`, `launchctl`
  (`remove`, `unload`, `bootstrap`), `tmutil delete`, `crontab -r`; `rm` recursive on `/`, on
  `~`, on the parent of the project, on the project itself, or on `*` at its root.
- `ask`: everything that writes outside the folder of the project (a redirect, `cp`, `mv`, `rm`,
  `mkdir`, `tee`, `sed -i`, an archive opened, an archive created: `tar -c`, `zip`, `gzip`); `git push`, `git reset --hard`, `git clean`,
  `git checkout -- .`, `git restore .`, `git stash drop`, `git branch -D`, `git remote`,
  `git config --global`; `ps`, `kill`, `pkill`, `killall`, `open`, `osascript`, `defaults write`,
  `launchctl`; `curl`, `wget`, `ssh`, `scp`, `rsync` and the other tools of the network (a
  command that reads a file can send it); a package added or removed; code given inline to an
  interpreter (`node -e`, `python -c`); a read of a file of secrets; a program the table does not
  know; a command the reader cannot cut with certainty, and a word that is a variable alone
  (`$FILE`), which nobody can read before the shell has run.
- `safe`: what reads (`ls`, `cat`, `head`, `tail`, `grep`, `rg`, `find`, `stat`, `wc`, `which`),
  what the project runs (`bun`, `npm`, `pnpm`, `yarn`, `node`, `python3`, `pip`, `uv`, `cargo`,
  `go`, `make`, `cmake`, `tsc`, `swift`, `xcodebuild`), and `git` of the project (`status`,
  `log`, `diff`, `show`, `add`, `commit`, `checkout`, `switch`, `branch`, `merge`, `rebase`,
  `stash`, `worktree`), and writes inside the folder.
- A command is cut on `;`, `&&`, `||`, `|`, `&`, a new line, a parenthesis, a brace, a backtick
  and `$( )`, with quotes respected; each piece is classed; a refusal wins, then a question. A
  `cd` is followed for the pieces after it. `sh -c`, `bash -c`, `zsh -c`, `eval`, `exec`, `xargs`
  and `find -exec` class the command they hold.
- A question shows the card of approval ThinnyTT already has (`onApprovalRequest`: the command
  and its class). The setting `thinnyApprovals` (`ask` by default, `never`) turns a question
  into `safe`; a refusal stays one.
- The environment of the shell is an allowlist: `PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`,
  `LANG`, `LC_ALL`, `LC_CTYPE`, `TERM`, `TMPDIR`, `TZ`, `SSH_AUTH_SOCK`, and the variables that
  end in `_PROXY`. No key of the daemon reaches a command, the key of the assistant first.
- The result of a tool says what happened in words: an error of a command is returned with its
  exit code and its output, a timeout says how long it waited, a file refused says why.

The rest of the turn:

- The text of a step goes out as it comes (`onDelta`), the reasoning is not given (the client of
  models returns none). Each call of a tool and its result go out as a card (`onMessage`, by
  `buildToolCallEvent` and `buildToolResultEvent`), with the files read or written.
- `onUsage` is never called: the client returns no usage, the matrix says so.
- A cancellation aborts the call of the model, kills the command running, and ends with
  `cancelled: true`.
- The first turn of a session gives it an id (`randomUUID`), said at once by `onNativeSessionId`.
  A turn on a session known continues its transcript. `readSessionOpening` reads the first
  order in the transcript, for the title of the session.
- `detect()` says the agent installed when a route of model exists, else not installed with the
  reason « no model »: the console then sends to Réglages > Modèle de l'assistant.

### 3. The tools of ThinnyTT for every agent (plan 3)

- The built-in agent declares `mcpServers: true`: the orchestrator hands it the server of the
  daemon as to Claude Code, and the agent reaches it by its client of MCP. Its tools of Computer
  Use arrive by that road, and none other.
- The adapter ACP hands the servers of a turn in `session/new` and `session/load`
  (`acp-client.ts:196-212` already carries the field, empty). It declares `mcpServers: true`.
  The adapter of ZCode declares it only if its bridge `zcode-acp-server` takes them: the answer
  of its `initialize` is read on the machine before the flag is written.
- Hermes and Codex keep `mcpServers: false` until a way is found and proven.

### 4. The knowledge of the tools behind the adapters (plan 4)

- `models-catalog.ts` reads its three files no more: `ClaudeAdapter.localModels()`,
  `ZCodeAdapter.localModels()` and `HermesAdapter.localModels()` give the models of their tool,
  and the catalogue asks the adapters. The catalogue has a line `thinny`: the models of the route
  of the assistant.
- `skills.ts` asks `adapter.skillRoots?(cwd)` for the folders of skills, and Claude Code and
  ZCode answer; the file names no folder of a tool.
- `specialist-design.ts:207` keeps its aliases of Claude Code: they name models, not a feature.

### 5. The console

- `NewSessionPanel`: « ThinnyTT » is first in the list of the agents. When the default agent of
  the settings is not installed, the built-in agent is chosen. When no model is configured, the
  line is marked unavailable with its reason.
- `SchedulesPanel`: the built-in agent can be chosen for a scheduled task.
- Réglages > Agents: the matrix, the choice `thinnyApprovals` (« Demander avant de sortir du
  projet » / « Ne jamais demander »), the model of the built-in agent (empty: that of the
  assistant).
- The labels are in the two languages. No emoji, no Lucide, flat, neutral borders, transitions of
  200 ms at most.

## Settings and routes

- `ThinnySettings.thinnyApprovals: "ask" | "never"` (`ask`), `thinnyModel: string` (`""`).
- `GET /api/agents`: `[{ agentType, installed, version, reason }]` plus `capabilities`.
- `ModelsCatalogPayload.agents.thinny`.
- No table of the base changes: `agentType` is text.

## What stays out

- Usage and cost of the built-in agent: the client of models returns none. Lead: read `usage` of
  the last piece of a stream for each dialect.
- The reasoning of the built-in agent: not streamed by the client.
- A sandbox of the commands: the classifier is a first line, not a wall. As Paseo writes, a
  catalog is not a security boundary for an agent that has a shell.
- Subagents written in ThinnyTT for the built-in agent, hooks, the verifier of goals: the
  uncommitted work of another session.
- The inventory of the harness (`harness-inventory.ts`) stays a reader of every tool: listing
  the folders of each is its function, and the file is being written by another session.
- The channels, the graph workflows and the routing learned of OpenJarvis; the plugin framework
  and the deferred disclosure of T3 Code.

## Verification

- `bun run typecheck` and `bun run test` in the worktree after each plan, then on the landed tree.
- Tests under `packages/daemon/tests/`: the classifier (each class, each cut, a refusal that
  wins, `cd`, a subshell, a quote not closed), the tools of files (a write outside refused, a
  link that leaves the folder refused, a file of secrets refused, a read before a write), the
  shell (an environment without the key of the assistant, a timeout, a cancellation), the loop
  with a model written in the test (a tool called, a card sent, an approval asked and allowed,
  one refused, a cancellation, the cap of steps, the third identical call refused), the
  transcript (what the model saw is written, a session continues), the compaction (outputs cut
  first, the oldest half summarized, an overflow runs the step again), the capabilities (every
  adapter declares, the gates read them), the route of the model (BYOK, then the chat route,
  the setting that replaces the model).
- Tests under `packages/ui/tests/`: the matrix, the list of a new session, the choice of an
  agent for a task.
- A trial daemon with a model written in a script: an order that creates a file, runs the suite
  and answers; a command of the class `ask` waiting for its card.
- Once in service: one session real on a folder of rehearsal, on the route of the assistant of
  this machine.
