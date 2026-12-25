# The harness of the agent: design

Date: 2026-12-20. Status: decided in autonomy, on the word of the owner ("Je te donnes tout les droits soit en autonomie tu peux tout modifier et commit directemet"). Nothing is built yet. The implementation plans are five, one per part that ships on its own, in this order (each uses what the ones before built): `docs/superpowers/plans/2026-12-20-agent-harness-1-sous-agents.md` (subagents: the sessions), `2026-12-20-agent-harness-2-inventaire.md` (the inventory), `2026-12-20-agent-harness-3-definitions.md` (definitions of subagents), `2026-12-20-agent-harness-4-marketplace.md` (the marketplace), `2026-12-20-agent-harness-5-automatisations.md` (hooks, commands, loops, the tools the agent makes).

## Request

Verbatim, 2026-12-20, in chat:

> Ils manquents beaucoup de fonctionnalités pour améliorer que ça soit l'ajouts des marketplaces des skills des plugins mais aussi d'autre fonctionnalités essentiels pour que l'agent soit autonome
>
> par exemples ils n'y a pas les subagents non plus
> la dectection des skills des subagents ou les hooks, commandes.
>
> Tout cela est essentiels ou même la creations avec ecc pour des outils d'automatisation recursives
>
> Je te donnes tout les droits soit en autonomie tu peux tout modifier et commit directemet

## How it is read

| What he asks | What exists today | What this design adds |
|---|---|---|
| Subagents | The daemon knows that a session is a child only to close it with its parent (`DiscoveredSession.child`, `closesOnReread`, `db.ts:904-914`). Nothing links it to its mother. On his base, 3,277 of the 3,752 sessions of ZCode are children: they fill every list, and each was named by the model. The children of Claude Code (six files `agent-<id>.jsonl` under `<session>/subagents/`) are not read at all. No definition of a subagent can be seen, created or given to an agent. | The link kept in the base, read from the stores of the agents. A block of subagents in the page of a session. Children folded under their mother in every list. Titles from the task. Claude Code's children read. Definitions managed, exported, delegated. |
| Detection of skills, subagents, hooks, commands | `skills.ts` reads the folders `skills` of `.claude`, `.agents` and `.zcode`, at the level of the account and of a project, for a read-only list. | An inventory of six kinds (skills, subagents, hooks, commands, plugins, MCP servers) for three agents and ThinnyTT, at two scopes, in one page of the settings and in the tab of a project. |
| Marketplaces of skills and plugins | The base is vendored at build time. The only way to widen it is `scripts/sync-skill-sources.mjs` and a build. | A page Marketplace: search skills.sh, add a plugin marketplace, read and scan before installing, install for ThinnyTT and for the agents, update, remove. |
| Hooks | The daemon receives the hooks of the agents (`POST /hooks/claude`, `ingestHookEvent`, `orchestrator.ts:2994-3108`) and owns none. | Hooks of ThinnyTT: an event of the daemon and conditions, then an action. Created by hand or by voice. The hooks of the agents are shown in the inventory. |
| Commands | Eight fixed commands of the composer (`commands.ts`, `runSessionCommand`, `orchestrator.ts:3533-3612`). | Custom commands: a named order template with its arguments, created by hand or by voice, suggested in the composer. The commands of the agents are shown and can be imported. |
| Recursive automation tools, with ECC | Specialists are written by the model on the first order of a line of work. Savoir-faire appris are kept for the assistant alone (`learned_skills`, never mixed with the base). A goal loops up to ten rounds on the word of the model (`GOAL_COMPLETION_MARKER`). | The assistant creates its tools: a skill, a definition, a command, a hook. A savoir-faire appris becomes a skill for every agent. A loop gets a verifier and three caps. The rules of `loop-design-check` are built in. |

## Facts the design rests on

Read on the tree `05b8c26` (2026-12-20) and on his machine the same evening. The five reports of the exploration are kept, outside git, in `.superpowers/sdd/2026-12-20-agent-autonomy/exploration/`.

**In the code**

