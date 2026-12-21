# Repository Guidelines

## Project Structure

ThinnyTT is a macOS app with three Bun workspaces. Each keeps source in `src/` and tests in `tests/`.

- `packages/shared` defines HTTP and WebSocket contracts, shared types, and Slime state transitions. Start here when changing messages exchanged by the daemon and UI.
- `packages/daemon` runs the local server, SQLite storage, agent adapters, and Jarvis supervisor.
- `packages/ui` contains the React console. Put components in `src/components/` and static assets in `public/`.
- `macos/ThinnyShell` hosts the Objective-C shell, floating Slime, voice controls, and WKWebView. Native and bundle integration tests live in the repository’s top-level `tests/`.

## Development and Build Commands

Use macOS with Apple Command Line Tools, Bun 1.2 or newer, and a local agent such as Claude Code. Run commands from the repository root.

- `bun install` installs workspace dependencies.
- Run `bun run dev:daemon` and `bun run dev:ui` in separate terminals. Vite serves the console on port 5173.
- `bun run typecheck` checks all three workspaces with strict TypeScript settings.
- `bun run build:app` builds the macOS bundle. Launch it with `open dist/ThinnyTT.app`.

## Coding Style and Naming

Use two-space indentation, double quotes, and semicolons in TypeScript. Use PascalCase for React components and camelCase for functions and hooks, such as `useProjectJournal`. Import shared contracts from `@thinnytt/shared`. The root package defines no lint or formatting script.

## Testing

Use `bun:test` and name files `*.test.ts` or `*.test.tsx`. Add regression cases in the affected workspace. Run `bun run test` for all workspace suites or `bun test packages/ui/tests/actions-board.test.tsx` for one file. Rebuild the app before running `bun run test:e2e` so bundle checks exercise your changes.

## Commits and Pull Requests

Follow recent commits with a lowercase prefix, optional scope, and concise French summary, such as `fix(ui): conserver la session sélectionnée`. Describe the behavior change, link relevant issues, and list checks run. Include screenshots for visible changes.

<!-- codebase-memory-mcp:start -->
## Code Discovery for Agents

Prefer codebase-memory-mcp tools in order of relevance. Start with `search_graph`, trace callers with `trace_path`, and read definitions with `get_code_snippet`. Use `query_graph` for complex relationships and `get_architecture` for an overview. Fall back to text or file searches for literals, configuration, non-code files, or insufficient graph results.
<!-- codebase-memory-mcp:end -->
