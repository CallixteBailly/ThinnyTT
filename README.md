# ThinnyTT

A lightweight macOS app for running and supervising AI agents from one place, using voice or text in French and English.

ThinnyTT works with **Claude Code**, **ZCode**, **Hermes**, and agents that support **ACP (Agent Client Protocol)**. A floating **Slime** keeps open sessions visible on your desktop. **Jarvis**, the assistant, answers in text and speech and helps you manage projects, sessions, and scheduled tasks.

## Features

- **Desktop companion.** See session states from the floating Slime, menu bar, or console. Use `Option+Space` to start a voice instruction.
- **Session management.** Group sessions by project, search transcripts, inspect tool calls and Git diffs, and follow tasks and sub-agents.
- **Voice and text.** Use Apple speech recognition and synthesis, an optional local Qwen3-TTS engine, or a cloud voice provider. Wake the assistant with “hello <name>”.
- **Goals and schedules.** Continue a session toward an objective or run tasks once, at intervals, daily, or weekly.
- **Skills.** Discover project and user skills, pin them to sessions, and select relevant guides from the bundled skill sources.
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
| `packages/shared/` | Shared types, HTTP/WebSocket contracts, and Slime state transitions. |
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

- [Usage guide](docs/usage.md) covers sessions, scheduling, skills, speech, assistant memory, and connectors.
- [Environment example](.env.example) lists optional environment variables. API keys are read from the environment or macOS Keychain.
- [Product overview](PRODUCT.md) describes the intended experience.
- [Design reference](DESIGN.md) records interface decisions.
- [Linux deployment notes](scripts/linux/README.md) cover the standalone daemon and browser console. Build an archive with `bash scripts/build-linux.sh` or `bash scripts/build-linux.sh arm64`. The floating Slime and macOS Computer Use are available in the macOS app.

## License

Original ThinnyTT code is available under the [MIT License](LICENSE).

Third-party skills and components retain their own licenses. Consult the license files in their directories and the `SOURCE.json` files under `skills/` for source versions and provenance.