- `DiscoveredSession.child?: boolean`: "The session is a subagent of another one: it lives and ends inside its parent" (`adapters/types.ts:130-146`). It is used in one place: `closesOnReread` (`db.ts:904-914`).
- ZCode reads `session.parent_id` to tell a child (`childIds`, `zcode.ts:353-369`) and the title of its mother (`parentTitleOf`, `zcode.ts:444-455`). Hermes reads `sessions.parent_session_id` the same way (`hermes.ts:174-206`). Claude Code reads no parent (`readSessionOpening`, `claude.ts:246-264`).
- The window of discovery of ZCode is the 100 sessions most recently updated (`RECENT_SESSIONS`, `zcode.ts:43`, query `ORDER BY time_updated DESC LIMIT ?`, `zcode.ts:271`). Claude Code reads `projectsDir/*/*.jsonl` (`claude.ts:127-157`), not the folder `subagents/` of a session.
- `SessionRecord` has no parent (`shared/src/index.ts`, `sessions` table `db.ts:1015-1041`). A tool call is one row of `messages` (`role="tool"`, `kind="tool_call"`, `tool_name`, `tool_input` JSON clipped at 4000 characters, `db.ts:2274-2340`).
- `toolPresentation.ts` already names the tool that spawns a helper: `subagent: "agent"` (`:105`) and reads `subagent_type` to label the card (`AGENT_NAME_KEYS`, `:163`).
- `SessionTitler` names every discovered session that still holds a placeholder, one ask of the model each, 4 s apart on the last day and 10 s beyond (`session-titles.ts`). Its prompt already knows the brief of a helper agent.
- `SkillBase` reads vendored sources alone: a folder counts only with its `SOURCE.json` (`skill-base.ts:230-251`). `skills.ts` reads five roots: `.claude/skills`, `.agents/skills` of the project, `~/.claude/skills`, `~/.agents/skills`, `~/.zcode/skills` (`skills.ts:24-36`), for display alone.
- The assistant owns its tools as schemas in `getToolSchemas()` (`assistant.ts:3625-3914`) and a `switch` in `executeTool` (`assistant.ts:1336`). An order tool runs once a message (`ORDER_TOOLS`, `tool-loop-guard.ts:34-46`). A creation or a deletion of a scheduled task by voice goes through a proposal of two minutes (`assistant-confirmation.ts`).
- A session goal is `session_goals` (`objective, phase, rounds_started, max_rounds`): the goal is proposed again at each round that ended well until the agent writes `OBJECTIF_ATTEINT` (`settleSessionGoal`, `orchestrator.ts:3349`). There is no cap of cost nor of time, and no verifier.
- Claude Code accepts definitions of subagents on its command line (`--agents <json>`: "JSON object defining custom agents") and a plugin for one session (`--plugin-dir <path>`), read in `claude --help` on his machine. Its command `plugin` manages marketplaces: `marketplace add <source> | list | remove <name> | update`, `install <plugin>[@<marketplace>]`, `uninstall`, `update`, `list`.
- The settings are a column of fifteen pages in four groups (`settingsNav.ts:10-52`). The page `plugins` is the one of the outside services. Guards of the interface: no em dash, no emoji, no Lucide, "tu", the straight apostrophe, three sizes of icons, the spacing tokens (`packages/ui/tests/design-system.test.ts`, `settings-pages.test.tsx`, `settings-panel.test.tsx`).
- The Expert console is closed by a flag (`EXPERT_MODE_AVAILABLE`, `shared/src/index.ts:1779`). The Simple is what he uses. The page of a session is one component for both (`SessionPage.tsx`).

**On his machine**

- ZCode: table `session` (`parent_id`, `task_type` in `interactive`, `subagent_child`, `selection_side_chat`; index `session_parent_idx`). 3,752 sessions, 3,277 with a parent. In the mother, the tool part of the spawn carries everything: `tool: "Agent"`, `metadata.childSessionId`, `metadata.agentId`, `state.input.description`, `state.input.subagent_type`, `state.input.prompt`. The first user text of a child is the brief.
- Claude Code: 94 transcripts, 6 files `agent-<agentId>.jsonl` in `<projects>/<slug>/<sessionId>/subagents/`. Every line has `isSidechain: true`, `agentId`, and `sessionId` equal to the mother's. The spawn is a `tool_use` named `Agent` (`description`, `prompt`, `subagent_type`, `run_in_background`); the tool is never named `Task` on his base.
- Hermes: `sessions.parent_session_id` exists and is empty (458 sessions); `async_delegations` is empty.
- Skills: 41 real folders in `~/.agents/skills`, reached by 79 symlinks (Claude Code 30, ZCode 35, Hermes 14); ZCode also links 29 of `~/.claude/skills`. Agents: 9 definitions in `~/.claude/agents`, 18 in `~/.zcode/agents`, 5 profiles in `~/.hermes/profiles`. Commands: `humanizer.md` in Claude Code and in ZCode, none in Hermes. Hooks: four events in `~/.claude/settings.json` (`PreToolUse`, `PostToolUse`, `SessionStart`, `Stop`), two scripts in `~/.claude/hooks/`, none declared in the config of ZCode (they come with its plugins), an empty `~/.hermes/hooks`. Plugins: 28 installed in Claude Code over 7 marketplaces, 32 in ZCode over 6. Both keep `installed_plugins.json` and `known_marketplaces.json` and `cache/<marketplace>/<plugin>/<version>/`.
- `~/.claude/settings.json` holds an `env` block with an auth token. The inventory never reads nor shows an `env` block.
- 27 of his 74 projects hold a `.claude/`, `.agents/` or `.zcode/` folder (skills above all, `agents/` in four of them).
- skills.sh answers a search in JSON: `GET https://skills.sh/api/search?q=<words>&limit=<n>` gives `{ skills: [{ id, source, skillId, name, installs }], count }`. A marketplace of plugins is a file `.claude-plugin/marketplace.json` (`name`, `owner`, `plugins: [{ name, description, category, source, homepage }]`), read on GitHub at `https://raw.githubusercontent.com/<owner>/<repo>/HEAD/.claude-plugin/marketplace.json`.

