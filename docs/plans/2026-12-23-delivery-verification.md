# ThinnyTT delivery verification

The A–E implementation is present in the working tree on `feat/dsh-harness-features`, based on `373d83e1d1c3956b0f555f12857dab5148f17dbd`. Existing local changes were retained. No commit, push or deployment was performed. Three GPT-6.2 Sol subagents handled definitions and authoring, marketplace and settings, and baseline and goal behavior.

The [feature inventory](../feature-inventory.md) describes the whole product. The [delivery plan](2026-12-23-thinnytt-roadmap.md) records the agreed order. This document records verification of the candidate.

## Delivered behavior

| Release | Result | Main regression evidence |
| --- | --- | --- |
| A | Isolated test lanes, startup cleanup, repeatable inventory and workflow checks, measured context reduction | `server-lifecycle.test.ts`, `harness-inventory.test.ts`, `session-figures.test.ts`, `project-orders.test.ts` |
| B | Stored definitions, retirement, specialist conversion, inventory import, owned export, inline Claude Code profiles and delegation | `subagents.test.ts`, `subagents-group.test.tsx` |
| C | Search and pinned inspection, selected links, atomic replacement and rollback, owned removal, separate plugin activation and install proposals | `marketplace.test.ts`, `marketplace-view.test.tsx`, `thinny-mcp.test.ts` |
| D | Eight hook events, four actions, persistent deduplication and caps, global switch, history, command templates, previews and scoped imports | `automations.test.ts`, `automation-routes.test.ts`, `project-command-import.test.ts`, `automations-view.test.tsx` |
| E | Persistent objective budgets, cancellable local verification, scheduled budget windows, `/loop`, skill promotion and MCP authoring | `goal-verifier.test.ts`, `thinny-mcp.test.ts`, `goal-fields.test.tsx`, `memory-promote.test.tsx` |

Code, comments and new test descriptions use English. UI text supports French and English. The Simple workspace remains the default.

## Isolated baseline

The earlier sandbox run reported 278 failures. That count combined environmental failures and secondary errors. It is superseded by the isolated runs below.

| First cause | Reproduction and resolution |
| --- | --- |
| Loopback unavailable in the command sandbox | `skills.test.ts` failed binding port 0. The same test passed with reviewed local socket access, a temporary home and fake adapters. |
| macOS graphical services unavailable in the sandbox | The build reached icon generation and failed in `iconutil`. The same candidate built and passed signature validation with macOS service access. The separate Chrome and voice-worker lane passes. |
| Startup side effects after a failed bind | Background services started before binding. Two lifecycle regressions now verify that a bind failure leaves no polling services and that initialization starts a single heartbeat. Repeated initialization still retries incomplete discovery and recovers stranded sessions. |
| Hidden dependence on installed tools or directory layout | The fake TTS installer now seeds its own uv placeholder. The runner separates its fake home from temporary output. |
| Concurrent implementation regressions | SQLite's reserved `commit` alias, optional schedule fields, goal compatibility and reuse of a removed marketplace skill name were corrected and covered. |
| Intentional error output | Assistant and TTS tests inject failures, including a failed worker stop. These diagnostics accompany assertions that the failure is handled. They are distinct from failed tests. |

`scripts/test-daemon.ts` supplies a temporary home, a filtered executable path and no provider credentials. Bun runs with `--no-env-file`. The preload rejects external fetch requests. Offline tests reject every unmocked fetch, while the loopback lane permits local HTTP. The macOS lane reads the installed Python worker and runs its protocol self-test without downloading models. Full daemon checks use this runner through both `bun run test` and `bun run agent check daemon`.

An earlier broad unsandboxed test request was rejected by automatic approval review because it could use provider credentials. The subsequent reviewed commands use the isolated environment. No live provider, personal account or marketplace download was used. Live interoperability remains unverified.

## Verification results

All commands ran with Bun 1.3.14 on macOS. Counts refer to distinct tests, without adding repeated passes to the total.

