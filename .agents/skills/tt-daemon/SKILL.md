---
name: tt-daemon
description: Change ThinnyTT's Bun server, SQLite storage, assistant or session adapters.
---

Trace requests from the route to orchestration or storage in `packages/daemon/src/`. Separate shared session behavior from provider translation in `adapters/`. Reproduce the failing transition, including stop or resume when relevant.

Reuse a nearby fixture in `packages/daemon/tests/` with a temporary database and a fake agent. For SQLite migrations, verify an existing database still opens. For routes, cover failures and project isolation.

Run the regression file first. For cross-cutting changes, run `bun run agent check daemon`.