**In ECC** (`skills/ecc`, vendored at 2.2.3)

- `loop-design-check`: a loop is built only if the task repeats, its verification can be automated, the budget can take it and the agent can run and see the result; a retry cap of 3, then a human; three red lines: the "done" is flipped by a human, a responsibility whose failure cannot be afforded is never handed over, and the more a loop rewrites its own rules the stricter the review before the action.
- `orch-pipeline`: two gates (after the plan, before the commit), everything between flows.
- `hookify-rules`: a rule is a Markdown file with a front matter (`name`, `enabled`, `event`, `conditions`) and a body, read at the moment of the event.
- `continuous-learning-v2`: an instinct learned in one project is promoted to every project when the same one is met in two projects with a confidence of 0.8.
- `config-gc`: never delete on its own, a soft delete first, one answer per candidate.

## Words

| French | English | What it names |
|---|---|---|
| sous-agent | subagent | A session born inside another session, launched by the agent of that session; and the definition that describes such a helper (name, description, tools, model, instructions). |
| session mère | parent session | The session whose agent launched a subagent. |
| inventaire | inventory | What the agent tools hold on the machine: skills, subagents, hooks, commands, plugins, MCP servers. |
| marketplace | marketplace | A registry where a skill or a plugin is found, read and scanned before being installed. |
| compétence | skill | Unchanged: a file `SKILL.md` and its folder. |
| savoir-faire appris | learned skill | Unchanged: what the assistant kept for itself. |
| hook | hook | A rule of ThinnyTT: an event and conditions, then an action. |
| commande | command | A named order template, typed `/name arguments`. |
| vérificateur | verifier | A shell command whose exit code says whether a goal is met. |
| plafonds | caps | The most a loop may spend: rounds, dollars, minutes. |

## Approaches considered

### Reading a subagent

- **A. The link read in the store of the agent (chosen).** ZCode says it (`parent_id`, and the spawn in the mother carries the type and the task); Claude Code files it (`subagents/agent-<id>.jsonl`, `isSidechain`); Hermes has the column.
- B. Guessed from the shape of the first message, a brief starting with "You are": what the titler does today. Fragile, and a main session briefed as a specialist looks alike.
- C. Read only in the sessions ThinnyTT launches: his sessions are his own, read from disk.

### Where a child is drawn

- **A. Folded under its mother everywhere, a block in the page of the mother (chosen).** A child lives inside the turn of its mother: that is what the stores say.
- B. A filter "subagents", shown by default: nothing changes for him.
- C. A page of its own: one more place to look.

### The inventory

- **A. One scanner over the files, computed when a page asks for it (chosen).** `harness-inventory.ts`: a pure function over a file system it is given, kept 60 seconds by the daemon.
- B. A table filled at start: the start already takes seconds, and the table is false as soon as a file moves.
- C. Ask each agent its list (`claude plugin list`, `zcode skills list`): one process each, formats that are not documented, and nothing lists hooks or commands.

### Installing

- **A. ThinnyTT downloads at a commit and writes where it is told (chosen).** A skill once in its own store, linked into the folders of the chosen agents. A plugin in its own store, indexed. For Claude Code itself, its own command, on a click of its own.
- B. Always `npx skills add`: a third-party package at its latest version at run time, and its `-y` never asks.
- C. Only the native commands: nothing for ThinnyTT, and the syntax of ZCode is not documented.

### Hooks

- **A. Rules on the events of the daemon (chosen).** A session starts, waits, ends well, fails, stays silent, is run again; a scheduled task is missed or done. ThinnyTT already emits them to the console.
- B. Hooks inside the agents (before each tool call): ThinnyTT would edit the settings of Claude Code. Left as a lead.
- C. A setting per need, as today: each new need is code.

### Commands

- **A. A table of commands (chosen).** Expanded by ThinnyTT, sent as an order: skills, specialist and stage apply.
- B. Files in `.claude/commands`: one agent only.
- C. The scheduled tasks: they repeat, a command runs when it is typed.

### Loops

- **A. A goal with a verifier and caps (chosen).** The goal loop exists; it gets a machine-decidable end and three ceilings. A scheduled task may carry one.
- B. A graph engine: the board of actions and the missions cover the rest.
- C. A skill of ECC briefed to the agent: what exists today, with no cap.

## The design

### 1. Subagents: the sessions (plan 1)

#### The link in the base

Four columns on `sessions`, additive, never in the list of migrations (as `initProjectColumns()` does, `db.ts`):

| Column | Holds |
|---|---|
| `parent_native_id` | The id of the mother in the store of the agent. Null for a main session. |
| `parent_session_id` | The id of the session mother in ThinnyTT, when it is known. Null for an orphan. |
| `subagent_type` | The definition the agent used (`general-purpose`, `Explore`, `code-reviewer`). |
| `subagent_task` | The description the agent gave when launching it. |