| Check | Result |
| --- | --- |
| Three workspace type checks | Pass |
| Shared contracts | 112 passed |
| Repository agent configuration | 4 passed |
| Daemon offline | 985 passed on each of two consecutive final runs |
| Daemon loopback | 426 passed on each of two consecutive final runs |
| Daemon macOS | 22 passed |
| React UI and design rules | 759 passed |
| Native probes and rebuilt bundle | 37 passed, comprising 29 native probes and 8 bundle tests |
| Whitespace errors | `git diff --check` passed |

The total is 2,345 distinct tests. The [local result ledger](../../.build/verification-2026-12-23/results.json) records the repeated daemon runs separately.

The bundle tests use throwaway credentials, fake CLI executables, an empty home and the in-memory secret store. The checks cover health, authentication, sessions, WebSocket state, commands, schedules, the bundled skill base and MCP transport. They verify packaging and local behavior. Provider billing and real-agent execution remain outside these checks.

## Candidate and evidence

The candidate was built in an isolated source copy. All 4,280 copied source and fixture files matched the working tree. The signed candidate is retained at [dist/verification-2026-12-23/ThinnyTT.app](../../dist/verification-2026-12-23/ThinnyTT.app). The existing `dist/ThinnyTT.app` and installed application were preserved.

The ignored [.build/verification-2026-12-23](../../.build/verification-2026-12-23) folder contains logs and `source-manifest.json`. The manifest identifies source content with SHA-256 checksums. The candidate's build stamp records the base commit and modified working tree.

Browser checks used an in-memory database, synthetic project and fake agents. The French light and English dark views were inspected. A project command was imported, retained its project scope, appeared in the composer, expanded to the previewed text and reached the fake agent. A local `test -d .` verifier confirmed an objective without another model round. A shell hook displayed its exact action in the review step before saving.

Screenshots are retained under [packages/ui/.impeccable/review/delivery](../../packages/ui/.impeccable/review/delivery).

## Context measurements

The [context baseline](2026-12-23-context-baseline.md) records fixtures and units.

| Measure | Before | Candidate |
| --- | ---: | ---: |
| Root instructions, characters against the base commit | 2,587 | 1,529 |
| Pinned-skill order with project memory, characters | 976 | 716 |
| Bare order, characters | 16 | 16 |
| Passing nine-test output, bytes in the final benchmark | 1,270 | 151 |

Six skill headers total 620 characters. Their 3,799 body characters load on demand. Detailed test output remains available with `--full`, and failed checks preserve the exit code and first actionable diagnostic.

For the identical delegated order, inline delivery with 0, 1 and 25 available definitions used 416, 551 and 2,727 argument bytes. The 25-definition payload includes 2,301 JSON bytes. Explicitly delivering one profile instead would remove 2,176 argument bytes in this fixture. The default retains the design's complete eligible set up to 25, allowing the client to choose a profile. No definitions are supplied when none are eligible. These measurements describe characters and bytes. Provider token and billing savings were not measured.

## Operational choices

- Objective defaults are 10 rounds, USD 5 and 120 minutes. Checks gate the next model turn. An active turn can consume the remainder of a window.
- A scheduled objective with missing price telemetry can finish through its verifier or completion marker. Continuing with another model turn waits for an explicit resume. Interactive objectives retain their existing round-based behavior when price telemetry is unavailable.
- A command template runs in the current session. A pinned specialist affects its briefing. The optional agent reference records a preference.
- Hook actions are recorded before asynchronous delivery. A restart does not retry an uncertain action, avoiding a second delivery. Pending outcomes may remain after an interrupted process. Each hook retains its latest 50 fires and their deduplication keys.
- Marketplace scan findings summarize recognizable patterns. Installation keeps plugin hooks and MCP declarations inactive until explicit activation.
- Development hooks are configured in the project. Codex requires the owner to review them in its Hooks screen before execution. No global setting or hook trust record was changed.
