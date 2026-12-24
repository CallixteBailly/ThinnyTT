# Goal verification and budgets

The Session Context tab accepts a verifier and round, cost and time limits. Settings → Usage controls the defaults of 10 rounds, USD 5 and 120 minutes. Existing goals retain their stored round limit. Goals with no cost or time override use the latest settings. The command `/loop <objective>` aliases `/goal <objective>`.

The verifier is a single local command in the session's project directory. A successful exit confirms the goal. A failing exit can inform the next round through a bounded diagnostic. A verifier that times out or cannot run stops the loop. Pausing, closing or replacing the goal cancels its pending verifier. A manual order cancels the previous check and its result is assessed after the manual turn. A restart waits for an explicit action or a later scheduled occurrence.

A schedule with a goal sends the scheduled order first. Its continuation starts in a fresh budget window each time, including on a reused session. If a scheduled turn reports no price, the goal may still finish through its verifier or completion marker. Starting another model turn requires an explicit resume. This rule persists when the daemon restarts or the schedule is removed. Interactive goals keep their existing round-based behavior if their agent lacks price telemetry. Cost and elapsed time are checked before a new goal round, so an already running turn can consume the rest of the window.

The offline regressions exercise SQLite migration, persisted budgets, marker-only and verified completion, timeout, overlapping verifier cancellation, failed-turn recovery suppression, and the budget window on a reused scheduled session.

```sh
bun run test:daemon offline goal-verifier.test.ts session-figures.test.ts schedule-awake.test.ts chat-transcript.test.ts harness-features.test.ts
bun run agent check packages/ui/tests/goal-fields.test.tsx
```