A session is a subagent when `parent_native_id` is not null (`isSubagent`, in shared). The link is resolved when the mother is in the base (same agent, same native id); an orphan stays a subagent, hidden with the others, found by the search.

#### Reading

- **ZCode.** The window counts main sessions: the 100 most recently updated with `parent_id IS NULL`. Then the children of these mothers (`session_parent_idx`), at most 600 per mother and 2,500 children over all the mothers, the newest kept. The type and the task of each child are read in the parts of its mother where the tool is `Agent` (`json_extract` on `data`: `metadata.childSessionId`, `state.input.description`, `state.input.subagent_type`), once per mother and per `time_updated` of the mother: a mother that did not change is not read again.
- **Claude Code.** Each transcript read (`<projects>/<slug>/<sessionId>.jsonl`) looks for the folder `<sessionId>/subagents/`: every `agent-<agentId>.jsonl` is a child, native id `<slug>/<sessionId>/agent-<agentId>`, its mother the session of that id. Its type and task come from the `tool_use` named `Agent` of the mother whose `prompt` equals the first user text of the file; without a match, from the tool result that names the `agentId`; without either, the type is null. A line with `isSidechain: true` inside the file of the mother is left out of its transcript.
- **Hermes.** `sessions.parent_session_id`, as read today for the title.
- **The rows written before.** At the first opening after the migration, each discovered session of ZCode and of Hermes in the base is read again in the store of its agent for its parent (one query by slices of native ids), then linked. A flag of `schema_flags` says it was done.
- **A session ThinnyTT launches** whose agent spawns helpers: the children are discovered in the store of the agent like the others, and link to it.

#### The spawn in the transcript

A tool call named `Agent` or `Task` in the messages of a mother carries `childSessionId`: the id in ThinnyTT of the session it launched, when that one is in the base. The daemon sets it when it imports a discovered transcript (ZCode: `metadata.childSessionId`; Claude Code: the sidechain whose first text equals `prompt`), and for a session it launches when the result of the call names the agent (Claude Code writes `agentId: <id>` in it).

#### Lists, figures, the Slime

- `listSessions` answers the main sessions alone unless it is asked `subagents: "show"`. The rail, Tâches, the board, the kanban, the table of a project and the journal of a project show main sessions; the lists of the console follow the switch `subagentsInLists` (below). The Slime counts the main sessions alone, whatever the setting: a subagent lives inside its mother. The search answers everything, a subagent marked as one.
- Each main session carries `subagentCount` (one grouped query).
- A subagent keeps the figures of its own turn. The block of its mother gives the total of its subagents. The report of usage sums every session as today: nothing is counted twice.
- Deleting a mother deletes its subagents, their costs kept as for any session.

#### Titles

The titler only skips a subagent. Its title is set by the adapters, where the child is read: the task of its spawn, else the title the agent wrote itself, else its type, marked `title_source` `agent`. No prefix is stored: the console says the kind (the strip, the line of the mother, the mark of the search).

#### The page of a session

- Under the bar of a mother, a strip « Sous-agents · 5 » opens on the list: the state of each, its type, its task, when it started, how long it ran, what it cost, and its page one click away.
- In the thread, the card of the call that launched it names the child: its task, its type, its state. The link to its page shows only when the call falls inside the tail of the transcript the page shows (the last 120 messages for ZCode): the strip is the complete way to every child.
- The page of a subagent says « Sous-agent de <mother> » under its title, a link back, and its own children when it launched some.
- The lists: a switch « Afficher les sous-agents » in the section Actions | Sessions of a project (setting `subagentsInLists`, off by default); the card of a mother shows « 3 sous-agents » in its line of figures; with the switch on, the row of a subagent says « Sous-agent » at the head of its line of meta.

### 2. The inventory (plan 2)

`harness-inventory.ts` reads the files and answers one object:

```ts
type HarnessKind = "skill" | "subagent" | "hook" | "command" | "plugin" | "mcp";
type HarnessScope = "user" | "project" | "plugin";
interface HarnessItem {
  kind: HarnessKind;
  scope: HarnessScope;
  name: string;
  description: string;
  path: string;                    // absolute path of the file that defines it
  tools: string[];                 // "claude", "zcode", "hermes", "thinnytt"
  source?: string;                 // the plugin or the marketplace that brought it
  detail?: {
    model?: string; tools?: string[]; skills?: string[];
    events?: string[]; matcher?: string;      // a hook
    argumentHint?: string;                    // a command
    version?: string; servers?: string[];     // a plugin
    learned?: boolean; specialist?: boolean;  // ThinnyTT
  };
  enabled?: boolean;
}
interface HarnessInventory {
  generatedAt: string;
  items: HarnessItem[];
  counts: Record<HarnessKind, number>;
  warnings: string[];
}
```

