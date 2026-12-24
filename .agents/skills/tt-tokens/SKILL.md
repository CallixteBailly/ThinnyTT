---
name: tt-tokens
description: Measure and reduce repository context or prompts sent by ThinnyTT.
---

Compare the same scenario before and after the change.

- For repository work, `bun run agent budget` counts characters in shared instructions and local skills. Move rarely used details into the relevant skill. Measure tool output separately with a focused test. Count skill bodies only when loaded.
- For the app, trace `buildOrder` in `packages/daemon/src/order-brief.ts` to `previewOrder` and `sendMessageToSession`. Compare blocks using a sanitized fixture. Remove repetition while preserving the user request, constraints, pinned choices and preview parity. For compaction, check `compactionDue` in `adapters/types.ts`.

Use the relevant `order-brief`, `order-dressing` or `compaction` tests in `packages/daemon/tests/`. Report characters, provider token counts and billing separately. State measurement limits.
