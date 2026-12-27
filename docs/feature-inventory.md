# ThinnyTT feature inventory

See the [delivery plan](plans/2026-12-23-thinnytt-roadmap.md) for priorities, dependencies and release checks.

Snapshot of the working tree on 2026-12-23, branch `feat/dsh-harness-features`, base commit `373d83e`. Includes uncommitted changes and the completed harness implementation. See the [delivery verification](plans/2026-12-23-delivery-verification.md) for the candidate bundle, checks and limits.

The [follow-up improvements](plans/2026-12-23-follow-up-improvements.md) add optional reduced subagent context, persistent hook occurrence keys and live hook history with complete output.

On 2026-12-24, the branch `feat/chibis` adds the chibis: six avatars in place of the Slime alone, each with its animations. The same day, the branch `feat/chibi-states` adds four other sprite packs of the style of the Sprout Slime and, for each pack, one animation for each of the eight states, and the branch `feat/pixel-chibis` adds a second family: four monsters in pixel art by LuizMelo, drawn without smoothing, with the same eight states. On 2026-12-25, the branch `feat/chibi-life` gives them a life of their own: gestures at rest, at work and in thought, and sentences in a bubble (see the rows of section 1 and [the chibi](usage.md#the-chibi)).

**Implemented** means there is an implementation in the checkout. **Setup** means it also depends on an agent, provider, service, permission, platform or explicit opt-in. **Closed** marks a disabled feature. **Planned** describes a design with no corresponding end-to-end implementation identified. These are source findings. They do not establish which accounts are connected, how many tools are installed on a user's machine or whether every workflow passed a live trial.

## 1. Console and desktop

| Feature | State | Behavior and limits | Evidence |
| --- | --- | --- | --- |
| Main workspace | Implemented | Chat, projects, tasks, usage, memory and settings. The settings search covers 16 pages in four groups. | [Workspace](../packages/ui/src/components/SimpleWorkspace.tsx) · [Settings](../packages/ui/src/components/settings/settingsNav.ts) |
| Languages and themes | Implemented | English and French, automatic or manual appearance, five dark and four light themes. | [Shared settings](../packages/shared/src/index.ts) · [Theme rules](../DESIGN.md) |
| Expert console | Closed | The feature flag is false. Even a saved Expert preference resolves to Simple. Project sessions remain accessible through Actions. | [Flag tests](../packages/ui/tests/expert-mode-closed.test.tsx) · [Project tabs](../packages/ui/src/projectTabs.ts) |
| macOS window and menu | Setup | The Objective-C shell opens the console on demand and releases its WebView on close. | [Window](../macos/ThinnyShell/src/MainWindowController.m) · [Menu](../macos/ThinnyShell/src/AppDelegate.m) |
| Floating chibi | Setup | Fourteen chibis (Slime by default): five drawn in code with ten gestures, five painted sprite packs and four in pixel art with five clips (four for the flying eye), the five gestures of the body and one animation for each of the eight states, the same on the desktop and in the console; the pixel art is drawn without smoothing. Left alone, at rest, at work or thinking, it stirs every 14 to 30 seconds, and it says a sentence in a bubble every 26 to 56 seconds and at each event, in the language of the interface. Session and approval state, speech activity, quick view and scheduled routines on macOS. Chosen in Settings or from the menus of the desktop. | [Chibi](../macos/ThinnyShell/src/ThinnyChibi.m) · [Speech](../macos/ThinnyShell/src/ThinnyChibiSpeech.m) · [States and marks](../packages/shared/src/index.ts) · [Quick view](../macos/ThinnyShell/src/ThinnyQuickView.m) |
| Chibis in the console | Implemented | The brand, the thread and the empty states draw the chosen chibi in SVG with the numbers of the shell, and the live ones stir and say the same sentences as the desktop, over their head or beside the one at the top of the source list. The gallery of Settings > Appearance chooses it, plays its clips and shows each of the eight states. Reduce Motion stops the blinks, the gestures and the sheets of the sprite packs; the sentences still come. | [Component](../packages/ui/src/components/Chibi.tsx) · [Clock](../packages/ui/src/chibiLife.ts) · [Gallery](../packages/ui/src/components/settings/AppearanceGroup.tsx) · [Tests](../packages/ui/tests/chibi.test.tsx) |
| Browser and Linux | Setup | Local daemon and browser console. Linux packaging leaves the native chibi and Mac controls on macOS. | [Linux guide](../scripts/linux/README.md) |

## 2. Sessions and execution

| Feature | State | Behavior and limits | Evidence |
| --- | --- | --- | --- |
| Four agent paths | Setup | Claude Code, ZCode, Hermes and a configurable ACP command. Choose executables and models. Capabilities depend on the adapter. | [Adapters](../packages/daemon/src/adapters/) · [Agent settings](../packages/ui/src/components/settings/AgentsPane.tsx) |
| Session lifecycle | Setup | Discover existing work, start, continue, cancel, retry, close, reopen, archive or delete sessions. Search titles, summaries and transcripts. | [Orchestrator](../packages/daemon/src/orchestrator.ts) · [Search](../packages/daemon/src/search-snippet.ts) |
| Live inspection | Implemented | Stream events, inspect messages, reasoning when reported, tasks, questions, plans, tools, large results, Git diffs, approvals and context usage. | [Session page](../packages/ui/src/components/SessionPage.tsx) · [API](../packages/ui/src/api.ts) |
| Child sessions | Implemented | Link children to parents where relationships are recorded. Open children from a parent, search them or include them in lists. | [Discovery tests](../packages/daemon/tests/subagents-discovery.test.ts) · [Session guide](usage.md#sub-agents) |
| Local session commands | Implemented | Nine built-ins run without a model turn. `/goal`, `/skill`, `/pause`, `/resume`, `/stop`, `/retry`, `/close`, `/archive`, `/help`. | [Commands](../packages/daemon/src/commands.ts) |
| Goal loops | Setup | Optional local verifier, persistent round, cost and elapsed-time limits, cancellation and `/loop` alias. Defaults are 10 rounds, USD 5 and 120 minutes. Each scheduled occurrence starts a fresh window and requires price telemetry before unattended continuation. | [Goal behavior](plans/2026-12-23-goal-verification.md) |
| Recovery | Implemented | Detect stalled or interrupted turns. One optional retry for eligible failures, excluding missions and scheduled turns. Default idle timeout is 15 minutes. | [Recovery](../packages/daemon/src/turn-recovery.ts) · [Defaults](../packages/shared/src/index.ts) |
| Reports and recaps | Implemented | Render supported structured reports, short recaps and linked outputs when an agent returns them. | [Output format](../packages/daemon/src/task-recap.ts) · [Report view](../packages/ui/src/components/chat/ReportDocument.tsx) |

## 3. Project management

| Feature | State | Behavior and limits | Evidence |
| --- | --- | --- | --- |
| Project intake | Implemented | Detect repositories and common stacks, batch-add folders and manage defaults. Inspect folder availability and session history. | [Detection](../packages/daemon/src/project-detection.ts) · [Routes](../packages/daemon/src/server.ts) |
| Journal | Implemented | Combine work in progress, pending decisions, failures, schedules, missions and Git activity. | [Journal](../packages/daemon/src/project-journal.ts) |
| Architecture | Implemented | Generate and refresh `docs/architecture/REPORT.md` from local files, including structure, stack, entities, relationships and diagrams. | [Scanner](../packages/daemon/src/project-report.ts) · [UI](../packages/ui/src/components/report/ReportTab.tsx) |
| Branches and delivery | Setup | Inspect the production reference, pending changes and build information. Create, switch, fetch, push and delete branches with checks for active work. Remote actions need a configured remote. | [Branch rules](../packages/shared/src/branches.ts) · [View](../packages/ui/src/components/report/BranchesView.tsx) |
| Action board | Implemented | Edit and move cards through to-do, doing, review and done. Assign a stage and branch. Launching work links a session and needs an agent. | [Actions](../packages/shared/src/actions.ts) · [Board](../packages/ui/src/components/report/ActionsBoard.tsx) |
| Development servers | Setup | Detect listening processes and supported launch scripts. ThinnyTT can stop servers it started during the current daemon run. | [Server manager](../packages/daemon/src/project-servers.ts) |
| Instructions and knowledge | Implemented | Review AGENTS.md, CLAUDE.md and GEMINI.md. Edit business logic, schema and instructions. Generating draft text requires an assistant model. | [Context editor](../packages/ui/src/components/report/ContextTab.tsx) · [Knowledge](../packages/daemon/src/project-knowledge.ts) |
| Project memory and routing | Setup | Keep project-specific facts and decisions. Configure models by work stage and preview prompt blocks with their sizes and skill selection reasons. | [Project memory](../packages/daemon/src/project-memory.ts) · [Order builder](../packages/daemon/src/order-brief.ts) |

## 4. Skills, specialists and tool discovery

| Feature | State | Behavior and limits | Evidence |
| --- | --- | --- | --- |
| Bundled library | Implemented | 494 skill files from 10 pinned sources. Inspect licenses, required tools and availability. | [Catalog guide](usage.md#skills) · [Loader](../packages/daemon/src/skill-base.ts) |
| Matching and pinning | Implemented | Lexical matching maps French terms to English. Optional model ranking has a lexical fallback. Pin, exclude, annotate or limit skills by project or session. | [Matching](../packages/daemon/src/skill-match.ts) · [Project scope](../packages/daemon/src/project-scope.ts) |
| Project configuration by folder | Implemented | A folder that names React, Next.js, Remix, Preact, Expo, React Native or Prisma 7 and later sets the scope of its project on its own (general sources, framework sources, a guide), when the project is added and at each launch. Never over a scope set by hand. The skills of a closed scope are linked into `.agents/skills` and `.claude/skills` for the agents launched outside ThinnyTT: at most 24, a source of more than 16 skills never whole, kept out of git by the local exclude file. | [Folder rules](../packages/daemon/src/project-folder-skills.ts) · [Tests](../packages/daemon/tests/project-folder-skills.test.ts) |
| Skill usage | Implemented | Distinguish skills offered in an order from files actually opened by a tool. An open alone does not establish effectiveness. | [Counters](../packages/daemon/src/skill-usage.ts) |
| Specialists | Implemented | Create, edit, route to and retire reusable profiles. A model or lexical fallback can design a specialist. Its instructions accompany an order. | [Specialists](../packages/daemon/src/specialists.ts) · [Designer](../packages/daemon/src/specialist-design.ts) |
| Tool inventory | Implemented | Browse skills, subagent definitions, hooks, commands, plugins and MCP servers. Search, filter, refresh and read eligible files. Results are capped at 400 entries, with up to 8 KiB per file preview. | [Reader](../packages/daemon/src/harness-inventory.ts) · [Settings](../packages/ui/src/components/settings/HarnessPane.tsx) |
| Folder tools | Implemented | The project team tab includes a read-only project view. The scanner follows shared skill links and handles each client's supported locations. Codex TOML profiles are outside this scanner. | [Project view](../packages/ui/src/components/report/ProjectToolsSection.tsx) · [Tests](../packages/ui/tests/project-tools-section.test.tsx) |

## 5. The assistant and memory

| Feature | State | Behavior and limits | Evidence |
| --- | --- | --- | --- |
| Direct commands | Implemented | Deterministic routing and eight assistant shortcuts, including status, usage, tasks, memory, rules, stop, clear and help. Session commands are a separate set. | [Assistant](../packages/daemon/src/assistant.ts) |
| Conversation and tools | Setup | Use a configured model or local CLI for free-form conversation. Stream replies, inspect work, handle approvals, manage schedules and actions, and request weather. | [Supervisor](../packages/daemon/src/assistant.ts) · [Guide](usage.md#assistant-models-and-memory) |
| Provider routing | Setup | Choose fast and reasoning models, configure provider keys and custom compatible endpoints, test keys and fall back between configured providers. | [BYOK](../packages/daemon/src/byok.ts) · [Routing](../packages/daemon/src/model-router.ts) |
| Missions and follow-ups | Setup | Run multi-step missions, stop or resume them and receive later outcomes from monitored sessions or terminal commands. | [Mission engine](../packages/daemon/src/assistant.ts) · [Follow-ups](../packages/daemon/src/assistant-followups.ts) |
| Memory and learned procedures | Implemented | Review and edit remembered facts, import and export memory, clear history, version learned skills and roll back changes. Automatic extraction needs a model. | [Memory UI](../packages/ui/src/components/MemoryRulesPanel.tsx) · [Transfer](../packages/daemon/src/memory-transfer.ts) |
| Owner controls | Implemented | Standing instructions, rule checks, pending confirmations, repeated-call detection and handling of incomplete model replies. | [Policy](../packages/daemon/src/policy-guard.ts) · [Confirmations](../packages/daemon/src/assistant-confirmation.ts) · [Loop guard](../packages/daemon/src/tool-loop-guard.ts) |

## 6. Scheduling and cost

| Feature | State | Behavior and limits | Evidence |
| --- | --- | --- | --- |
| Scheduled runs | Setup | One-time, interval, daily or weekly tasks. Run now, pause, edit, delete, inspect history and reuse a session or start a new one. A project is optional. | [Scheduler](../packages/daemon/src/schedule.ts) · [Guide](usage.md#scheduled-tasks) |
| Suggestions and timing | Implemented | Suggest routines from activity, estimate runs and costs, handle missed runs, sleep and quiet hours. Optionally suppress duplicate recaps. | [Ideas](../packages/daemon/src/schedule-ideas.ts) · [Wake checks](../packages/daemon/src/machine-awake.ts) |
| Token and cost dashboard | Implemented | Inspect reported input, output and cache usage, monthly totals, daily spending, forecasts and CSV export. Missing provider data limits accuracy. | [Usage report](../packages/daemon/src/usage-report.ts) · [Console](../packages/ui/src/components/UsagePanel.tsx) |
| Spending controls | Implemented | Monthly limits gate goal rounds and scheduled work. A task threshold can pause a continuing goal. Their scope does not establish a universal provider billing cap. | [Enforcement](../packages/daemon/src/orchestrator.ts) |
| Context compaction | Setup | Configurable threshold for Claude Code and ZCode, default 50%. Hermes uses its own policy. Large tool outputs can be retrieved separately. | [Agent settings](../packages/shared/src/index.ts) · [Adapters](../packages/daemon/src/adapters/types.ts) |

## 7. Voice, automation and devices

| Feature | State | Behavior and limits | Evidence |
| --- | --- | --- | --- |
| Apple speech | Setup | Option+Space, optional always-on microphone, configurable wake name, silence detection, follow-ups, interruptions and echo suppression. Recognition depends on permissions and available language models. | [Voice controller](../macos/ThinnyShell/src/VoiceController.m) · [Wake phrase](../macos/ThinnyShell/src/WakePhrase.m) |
| Local voice studio | Setup | Install Qwen3-TTS, preview and save voices, apply style instructions and manage the local worker. Requires Apple Silicon, uv and model storage. | [Voice settings](../packages/ui/src/components/settings/VoicePane.tsx) · [Engine](../packages/daemon/src/tts.ts) |
| Cloud speech | Setup | Groq or OpenAI transcription and OpenAI or ElevenLabs synthesis require appropriate credentials. | [Voice providers](../packages/daemon/src/voice.ts) |
| Computer Use | Setup | Inspect apps and windows, locate elements, capture, click, type, scroll and batch actions. Requires native permissions. Session MCP injection is specific to Claude Code. | [Mac helper](../macos/ThinnyCUA/main.m) · [Scheduling policy](../packages/daemon/src/schedule-policy.ts) |
| Isolated browser | Setup | Use an optional disposable Chromium profile or Docker runner for browsing, reading, clicks, typing and screenshots. | [Browser](../packages/daemon/src/isolated-browser.ts) |
| Credential vault | Setup | Store secrets in macOS Keychain. Fill a focused desktop field on request or a matching site in the isolated browser. | [Vault](../packages/daemon/src/vault.ts) |
| Phone access | Setup | Opt in, pair with a temporary six-digit code and revoke devices. Some routes are Mac-only. The built-in network listener uses cleartext HTTP. | [Remote access](../packages/daemon/src/remote-access.ts) · [Guide](../scripts/linux/README.md) |

## 8. Messaging and external services

| Feature | State | Behavior and limits | Evidence |
| --- | --- | --- | --- |
| Telegram | Setup | An authorized chat can reach the assistant, receive task recaps and request reruns. | [Bot](../packages/daemon/src/telegram.ts) · [Connectors](../packages/daemon/src/connectors.ts) |
| WhatsApp | Setup | Send task recaps through Meta to the configured owner number. This implementation covers outbound delivery. | [Sender](../packages/daemon/src/whatsapp.ts) |
| Outlook | Setup | Microsoft Graph sign-in, read-only inbox access, optional unread-mail triage, draft suggestions and writing-style analysis. | [Mailbox](../packages/daemon/src/outlook-connector.ts) · [Triage](../packages/daemon/src/nudges.ts) · [Style](../packages/daemon/src/writing-style.ts) |
| Linear and Notion | Setup | List, create, update and comment on issues. Search, read, create and append to pages. | [Linear](../packages/daemon/src/linear-connector.ts) · [Notion](../packages/daemon/src/notion-connector.ts) |
| n8n and Composio | Setup | Inspect workflows and runs, toggle workflows or call webhooks. Composio exposes selected Gmail, Drive and Calendar operations. | [Tools](../packages/daemon/src/integrations.ts) |
| OpenConnector | Implemented | Search the bundled v1.12.1 catalog of 1,788 services and 23,306 listed actions. These counts describe the snapshot. | [Catalog](../packages/daemon/src/data/openconnector-catalog.json) |
| OpenConnector execution | Setup | Add services, link accounts with supported sign-in methods, inspect operations and run actions through a runtime with approval rules. | [Runtime](../packages/daemon/src/openconnector-connector.ts) · [Settings](../packages/ui/src/components/settings/ServicesPane.tsx) |
| ArtCraft | Implemented | The catalog of the eighteen Crafting Apps of getartcraft.com (Apache-2.0): id, name, category, page and the launch arguments of the helper (`<app>-cli mcp`, JSON-RPC over stdio). The daemon finds each app in the folders of the applications and each helper in this order: the path the owner gave, the folder ThinnyTT installed into, the bundle of the app, the four folders of tools, then the PATH. It shakes hands with a helper and keeps it for the chat. | [Catalog](../packages/shared/src/artcraft.ts) · [Service](../packages/daemon/src/artcraft.ts) · [Tests](../packages/daemon/tests/artcraft.test.ts) |
| ArtCraft tools and helpers | Setup | Install the helper of an app (latest public release, SHA-256 checked, each redirect hop checked), remove it, or name its path. Four tools for the assistant: `artcraft_list_apps`, `artcraft_find_tools`, `artcraft_describe_tool`, `artcraft_call_tool`. A tool that modifies asks first through a card that names the app, the tool, the folder and the input as it will be sent; the owner can refuse an app or ask each time. A call runs only under a folder of the settings (twelve at most), a folder of a project, a folder inside one, or the folder the daemon lends when none is named. Up to five apps and 80 tools are lent to a session of the built-in agent. The operation of a tool follows its annotation, then its name, measured on 2026-12-26 on the 713 tools of the nineteen listings of the eighteen helpers (PdfCraft in both its modes): 188 read, 503 write, 22 destructive; 496 tools as ThinnyTT starts them, PdfCraft with `--compact`. The installer, the bundle of an app and its opening are for macOS only. | [Tools](../packages/daemon/src/integrations.ts) · [Installer](../packages/daemon/src/artcraft-installer.ts) · [Settings](../packages/ui/src/components/settings/ArtCraftGroup.tsx) · [Routes](../packages/daemon/tests/artcraft-routes.test.ts) |

## 9. Development tools and harness delivery

The [repository assistant setup](../.agents/README.md) provides six development skills, three analysis profiles, five explicit commands and two lifecycle hooks. These files configure coding clients. Codex hook execution requires review. The project limit of 4,096 tokens per tool output applies to Codex, independently of ThinnyTT's runtime budgets.

| Feature | Behavior and limits | Evidence |
| --- | --- | --- |
| Subagent definitions | Implemented. Create, edit, retire, convert a specialist, import an inventory file and export an owned file to Claude Code or ZCode. Delegate through the assistant. Claude Code receives up to 25 eligible definitions by default. An optional mode limits delivery to the explicitly delegated profile. | [Daemon tests](../packages/daemon/tests/subagents.test.ts) · [Editor](../packages/ui/src/components/settings/SubagentsGroup.tsx) |
| Skill and plugin marketplace | Setup. Search, inspect a pinned source, install selected links, update with rollback, remove owned content and activate plugins explicitly. Scanning summarizes recognizable patterns and does not establish that an extension is safe. Remote service interoperability remains untested with live downloads. | [Marketplace tests](../packages/daemon/tests/marketplace.test.ts) · [Settings](../packages/ui/src/components/settings/MarketplacePane.tsx) |
| Hooks and command templates | Implemented. Eight event types, four actions, durable history and duplicate suppression, global and per-hook switches, hourly and daily caps, order depth two, command timeout and bounded output. Templates support previews and scoped imports. A command runs in the current session. Its agent reference is descriptive. | [Runner tests](../packages/daemon/tests/automations.test.ts) · [HTTP tests](../packages/daemon/tests/automation-routes.test.ts) |
| Verified objectives and authoring | Setup. A verifier confirms success independently of the model's completion marker. Save skills, promote learned procedures, author subagents and commands through the assistant or the four MCP tools. Installation and verifier proposals use owner approval. | [Verifier tests](../packages/daemon/tests/goal-verifier.test.ts) · [MCP tests](../packages/daemon/tests/thinny-mcp.test.ts) |

## Verification boundary

Type checks, shared contracts, agent configuration, UI, native probes and the rebuilt bundle pass. The daemon checks use separate offline, loopback and macOS lanes with temporary homes, fake adapters and blocked external fetch requests. Their reproducible results supersede the earlier 278-failure sandbox run. The [delivery report](plans/2026-12-23-delivery-verification.md) records exact counts and the build boundary. Live providers, marketplace downloads and personal accounts were outside the tests.