| Agent | Skills | Subagents | Hooks | Commands | Plugins | MCP |
|---|---|---|---|---|---|---|
| Claude Code | `~/.claude/skills/*/SKILL.md`, `.claude/skills/` of the project; a link is followed, the item carries the real path and the tools that reach it | `~/.claude/agents/*.md`, `.claude/agents/` | `hooks` of `~/.claude/settings.json`, of `.claude/settings.json` and `settings.local.json`; the scripts of `~/.claude/hooks/` | `~/.claude/commands/**/*.md`, `.claude/commands/` | `installed_plugins.json`, `known_marketplaces.json`; what each folder holds is counted | `.mcp.json` of the project and of a plugin: the names of the servers |
| ZCode | `~/.zcode/skills/*/SKILL.md`, `.zcode/skills/` | `~/.zcode/agents/*.md`, `.zcode/agents/` | none declared outside its plugins | `~/.zcode/commands/*.md`, `.zcode/commands/` | `~/.zcode/cli/plugins/installed_plugins.json`, `known_marketplaces.json` | `mcp` of `~/.zcode/cli/config.json`: the names |
| Hermes | `~/.hermes/skills/*/SKILL.md` | the profiles of `~/.hermes/profiles/` | the scripts of `~/.hermes/hooks/` | none | `~/.hermes/plugins/` | the names under `mcp_servers` of `config.yaml`, read line by line |
| Shared | `~/.agents/skills/*/SKILL.md`, `.agents/skills/` of the project: one item, every tool that links to it | | | | | |
| ThinnyTT | the sources of the base (counted by source), the savoir-faire appris, the skills installed by the marketplace | the specialists, the definitions | the hooks of plan 5 | the commands of the composer, those of plan 5 | | those injected in the sessions |

- A hook is shown by its events, its matcher and its command, the home shortened to `~`. An `env` block is never read, so never shown.
- A definition is shown by its description, its tools, its model and the skills it names.
- Caps: 400 items, the first 8 KB of each file; beyond, a warning says how many were left out.
- The page Inventaire of the settings (group Agents): the counts by kind as filters, a filter of tool and one of scope (the account, a project chosen, the plugins), a search, « Actualiser », the date of the reading. A row: kind, name, tools, description on one line, « Lire ». The reader draws the file as Markdown, its front matter as facts.
- The tab Compétences et agents of a project gains a section « Outils du dossier »: what its `.claude/`, `.zcode/` and `.agents/` declare.
- The list « Compétences installées » of the page Compétences moves to the inventory.

### 3. Definitions of subagents (plan 3)

Table `subagents`: `id, slug UNIQUE, name, description, instructions, tools_json, model, skills_json, source, available (1 by default), retired_at, created_at, updated_at`.

- **Imported** from the inventory (« Importer dans ThinnyTT »): the front matter and the body are copied; the source says the tool and the path.
- **Created by hand** (group « Sous-agents » of the page Agents: name, description of when to use it, instructions, tools, model, skills of the base) **or by voice** (`create_subagent`).
- **From a specialist**: « En faire un sous-agent » writes a definition from its profile (the domain as description, the mission and the way it works as instructions).
- **Given to the sessions ThinnyTT launches.** Every definition available is passed to each session Claude Code with `--agents <json>` (`{"<name>": {"description", "prompt", "tools", "model"}}`), a capability `acceptsInlineSubagents` of the adapter.
- **Given to an agent tool** (« Ajouter à Claude Code », « à ZCode », « à Hermes »): the file `<home>/.<agent>/agents/<slug>.md` is written with a last line that marks it as written by ThinnyTT. A file that exists and was not written by ThinnyTT is never replaced: the line says so. « Retirer de <agent> » removes the file ThinnyTT wrote.
- **Delegation by the assistant.** The tool `delegate({ name, task, project, agentType? })` creates a session titled « Sous-agent <name> : <task> », briefed with the definition in a block `[ThinnyTT subagent]` placed where the block of a specialist is, and watched as any session the assistant launches (the follow-up answers in the thread). It is a tool of order: once a message.
- `subagent_type` on the sessions keeps what the agent used; a session created by `delegate` carries the slug of the definition.

### 4. The marketplace (plan 4)

#### Sources

- **skills.sh**, searched through its JSON API. A result is a name, a source `owner/repo`, a count of installs. The skill is placed in its repository by one call to the tree of GitHub (`/git/trees/<commit>?recursive=1`): the entry `SKILL.md` whose folder or front matter bears the name. The commit comes from `/commits/<default branch>`.
- **A marketplace of plugins**: a GitHub repository `owner/repo` or an address `https://` given by the owner, holding `.claude-plugin/marketplace.json`. Two are offered as shortcuts, the two he already uses: `anthropics/claude-plugins-official` and `affaan-m/ECC`. A `source` of a plugin is read as a path of the repository, as `github`, as `git-subdir` or as `url`; any other form is listed as not supported.
- Hosts and only these: `skills.sh`, `api.github.com`, `raw.githubusercontent.com`, and the address of a manifest given by the owner. `https` only, no identifier in an address, at most two redirects, 15 seconds, 2 MB for a JSON, 2 MB for a file, 10 MB for a skill or a plugin, text files only for the scripts.

#### Read, then install

