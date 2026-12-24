---
name: tt-harness
description: Diagnose ThinnyTT discovery of skills, agents, hooks, commands and MCP servers.
---

Choose the relevant path in `packages/daemon/src/`.

- For the tool inventory, trace `readHarnessFiles` to `buildHarnessInventory` in `harness-inventory.ts`. Test with a temporary home, both scopes, multiple links to one skill and an unreadable file. Preserve masking, limits and secret exclusions.
- For session skills, check root precedence and name deduplication in `listSkills` in `skills.ts`.
- For bundled sources, inspect `skill-base.ts` and only the relevant `SOURCE.json` under `skills/`.

Target `harness-inventory.test.ts` and `harness-routes.test.ts`. For visual changes, check `HarnessPane`, `ProjectToolsSection` and project filtering.
