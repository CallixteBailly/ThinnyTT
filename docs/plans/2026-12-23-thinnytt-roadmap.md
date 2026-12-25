# ThinnyTT delivery plan

Proposed sequence for the working tree reviewed on 2026-12-23, based on `373d83e`. See the [feature inventory](../feature-inventory.md) for the existing behavior and the [design](../superpowers/specs/2026-12-20-agent-harness-design.md) for the product decisions.

The A–E implementation and candidate verification are complete in the working tree. See the [delivery report](2026-12-23-delivery-verification.md) for 2,345 distinct passing tests, repeated daemon runs, context measurements and the retained build. Live providers and marketplace downloads remain outside the simulated acceptance checks.

**First release objective.** A user can open a project, inspect its tools, run an order and understand which context was sent. The same flow must work with a test agent, synthetic data and no provider credentials.

## Release order

| Priority | Release | User outcome | Depends on |
| --- | --- | --- | --- |
| P0 | A. Reliable baseline | Trust the current inventory, test results and context measurements | Existing child sessions and inventory |
| P1 | B. Subagent definitions | Create a reusable profile and delegate a task | A, especially the inventory reader and context baseline |
| P1 | C. Marketplace | Inspect, install, update and remove extensions | A and the session launch checks from B |
| P2 | D. Hooks and commands | Automate a repeated action with an audit trail and a stop switch | A and the shared approval path |
| P2 | E. Verified goals and authoring | Stop on measurable success or a named limit, then reuse the result | B for definitions, C for storage, D for commands and event handling |

Deliver each release independently. Keep the Simple console as the target. Leave the Expert flag closed. Write code, comments, tests and agent instructions in English and maintain French and English UI strings.

## A. Stabilize the current product

### A1. Reproduce the daemon failures safely

- [x] Record the exact revision and working-tree changes under test. Include the pending [folder tools view](../../packages/ui/src/components/report/ProjectToolsSection.tsx) and its tests when evaluating the candidate.
- [x] Group the 278 failures from the sandboxed run by first cause. Distinguish blocked loopback listeners, unavailable Mac services, provider calls, teardown errors and reproducible application failures. Re-run one representative case per group before changing product code.
- [x] Use a temporary home, isolated SQLite data, fake adapters and injected provider responses. Stop timers and listeners before closing the database. Keep live provider checks separate and opt-in.
- [x] Split the test report into offline, loopback, macOS and optional live checks. Record any skipped case with its reason and the environment needed to run it.

**Exit test.** Two consecutive runs of the isolated suites give the same result. Every remaining failure has a minimal reproduction or a documented environment dependency. A regression in a shipping path blocks that release.

### A2. Finish the inventory and protect existing workflows

- [x] Close the remaining acceptance checks from [child sessions](../superpowers/plans/2026-12-20-agent-harness-1-sous-agents.md) and [inventory](../superpowers/plans/2026-12-20-agent-harness-2-inventaire.md). Test shared links, filters, refresh, unreadable files, file limits and secret masking.
- [x] Verify a new project and a project with existing sessions. Open a child from its parent, inspect folder tools, preview an order, approve a fake tool call, reopen the session and check its usage.
- [x] Verify that existing settings and memory survive a restart and that a missed scheduled task cannot run twice. Check the French and English views in light and dark themes.

**Exit test.** Project and global views agree for the same scope. Shared skills appear once, the reader excludes a synthetic secret and user files are unchanged. Rebuild the app from the candidate revision before bundle checks.

### A3. Measure context before adding new features

| Measure | Starting point | Regression check |
| --- | --- | --- |
| Repository instructions | `bun run agent budget` reports 1,529 guide characters, 620 for the six skill headers and 3,799 in on-demand bodies | Track each category separately. Keep detailed procedures in the relevant skill. |
| Tool output | Compare plain Bun and `bun run agent check` on the same test file | Preserve test counts, first actionable failure and exit status. Keep `--full` available. |
| Application prompts | Capture one short order, one with pinned skills and project memory, and one delegated order using synthetic fixtures | Compare each block in [buildOrder](../../packages/daemon/src/order-brief.ts) with the preview and outgoing order for identical resolved inputs. Track adapter arguments separately. |
| Runtime usage | Use recorded agent usage fixtures for input, output, cache reads, cache writes and cost | Keep missing measurements unknown. Never convert character savings directly to billed savings. |

