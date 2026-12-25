# Working on ThinnyTT

[AGENTS.md](../AGENTS.md) contains the shared instructions. Claude Code imports them through [CLAUDE.md](../CLAUDE.md). These settings apply to this repository. The app ships its own [skill catalog](../skills/).

## Getting started

Run `bun install` at the repository root and start a new session. In Codex, review the two project hooks under `/hooks` or **Settings → Hooks** and approve them to enable them. The Bun commands work independently.

| Command | Purpose |
| --- | --- |
| `bun run agent context` | Group local Git changes and preview the checks. |
| `bun run agent budget` | Count characters in shared instructions, skill headers and on-demand bodies. |
| `bun run agent check` | Check affected areas, including staged and untracked files. |
| `bun run agent check packages/ui/tests/actions-board.test.tsx` | Run one test file from its workspace. |
| `bun run agent check ui` | Check types and tests in one workspace. Also accepts `daemon` or `shared`. |
| `bun run agent check agents` | Check scripts, profiles, symlinks, inventory discovery and hooks. |
| `bun run agent check native` | Run native macOS probes without rebuilding the bundle. |
| `bun run agent check all` | Check all three workspaces, agent configuration and native probes. |

Automatic selection checks all three workspaces after changes to `shared`, dependencies or unknown areas. Documentation-only changes trigger no suites. Checks stop at the first failed process and preserve its exit code. Add `--full` for complete logs. Verify the app bundle separately with `bun run build:app && bun run test:e2e`.

Daemon checks use a temporary home and a filtered environment, with `bun`, `node` and the ripgrep of the machine on its PATH. Run `bun run test:daemon offline` for file-only checks, `bun run test:daemon loopback` for local sockets, or `bun run test:daemon macos` for Chrome and the installed voice worker. Add a test file name to narrow a lane. A preload rejects external fetch requests. No provider credentials are needed.

## Skills, agents and commands

Codex can select relevant skills automatically. Invoke a skill directly with `$tt-ui` or `$tt-tokens`, for example. Relative symlinks under `.claude/` and `.zcode/` expose the same directories to ThinnyTT's inventory.

| Skill | Scope |
| --- | --- |
| [tt-contracts](skills/tt-contracts/SKILL.md) | HTTP and WebSocket contracts, Slime state |
| [tt-daemon](skills/tt-daemon/SKILL.md) | Bun, SQLite, sessions and the assistant |
| [tt-ui](skills/tt-ui/SKILL.md) | React, themes and translations |
| [tt-macos](skills/tt-macos/SKILL.md) | Shell, speech, helper and app bundle |
| [tt-harness](skills/tt-harness/SKILL.md) | Inventory, project tools and bundled skills |
| [tt-tokens](skills/tt-tokens/SKILL.md) | Repository context and daemon prompts |

Three profiles have read-only instructions. Request `tt-impact` to trace dependencies, `tt-review` for code review or `tt-cost` for a context audit. The Markdown profiles in [agents/](agents/) match the TOML profiles in [.codex/agents/](../.codex/agents/). No hook starts a subagent.

In Claude Code, use `/tt-context`, `/tt-check ui`, `/tt-budget`, `/tt-review` or `/tt-handoff`. These [commands](commands/) require explicit invocation to keep their descriptions out of routine context. In Codex, use the Bun commands above or ask for a review or handoff in plain language.

## Context and privacy

- `SessionStart` stays silent on a clean tree. Otherwise, it reports counts by area without file names or contents. Git can group an untracked directory into a single entry.
- `Stop` warns when `git diff --check HEAD` finds issues in tracked changes, including pre-existing changes. Both hooks are nonblocking. They skip prompts and transcripts and write no logs.
- [.codex/config.toml](../.codex/config.toml) sets `tool_output_token_limit` to 4,096 for this project. If output is truncated, narrow the test or section. The `--full` flag removes the Bun script's limit. Client limits still apply.
- `budget` excludes tools, agent profiles and personal settings. Use provider metrics on comparable tasks for token counts and actual costs.

See the [Codex hooks guide](https://learn.chatgpt.com/docs/hooks), [Claude Code hooks reference](https://code.claude.com/docs/en/hooks) and [Claude Code skills guide](https://code.claude.com/docs/en/skills).
