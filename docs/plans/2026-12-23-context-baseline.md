# Release A context and workflow baseline

Run `bash scripts/benchmark-context.sh` from the checkout. The script runs with a temporary home and a cleared inherited environment, uses fake session adapters and requires no listener or provider. The comparison below used Bun 1.3.14 on macOS and the release-A changes in the working tree. Prompt lengths use JavaScript string length. Absolute skill paths can change the total on another machine.

## Repository instructions and test output

| Measure | Starting point | Candidate |
| --- | ---: | ---: |
| Shared AGENTS.md characters | 1,529 | 1,529 |
| Metadata characters for the six local skills | 620 | 620 |
| On-demand skill body characters | 3,799 | 3,799 |

The same nine project-order tests exited 0 in all three modes. Plain Bun emitted 1,269 bytes, the compact agent command emitted 151 bytes, and the agent command with `--full` emitted 1,393 bytes. Output includes runtime-dependent paths and timing. The [agent configuration fixture](../../.agents/tests/config.test.ts) checks that the compact mode preserves exit 1 and the first actionable diagnostic on failure. The success benchmark reports both test counts and exit codes.

## Application prompt

| Fixture | Block | Before | Candidate |
| --- | --- | ---: | ---: |
| Bare project order | Order | 16 | 16 |
| Pinned with project memory | Order | 16 | 16 |
| Pinned with project memory | Memory | 253 | 253 |
| Pinned with project memory | Skills | 707 | 447 |
| Pinned with project memory | **Total** | **976** | **716** |

The baseline and candidate used the same synthetic order, skill and memory. The skills block uses shorter instructions while preserving candidate order, matching, full skill reads, referenced files, project notes and handling for missing tools. The [fixture](../../packages/daemon/tests/project-orders.test.ts) compares the preview prompt byte for byte with the fake adapter's prompt, checks that the block lengths account for the full prompt, and verifies that the same skill pinned at both scopes appears once. The reported model selection is separate from prompt size.

The scheduled-session preview shows a recap for a known scheduled session. A manual follow-up in that session uses the normal prompt unless the caller requests a recap. The parity fixture covers ordinary orders with the same resolved inputs.

The [usage fixture](../../packages/daemon/tests/session-figures.test.ts) records 10 input tokens, 5 output tokens, 2 cache reads, 1 cache write and USD 0.29, then checks the session detail after restarting. The child with unavailable metering retains no last usage or price. These are synthetic telemetry values. Provider token and billing savings remain unmeasured.

## Workflow checks

The offline run passed 31 tests across the project order, session figures, schedule, folder UI and agent configuration files. It exercised the same user-scope inventory from global and project queries, a skill linked from two agents, a bounded masked read, unchanged source content, and refresh after a vanished file. The folder view rendered English and French labels. The file-backed session check approved a synthetic request, closed its session, restarted, reopened the session, and checked its child, project memory, settings and usage. The one-time schedule remained skipped after a second restart and recorded no delivery.

A separate listener probe failed at `Bun.serve` under the command sandbox with `EADDRINUSE` for port 0. The inventory fixture calls the shipping orchestrator entry points within the process. The HTTP, native bundle, light/dark and browser interaction results are tracked with the release verification.

## Delegated launch

The [subagent fixture](../../packages/daemon/tests/subagents.test.ts) forwards the fake adapter's launch parameters to the Claude argument builder. Run `bash scripts/benchmark-context.sh --delegated` where loopback listeners are available to print prompt characters and argument bytes, including one NUL per argument.

| Available definitions | Scenario | Prompt characters | Argument bytes | Inline definitions JSON bytes |
| ---: | --- | ---: | ---: | ---: |
| 0 | Default specialist routing | 370 | 531 | 0 |
| 0 | Delegated profile, inline capability disabled | 255 | 416 | 0 |
| 1 | Delegated profile | 255 | 551 | 125 |
| 25 | Same delegated profile | 255 | 2,727 | 2,301 |

The three delegated launches use the same order and model. Their argument differences measure the inline definitions. The ordinary order selects the normal specialist and has a different prompt.
