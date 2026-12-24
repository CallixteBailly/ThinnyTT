# ThinnyTT follow-up improvements

This follow-up extends the [A–E delivery](2026-12-23-delivery-verification.md) in the same working tree. Existing changes were preserved. All additions use English, with French and English UI text.

## Context selection

Settings → Agents → Subagents now offers "All sessions" and "Delegated only" for Claude Code inline definitions. The existing all-sessions mode remains the default. Delegated-only mode sends the selected available profile to an explicitly delegated managed session. Ordinary sessions receive no inline profiles in this mode. Definitions installed directly in Claude Code remain available.

The setting persists across restart and rejects unknown API values. The session's order, model and selected profile's instructions are preserved. Other adapter capabilities remain unchanged.

The fixture in `packages/daemon/tests/subagents.test.ts` compares identical orders and models.

| Scenario with 25 available definitions | All sessions | Delegated only | Reduction |
| --- | --- | --- | --- |
| Ordinary launch | 25 profiles | 0 profiles | 2,311 argument bytes |
| Explicit delegation | 25 profiles | 1 selected profile | 2,176 argument bytes |

These are launch argument measurements. Provider token and billing savings remain unmeasured. The reduced mode is available for the owner to select.

## Hook history and duplicate suppression

A separate SQLite occurrence ledger retains each accepted hook event independently of the 50 visible history entries. Reserving an occurrence, recording its fire and updating the hook remain atomic. Deleting the hook removes its history and occurrence keys. The hourly and daily caps are unchanged.

The additive migration imports keys from surviving history. Keys evicted before this upgrade cannot be reconstructed. Occurrence keys remain stored for the lifetime of the hook.

The database regression creates 60 fires across clock windows, restarts the database, and replays the oldest occurrence. It verifies that the old occurrence remains blocked after leaving the displayed history. Additional cases cover migration, rolling limits, rollback, and notification visibility from a second database connection.

## Live diagnostics

The daemon emits an ID-only `hooks.updated` event after committed changes and completed outcomes. The active Automations page refreshes its list and the currently expanded history. It also refreshes on reconnection. Hidden settings pages suspend these reads.

An action failure records a masked diagnostic of at most 500 characters. Multiline command output can be expanded from the history, within the runner's existing 2,000-character output bound. Background exceptions do not turn a committed action into a failed write.

The browser check used two views of one in-memory demonstration daemon. A fake session completed in one view. The open history in the other changed from one to two fires without reloading. The new setting and complete output were checked in French light and English dark views.

## Verification

| Check | Result |
| --- | --- |
| Workspace type checks | Passed |
| Shared contracts | 112 passed |
| Repository agent configuration | 4 passed |
| Daemon offline | 989 passed |
| Daemon HTTP/WebSocket | 427 passed |
| UI and design rules | 759 passed |
| Native probes and rebuilt bundle | 37 passed |

These are 2,328 distinct tests. The focused daemon checks also passed 11 offline tests and 9 HTTP/WebSocket tests. The separate Chrome and voice-worker daemon lane was unchanged and was not rerun in this follow-up.

The compiled, signed candidate is retained at [dist/verification-2026-12-23-improvements/ThinnyTT.app](../../dist/verification-2026-12-23-improvements/ThinnyTT.app). All 4,282 copied source and fixture files matched the working tree. Logs, source checksums and the result ledger are under [.build/improvements-2026-12-23](../../.build/improvements-2026-12-23). The original delivery candidate remains available.

The checks use temporary homes, fake agents and blocked external fetch requests. No provider, marketplace download or personal account was used. No commit, push or replacement of the installed app was performed.

Screenshots are retained under [packages/ui/.impeccable/review/improvements](../../packages/ui/.impeccable/review/improvements).
