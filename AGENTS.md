# ThinnyTT

macOS, Command Line Tools, Bun 1.2+. Run `bun install` at the root, then
`bun run dev:daemon` and `bun run dev:ui` (5173) in separate terminals.

- Write code, comments, tests and agent instructions in English. Keep localized UI strings in their target language.
- For HTTP/WS changes, start in `packages/shared` (`@thinnytt/shared`), then check `daemon` and `ui`.
- Strict TypeScript, two spaces, double quotes, semicolons. PascalCase components,
  camelCase functions and hooks. Add `bun:test` regressions under each workspace's `tests/` (`*.test.ts` or `*.test.tsx`).
- Target a workspace with `bun run agent check ui` (see [agent commands](.agents/README.md)).
  Run `bun run typecheck` and `bun run test` across workspaces.
  For macOS, run `bun run build:app && bun run test:e2e`.
- Load only relevant skills from `.agents/skills/`. Avoid bulk reads of
  `skills/` (bundled catalog), `docs/` and `dist/`. Summarize logs.
- Use a lowercase commit prefix, optional scope and short French summary. Include behavior, issues, checks and UI screenshots in PRs.

<!-- codebase-memory-mcp:start -->
## Code Discovery for Agents

Prefer codebase-memory-mcp tools in order of relevance. Start with `search_graph`, trace callers with `trace_path`, and read definitions with `get_code_snippet`. Use `query_graph` for complex relationships and `get_architecture` for an overview. Fall back to text or file searches for literals, configuration, non-code files, or insufficient graph results.
<!-- codebase-memory-mcp:end -->