- « Lire et vérifier » downloads the files into a temporary folder under `~/.thinnytt/tmp/` and answers the main file and the scan.
- **The scan states facts and gives no verdict** (`marketplace-scan.ts`, pure): the shell commands the texts tell the agent to run (`npx`, `pip install`, `npm install`, `brew install`, `curl | sh`, `chmod +x`), the network calls and their domains, the files written outside the folder, the reads of `.env` or of tokens, an `allowed-tools` header, the hooks declared and their events, the MCP servers declared and their commands, the scripts carried, the size. Three words rank it: « rien à signaler », « à lire », « à vérifier avant d'installer » (it installs software, declares hooks, or reads secrets).
- « Installer » opens only once the scan was shown.

#### What an install writes

| | For ThinnyTT | For Claude Code | For ZCode | For Hermes |
|---|---|---|---|---|
| A skill | `~/.thinnytt/skills/<name>/`, a source `user` of the base | a link `~/.claude/skills/<name>` | a link `~/.zcode/skills/<name>` | a link `~/.hermes/skills/<name>` |
| A plugin | `~/.thinnytt/plugins/<marketplace>/<plugin>/`: its skills a source of the base, its agents and commands in the inventory, its hooks and MCP servers shown and not loaded | its own command, on « Ajouter à Claude Code » (`claude plugin marketplace add`, then `claude plugin install`) | a lead: the syntax of its command is not documented | a lead |

- A path that exists is never replaced: the line says « déjà présent ».
- A plugin of ThinnyTT may be switched « Charger dans les sessions Claude Code »: then each session Claude Code that ThinnyTT launches receives it with `--plugin-dir`. The line says that its hooks then run.
- Table `installed_extensions` (`kind, name, marketplace, source, path_in_repo, commit, installed_path, targets_json, files_json, installed_at, updated_at, removed_at`) and `marketplaces` (`name, source, description, owner, commit, manifest_json, added_at, updated_at`). « Mettre à jour » reads the commit again and replaces the files of ThinnyTT alone; « Retirer » removes what ThinnyTT wrote, in two clicks.
- The page Marketplace (group Agents): « Rechercher une compétence », « Marketplaces de plugins », « Plugins de <marketplace> », « Installés ».
- The assistant: `search_skills`, `read_skill`, `install_skill` (a proposal: it writes on the machine), so that « trouve une compétence pour X et installe-la » works by voice.

### 5. Hooks (plan 5)

Table `hooks`: `id, name, enabled, event, conditions_json, action_json, fired_count, last_fired_at, created_from, created_at, updated_at`.

| Event | Fires when |
|---|---|
| `session.started` | an order leaves in a session ThinnyTT launches |
| `session.waiting` | a session waits for a decision |
| `session.completed` | a turn ends well |
| `session.failed` | a turn ends in failure, a cut order included |
| `session.silent` | nothing was written for the time of the setting |
| `schedule.missed`, `schedule.done` | a scheduled task |
| `subagent.done` | a subagent of a session ThinnyTT launched ends |

- **Conditions**: the project, the agent, a text found in the summary of the session.
- **Actions**: `notify` (a line in the thread of the assistant, spoken, sent to Telegram when it is on), `order` (an order sent to the same session, or a new session of a project with an agent and a specialist), `command` (a shell command in the folder of the project, through the guarded runner of `computer_run_command`, two minutes at most, its output kept), `note` (a fact for the memory of the project).
- **The caps** (`HookRunner`): a session launched by a hook carries the depth of its mother; at depth 2 no hook of action `order` fires for it; at most 6 fires an hour and 20 a day for one hook; an event fires a hook once. Each fire is a row of `hook_fires`, read in the page.
- **Created** by hand (page Automatisations, group « Hooks ») or by voice. A hook that launches a session or a command goes through a proposal, as a scheduled task does; one that notifies or notes is created at once.
- The setting `hooksEnabled` (on) stops every hook at once.

### 6. Commands (plan 5)

Table `commands`: `id, name UNIQUE, description, template, project_id, agent_type, specialist_id, enabled, created_from, created_at, updated_at`.

- A name: `^[a-z][a-z0-9-]{0,31}$`, and never one of the built-in commands. A template holds `{args}`, or `{1}` to `{9}`, and several lines.
- In the composer, `/name arguments` is resolved by the daemon: the template is expanded and sent as an order, with the skills, the specialist and the stage of the session. The suggestions of the composer name each custom command with its description.
- A command of an agent read in the inventory is imported by a click: its body becomes the template, `$ARGUMENTS` becomes `{args}`.
- Created by hand (page Automatisations, group « Commandes ») or by voice (`create_command`), through a proposal.

### 7. Loops: a goal with a verifier and caps (plan 5)

- A goal gains `verify_command`, `max_cost_usd`, `max_minutes` and `started_at`. Before each round: the cost spent since the start and the time spent are compared with the caps; with a verifier, it runs in the folder of the project (the guarded runner, two minutes): exit 0 ends the loop as met, anything else gives its output (the last 2000 characters) to the next round.
- Every goal has caps: the rounds (10 today), the cost (5 USD) and the minutes (120). Three settings hold the defaults; the form of the goal and the form of a scheduled task hold the three fields and the verifier.
- A scheduled task may carry a goal: its session then loops under the same caps.
- `/loop <objective>` is another name of `/goal <objective>`.
- When a cap is reached the session says which one, and waits: nothing is launched again on its own.

