# ThinnyTT

A lightweight macOS app for running and supervising AI agents from one place, using voice or text in French and English.

ThinnyTT works with **Claude Code**, **ZCode**, **Hermes**, and agents that support **ACP (Agent Client Protocol)**. A floating **chibi** (the Slime by default, thirteen others to choose from) keeps open sessions visible on your desktop. **Jarvis**, the assistant, answers in text and speech and helps you manage projects, sessions, and scheduled tasks.

## Features

- **Desktop companion.** See session states from the floating chibi, menu bar, or console. Fourteen chibis, chosen in Settings or from the menus of the desktop: five drawn in code, five painted sprite packs and four drawn in pixel art, each pack with one animation for each of the eight states (idle, working, thinking, speaking, needs approval, error, standby, listening). Left alone it stirs from time to time and says a short sentence in a bubble, in French or in English, and one at each event. Use `Option+Space` to start a voice instruction.
- **Session management.** Group sessions by project, search transcripts, inspect tool calls and Git diffs, and follow tasks and sub-agents.
- **Voice and text.** Use Apple speech recognition and synthesis, an optional local Qwen3-TTS engine, or a cloud voice provider. Wake the assistant with “hello <name>”.
- **Goals and schedules.** Continue a session toward an objective or run tasks once, at intervals, daily, or weekly.
- **Built-in agent.** Run a session, a scheduled task, or a task delegated to Jarvis on ThinnyTT's own agent, with no coding CLI installed. Each adapter declares what its tool supports, shown as a capability matrix in Settings, and the private knowledge of each tool (its skills folders, its credential files) stays behind its adapter.
- **Skills.** Discover project and user skills, pin them to sessions, and select relevant guides from the bundled skill sources.
- **Inventory.** List, in the Inventory page of the settings, every skill, sub-agent definition, hook, command, plugin, and MCP server that Claude Code, ZCode, Hermes, the shared skills folder, and each project declare, with filters by kind, tool, and scope and a search; "Read" opens the file. The "Skills and agents" tab of a project has a "Folder tools" section, and the inventory is read-only: it never reads an env block and masks anything that looks like a key.
- **Subagent definitions.** Create a definition in Agents settings, copy one from a specialist, or import it from the inventory. By default, ThinnyTT passes up to 25 active definitions to Claude Code. Choose "Delegated only" in Agents settings to send only the selected definition on a delegated launch and omit inline profiles from ordinary sessions. Export to Claude Code or ZCode to create a marked file under the tool's `agents` folder. Export and removal preserve files without the ThinnyTT mark. Ask the assistant to delegate to a named definition to start a session briefed with its instructions.
- **Marketplace.** Search skills.sh or add a plugin marketplace in Settings → Marketplace. The preview shows the source, pinned revision, file list, and scan findings before installation. ThinnyTT stores skills under `~/.thinnytt/skills/` and links them to the clients you select. Plugins live under `~/.thinnytt/plugins/`, where their skills join the skill base. Choose whether to activate a plugin in ThinnyTT's Claude Code sessions. Updates retain a working copy if replacement fails, and removal preserves unrelated files. Ask the assistant to find a skill and propose installing it for your approval.
- **Hooks and commands.** Settings → Automations manages event rules, their history and a global stop switch. Hooks can notify, record a fact, send an order or run a reviewed local command with a two-minute timeout. Per-hook limits allow six actions per hour and twenty per day, with order chains limited to depth two. Custom slash commands expand templates with `{args}` or `{1}` to `{9}`. Preview the resulting order in the composer or import a command from a tool's inventory.
- **Verified objectives.** Set an optional local verifier and persistent limits on rounds, cost and elapsed time. Defaults are 10 rounds, USD 5 and 120 minutes. Limits gate continuation after a turn. Scheduled objectives receive a fresh window per occurrence and pause continuation when price telemetry is unavailable. `/loop` aliases `/goal`. See [goal behavior](docs/plans/2026-12-23-goal-verification.md).
- **Reusable outputs.** Ask the assistant to save a skill, promote a learned procedure, create a subagent or set an objective. Claude Code sessions receive the four `thinny_*` MCP authoring tools, including command creation. Installation requests use the marketplace approval flow. These tools remain available when Computer Use is off.
- **Voice shortcuts.** A short spoken order ("scroll down", "next tab", "open Chrome") runs with no model call, in French and in English. A Computer Use run stops when the owner takes the keyboard or the mouse back, and the assistant is told when an input changed nothing on screen.
- **Computer Use.** Let Claude Code sessions work with macOS applications through the native helper when enabled in Settings.
- **Hold to talk.** Tap `Option+Space` and the request ends after 1.2 s of silence, or hold the key and release to send. A known voice shortcut runs while you speak, before the end of the sentence.
- **Voice latency.** Each voice request keeps six clocks (endpoint, feedback, pointer, action, answer, done) in a JSONL file under `~/.thinnytt/runs`, without the text of the order. Settings > Voix shows the medians of the last seven days, `bun run voice:replay` prints them, and `bun run bench:voice` measures the path with a stub model.
- **Readiness.** `GET /api/readiness` says what is missing (a permission, a key, the helper, the link to the Mac app) and which page of System Settings fixes it. Settings > Readiness lists the checks, a notice names the first problem that blocks the voice or Computer Use, and `bun run doctor` prints the report.
- **Guide and dry run.** Computer Use has three modes: live, dry run (shows the target and posts nothing) and guide (points, circles, highlights and draws arrows without ever clicking). Say "mode guide", "mode essai" or "mode normal", or begin an order with "montre moi" or "show me" to guide for one turn.
- **Decider.** Four short judgments (is it for me, is it done, is it risky, is the plan stale) come from the model of the assistant with an offline heuristic as the fallback. A batch stops when the screen no longer matches its plan, a risky step is flagged on the live line, and the confirmation switch asks only before a risky step.
- **Faster actions.** A click on an element presses through Accessibility when its application is in front, without moving the pointer. The steps of a batch wait 60 ms instead of 120, and thirteen more voice shortcuts cover windows, Spaces and the modes.
- **Connectors.** Chat through an authorized Telegram bot or let the assistant read your Outlook inbox through Microsoft Graph.