**Exit test.** An unused feature adds no instructions to an ordinary order. Explicit choices survive deduplication. Any increase in routine prompt size is explained with a before-and-after fixture.

## B. Manage and delegate to subagents

Follow [plan 3](../superpowers/plans/2026-12-20-agent-harness-3-definitions.md).

1. Add shared types, SQLite storage, validation and create, edit and retire operations. Keep definitions distinct from running child sessions.
2. Add the Agents editor. Support conversion from a specialist, import from the inventory and export to Claude Code or ZCode. Refuse collisions with files ThinnyTT does not own.
3. Add Claude Code inline definitions and delegation through the assistant. Measure the launch payload with 0, 1 and 25 definitions. The current design passes every eligible profile up to the cap. If this materially increases routine context, compare explicit selection with that design before changing the default.

**Exit test.** Import a profile, delegate to it through a fake agent, verify the recorded arguments and retire it. The next launch omits the retired profile. Unsupported adapters keep their existing behavior.

## C. Install extensions under user control

Follow [plan 4](../superpowers/plans/2026-12-20-agent-harness-4-marketplace.md).

1. Deliver search and preview first. Show origin, pinned revision, file list, hooks, MCP declarations and scan findings before installation.
2. Stage the download, install atomically and add only the selected client links. Preserve a working previous version when an update fails. Remove only owned files and links.
3. Separate installation from enabling a plugin in Claude Code. Require a clear user decision for activation. Keep plugin hooks and MCP declarations inactive during inspection and installation.

**Exit test.** With simulated downloads, test a successful install, interrupted update, occupied link, rejected source and uninstall. No installer script runs and unrelated files remain intact.

## D. Automate repeated work

Follow [plan 5](../superpowers/plans/2026-12-20-agent-harness-5-hooks-commandes.md).

1. Add named command templates and argument previews. Preserve the nine built-in session commands. Keep template arguments separate from shell execution.
2. Start with notification and note hooks. Add order and local command actions after the global switch, history, approvals, timeout and output limits work.
3. Apply the planned limits of one firing per event per hook, depth two for orders, six firings per hour and twenty per day per hook. Test delivery across restarts.

**Exit test.** Duplicate events produce one action. A recursive trigger stops at the limit. Turning hooks off stops new actions. A timed-out command leaves a bounded diagnostic and no follow-up order.

## E. Verify goals and allow reusable outputs

Follow [plan 6](../superpowers/plans/2026-12-20-agent-harness-6-boucles-outils.md). This plan owns the loop and authoring work referenced under the older plan number in the design.

1. Add persistent per-goal limits. The design proposes defaults of 10 rounds, USD 5 and 120 minutes. Show the limit that stopped the goal. Define how missing cost telemetry affects continuation before enabling unattended runs.
2. Add an optional local verifier, a timeout and the `/loop` alias. Preserve the existing completion marker for goals without a verifier. Give each scheduled occurrence its own budget window.
3. Add skill creation, promotion of learned procedures and subagent authoring to the managed store. Route installation requests through the marketplace approval flow.

**Exit test.** A success marker cannot override a failing verifier. A successful verifier stops work. Pause, restart, timeout or a reached limit cannot start an extra paid turn. Existing goals and schedules still load.

## Original first implementation ticket

Start with **A1**. Capture the smallest failing HTTP test in [skills.test.ts](../../packages/daemon/tests/skills.test.ts) and contrast it with the file-only inventory tests. Reproduce under an isolated home with loopback available, then fix only the failures that survive isolation. Record the test counts and next failing group.

Run these checks from the repository root for the first change.

```sh
bun run agent check agents
bun run agent check packages/daemon/tests/harness-inventory.test.ts
bun run agent check packages/daemon/tests/skills.test.ts
bun run agent check packages/ui/tests/project-tools-section.test.tsx
bun run typecheck
```

For each release, run the affected suites, the isolated workspace suite and the native probes. Rebuild with `bun run build:app` before `bun run test:e2e`. Attach the revision, checks, outstanding limitations, context comparison and screenshots for visible changes. Update the inventory only when the corresponding exit test passes.