### 8. The tools the agent makes (plan 5)

| Tool of the assistant | Writes | How |
|---|---|---|
| `save_skill({ name, description, body })` | `~/.thinnytt/skills/<name>/SKILL.md` | at once, a line in the thread; the skill joins the base as `user` |
| `promote_learned_skill({ name })` | the same, from a savoir-faire appris | at once; the source says which one |
| `create_subagent({ name, description, instructions, tools?, model?, skills? })` | the table `subagents` | at once |
| `delegate({ name, task, project, agentType? })` | a session | at once, watched |
| `create_command({ name, description, template, project? })` | the table `commands` | a proposal |
| `create_hook({ name, event, action, conditions? })` | the table `hooks` | a proposal when the action launches a session or a command, at once otherwise |
| `list_hooks`, `delete_hook`, `list_commands`, `delete_command` | | a proposal for a deletion |
| `search_skills`, `read_skill`, `install_skill` | `installed_extensions` | a proposal for an install |
| `set_goal({ objective, verifyCommand?, maxCostUsd?, maxMinutes? })` | `session_goals` | at once |

- In a session that ThinnyTT launches in Claude Code, the server MCP of the daemon (the one of Computer Use) gains `thinny_save_skill`, `thinny_save_subagent` and `thinny_save_command` (they write in the store of ThinnyTT alone) and `thinny_install_skill` (it asks: a card of approval in the console, as for a tool).
- **The rules of ECC built in**: the "done" of a loop with a verifier is never the word of the model alone; a hook never publishes, merges nor pays: its actions are the four above; each creation is a line in the thread and a row of the settings, and each creation by voice that acts outside ThinnyTT waits for a « oui ».

## Data

All additive, through a function that tolerates its own presence, never in the list of migrations.

| Table | Columns |
|---|---|
| `sessions` (altered) | `parent_native_id`, `parent_session_id`, `subagent_type`, `subagent_task` |
| `subagents` | `id, slug UNIQUE, name, description, instructions, tools_json, model, skills_json, source, available, retired_at, created_at, updated_at` |
| `marketplaces` | `id, name UNIQUE, source, description, owner, commit, manifest_json, added_at, updated_at` |
| `installed_extensions` | `id, kind, name, marketplace, source, path_in_repo, commit, installed_path, targets_json, files_json, installed_at, updated_at, removed_at` |
| `hooks` | `id, name, enabled, event, conditions_json, action_json, fired_count, last_fired_at, created_from, created_at, updated_at` |
| `hook_fires` | `id, hook_id, event, session_id, outcome, created_at` |
| `commands` | `id, name UNIQUE, description, template, project_id, agent_type, specialist_id, enabled, created_from, created_at, updated_at` |
| `session_goals` (altered) | `verify_command`, `max_cost_usd`, `max_minutes`, `started_at` |
| `schedules` (altered) | `goal_json` (objective, verifier, caps) |
| `schema_flags` | `subagent_backfill_done` |

Folders of the account, under `~/.thinnytt/`: `skills/<name>/` (a skill installed or saved), `plugins/<marketplace>/<plugin>/`, `tmp/marketplace/` (emptied at start).

## Routes

Every answer is wrapped (`{ inventory }`, `{ hooks }`, ...), as the routes of today.

| Method and path | Answers |
|---|---|
| `GET /api/sessions?subagents=show` | the subagents too |
| `GET /api/sessions/:id` | `subagents: SubagentSummary[]`, `parent: { id, title } or null` |
| `PATCH /api/settings` | `subagentsInLists` |
| `GET /api/harness?project=<id>` | `{ inventory }` |
| `POST /api/harness/refresh` | `{ inventory }` |
| `GET /api/harness/file?path=` | `{ file }`; 404 for a path the inventory did not list |
| `GET, POST /api/subagents`, `PATCH, DELETE /api/subagents/:id` | `{ subagent }`, `{ subagents }` |
| `POST /api/subagents/:id/export`, `DELETE /api/subagents/:id/export/:tool` | `{ subagent, exported: string[] }` |
| `POST /api/subagents/import` | `{ subagent }` (a path of the inventory) |
| `GET /api/marketplace/search?q=` | `{ results }` |
| `GET, POST, DELETE /api/marketplace/marketplaces[/:id]`, `POST .../:id/refresh` | `{ marketplaces }`, `{ marketplace }` |
| `GET /api/marketplace/marketplaces/:id/plugins` | `{ plugins }` |
| `POST /api/marketplace/read` | `{ item, files, scan }` |
| `POST /api/marketplace/install` | `{ installed }` |
| `GET /api/marketplace/installed`, `POST .../:id/update`, `DELETE .../:id`, `POST .../:id/claude` | `{ installed }` |
| `GET, POST /api/hooks`, `PATCH, DELETE /api/hooks/:id` | `{ hooks }`, `{ hook }`, `{ fires }` |
| `GET, POST /api/commands`, `PATCH, DELETE /api/commands/:id` | `{ commands }`, `{ command }` |
| `POST /api/commands/import` | `{ command }` |
| `POST /api/sessions/:id/goal` | gains `verifyCommand`, `maxCostUsd`, `maxMinutes` |
| `POST /api/assistant/skills/:id/promote` | `{ skill, installed }` |