The daemon and session database run locally. Agents, language models, connectors, and some speech recognition modes may use external services depending on your configuration. See the [usage guide](docs/usage.md) for details.

## Requirements

- macOS 13 or later with Apple Command Line Tools, including `clang`, `codesign`, and `iconutil`. Install them with `xcode-select --install`.
- [Bun](https://bun.sh) 1.2 or later.
- At least one supported agent installed locally, such as `claude`, `hermes`, or ZCode with Node.js.

The macOS app builds with Command Line Tools alone. Optional Qwen3-TTS voices require Apple Silicon, `uv`, and approximately 10.3 GB of free space.

## Build and launch

```sh
git clone https://github.com/CallixteBailly/ThinnyTT.git
cd ThinnyTT
bun install
bun run build:app
open dist/ThinnyTT.app
```

On first use, grant the macOS permissions needed by the features you enable, such as Microphone, Speech Recognition, Accessibility, and Screen Recording.

No API key is required to start the app and use its command router with locally installed agents. To have a conversation with Jarvis, configure an assistant model in Settings. Agent accounts and subscriptions are configured through the agents themselves.

## Development

Install dependencies with `bun install`, then start the daemon and console in separate terminals.

```sh
bun run dev:daemon
```

```sh
bun run dev:ui
```

Vite serves the development console at `http://localhost:5173` and proxies API and WebSocket requests to the local daemon on port `47321`.

| Command | Purpose |
| --- | --- |
| `bun run typecheck` | Check all TypeScript workspaces. |
| `bun run test` | Run daemon, shared, and UI tests with Bun. |
| `bun run build:ui` | Build the React console. |
| `bun run build:daemon` | Compile the standalone daemon. |
| `bun run build:app` | Build the macOS application bundle. |
| `bun run test:e2e` | Run native and bundle integration tests after building the app. |

See [Repository Guidelines](AGENTS.md) for coding, testing, and contribution conventions.

## Repository structure

| Path | Contents |
| --- | --- |
| `packages/shared/` | Shared types, HTTP/WebSocket contracts, the chibi registry with its gestures, its sprite packs and its eight states, and chibi state transitions. |
| `packages/daemon/` | Bun/TypeScript server, SQLite storage, agent adapters, scheduling, and Jarvis. |
| `packages/ui/` | React console, components, styles, and static assets. |
| `macos/ThinnyShell/` | Native Objective-C shell, desktop companion, speech, and on-demand `WKWebView`. |
| `macos/ThinnyCUA/` | Native helper for Computer Use. |
| `skills/` | Bundled skill sources with their licenses and pinned provenance. |
| `scripts/` | Build scripts and asset-generation tools. |
| `tests/` | Native and bundle integration tests. |
| `docs/` | Usage guide, architecture report, design specifications, and implementation plans. |

The native shell creates the console's WebView when opened and destroys it when closed to reduce idle resource use. Generated builds and local review captures are excluded from Git.

## Configuration and documentation

- [Usage guide](docs/usage.md) covers sessions, scheduling, the chibi, skills, speech, assistant memory, and connectors.
- [Environment example](.env.example) lists optional environment variables. API keys are read from the environment or macOS Keychain.
- [Product overview](PRODUCT.md) describes the intended experience.
- [Design reference](DESIGN.md) records interface decisions.
- [Linux deployment notes](scripts/linux/README.md) cover the standalone daemon and browser console. Build an archive with `bash scripts/build-linux.sh` or `bash scripts/build-linux.sh arm64`. The floating chibi and macOS Computer Use are available in the macOS app.

## License

Original ThinnyTT code is available under the [MIT License](LICENSE).

Third-party skills and components retain their own licenses. Consult the license files in their directories and the `SOURCE.json` files under `skills/` for source versions and provenance.
