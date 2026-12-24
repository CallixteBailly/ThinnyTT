---
name: tt-contracts
description: Change shared HTTP or WebSocket contracts and Slime state in ThinnyTT.
---

1. Find the type exported by `packages/shared/src/index.ts` and trace its producers and consumers. Search for field or route literals when dynamic dispatch hides a connection.
2. Update both ends, including `packages/ui/src/api.ts`. Check `ServerEvent` and `openSocket` for events. For Slime, compare `computeSlimeMood`, `buildSlimeState` and the native decoder in `ThinnyModels.m`.
3. Test the new case in `packages/shared/tests/protocol.test.ts` or the relevant domain suite. Cover older payloads if a field becomes required. Run `bun run typecheck` and the affected consumer tests.