The phone keeps its rights: it reads the inventory, the definitions, the marketplaces and what is installed; it changes none of them (a non-GET under these prefixes is refused, as for `/api/projects/:id/skills`).

## Settings

| Key | Default | Holds |
|---|---|---|
| `subagentsInLists` | `false` | the subagent sessions in the lists |
| `hooksEnabled` | `true` | the hooks fire |
| `goalMaxRounds` | `10` | rounds of a goal |
| `goalMaxCostUsd` | `5` | dollars of a goal |
| `goalMaxMinutes` | `120` | minutes of a goal |
| `silenceMinutes` | exists | the event `session.silent` |

## Decisions taken in his place

Each says where it changes.

1. A subagent is read in the store of the agent, never guessed from a message: the three adapters (`childIds`, `discoverSessions` of `claude.ts` and `hermes.ts`).
2. The link is the native id of the mother, and the id of its session when it is known: `sessions.parent_native_id`, `parent_session_id`.
3. A subagent is hidden from every list by default and found by the search: `subagentsInLists`, `listSessions`.
4. The window of ZCode counts main sessions and the children come with their mothers: `RECENT_SESSIONS`, `CHILDREN_PER_PARENT_MAX` in `zcode.ts`.
5. A subagent is never named by the model: `listSessionsToTitle`; the titler only skips it, its title comes from the adapters.
6. The figures of a subagent stay its own, the usage report counts it: no roll-up anywhere.
7. Deleting a mother deletes its subagents: `deleteSession`.
8. A subagent of Claude Code kept in the file of its mother (`isSidechain`) is not shown: `loadDiscoveredMessages` of `claude.ts`.
9. The inventory is read from the files when a page asks, kept 60 seconds, and never reads an `env` block: `HARNESS_TTL_MS`, the reader of settings in `harness-inventory.ts`.
10. A definition lives in ThinnyTT; its file in an agent tool is marked and never replaces another: `exportSubagentFile` in `subagents.ts`.
11. A definition available goes to every session Claude Code that ThinnyTT launches: `acceptsInlineSubagents` in `claude.ts`.
12. The assistant delegates by creating a session of its own: the tool `delegate` in `assistant.ts`.
13. A skill is written once in `~/.thinnytt/skills` and linked into the agents; a plugin in `~/.thinnytt/plugins`: `installed_extensions`.
14. Nothing third-party runs to install: `marketplace.ts` downloads at a commit.
15. The scan states facts and opens the install once shown: `marketplace-scan.ts`.
16. The hooks and the MCP servers of a plugin are shown and not loaded unless « Charger dans les sessions Claude Code » is on: `loadInSessions` of an installed plugin.
17. A plugin joins Claude Code through its own command, on a click of its own: `addToClaudeCode`. ZCode: a lead.
18. A hook acts on the events of the daemon, never inside a tool call: `HOOK_EVENTS`.
19. Caps on every hook (depth 2, 6 an hour, 20 a day), a proposal for one that launches a session or a command: `HookRunner`.
20. A custom command is expanded by ThinnyTT and sent as an order: `resolveCommand` in `commands.ts`.
21. Every goal has three caps, a verifier is optional, `/loop` names `/goal`: `session_goals`, `commands.ts`.
22. The assistant creates a skill or a definition at once, a hook or a command by proposal, anything outside ThinnyTT by proposal: the gates of `executeTool`.
23. Three pages more in the group Agents (Marketplace, Inventaire, Automatisations) and a group « Sous-agents » in the page Agents: `settingsNav.ts`.

## What stays out, and leads

- Hooks inside a tool call of an agent (before a command runs): the hooks of the agents are shown, ThinnyTT writes none in their settings.
- The native command of ZCode for its marketplaces and its plugins: its syntax is not documented.
- The profiles of Hermes as definitions: shown in the inventory.
- A workflow in a graph: the board of actions and the loops cover it.
- An agent of a session that creates a tool for the other agents (a definition exported, a skill linked): only the store of ThinnyTT is open to a session.
- The phone: the new pages are readable there in its layout of today.

## Verification of the whole

Each plan ends the same way: the types of the three packages, the suites of the three packages on a clean export, the eight tests of the installed bundle, a rehearsal on a copy of his base in a false home (the stores of his agents linked, read alone), the deployment when no session of the daemon runs nor waits, a backup of the bundle in `dist/backup/`, then commit, push and a pull request into `main`. At the end, a sheet before and after, shown in the chat and opened in his browser.
