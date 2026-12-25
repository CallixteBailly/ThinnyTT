# ThinnyTT - Design Specification

Date: 2026-12-01
Platform: macOS (Apple Silicon / Intel, built strictly without Xcode using Apple Command Line Tools + Bun)

## 1. Purpose & Goals

ThinnyTT is an ultra-lightweight, voice-first macOS AI orchestrator (the assistant) that pilots multiple local AI coding agents (Claude Code, ZCode, Hermes, and any ACP-compatible CLI agent) across all local projects.

Core capabilities:
- **Session lifecycle**: create a new conversation, continue/resume an existing conversation, send follow-up orders, close/complete, and archive conversations across Claude Code, ZCode, and Hermes.
- **Auto-discovery**: read-only discovery of existing sessions from `~/.claude/projects/*.jsonl`, `~/.zcode/cli/db/db.sqlite`, and `~/.hermes/state.db` alongside ThinnyTT-managed sessions.
- **Autonomous assistant supervisor**: accepts voice or text input (FR / EN switchable or auto-detected), responds in **both voice (TTS) and text**, routes direct orders, and autonomously plans, delegates, monitors, retries (bounded), and escalates multi-agent work.
- **Floating Slime Avatar (`ThinnyShell`)**: native macOS transparent always-on-top `NSPanel` displaying real-time assistant/fleet mood and carrying all active, unfinished, or unclosed sessions with quick actions (approve/deny, resume, voice order, close, archive).
- **On-demand Main Window (T3 Code-inspired `thinny-ui`)**: full control plane window (projects, assistant voice+text command center, full session transcripts, git diffs/worktrees, archives, settings) loaded lazily in `WKWebView` when opened and destroyed on close to maintain minimal idle RAM.

## 2. System Architecture (3 Isolated Units)

Implementation note on native shell language: Option 1 initially considered Swift CLT (`swiftc`) vs Objective-C ARC (`clang -fobjc-arc -O2`). Local CLT benchmarking on macOS 26.2 SDK showed `swiftc` taking >120s per compile due to Swift module-cache rebuilds, whereas Objective-C ARC compiles with all Apple frameworks (`Cocoa`, `QuartzCore`, `WebKit`, `AVFoundation`, `Speech`, `Carbon`) in <1s with zero Xcode and yields a ~320 KB native arm64 binary. `ThinnyShell` is therefore implemented in Objective-C ARC. Auth tokens for the lazy `WKWebView` are injected via `WKUserScript` (`window.__THINNY_AUTH_TOKEN__`) rather than exposed in the window URL query string.

```
ThinnyTT.app (assembled without Xcode via scripts/build-app.sh)
├── Contents/MacOS/ThinnyShell          (Objective-C ARC native binary via clang CLT, ~150 KB)
│   ├── MenuBarController               (NSStatusItem, status, show/hide Slime, open window, quit)
│   ├── SlimePanelController            (Non-activating transparent NSPanel, all Spaces/fullscreen)
│   │   ├── SlimeCanvasView             (CoreGraphics/QuartzCore animated slime state renderer)
│   │   └── SessionPopoverView          (Active/unclosed sessions list, quick approve/archive/order, assistant bubble)
│   ├── VoiceController                 (AVAudioEngine + SFSpeechRecognizer FR/EN + AVSpeechSynthesizer + cloud hook)
│   ├── HotkeyManager                   (Global Carbon hotkey Option+Space to toggle/hold voice)
│   ├── MainWindowController            (Lazy NSWindow + WKWebView destroyed on close -> 0 MB WebKit at rest)
│   └── DaemonBridge                    (Spawns/monitors thinny-daemon + WebSocket/HTTP loopback client)
│
├── Contents/Resources/thinny-daemon    (Compiled Bun standalone binary or Bun runtime entrypoint)
│   ├── db/                             (SQLite WAL ~/.thinnytt/thinnytt.sqlite: projects, sessions, messages, approvals, missions, settings)
│   ├── adapters/
│   │   ├── types.ts                    (AgentAdapter interface)
│   │   ├── acp-client.ts               (Reusable JSON-RPC 2.0 ACP client over stdio)
│   │   ├── claude.ts                   (Claude Code CLI stream-json / ACP + ~/.claude/projects discovery)
│   │   ├── zcode.ts                    (ZCode CLI zcode.cjs / ACP + read-only db.sqlite discovery)
│   │   └── hermes.ts                   (Hermes CLI / hermes acp / gateway HTTP + read-only state.db discovery)
│   ├── hooks/                          (Local HTTP hook receiver /hooks/claude, /hooks/zcode, /hooks/generic)
│   ├── assistant/                      (Autonomous supervisor loop: planner, tool execution, fleet monitor, FR/EN dual text+speech output)
│   ├── voice/                          (Optional cloud STT/TTS providers reading API keys from env/Keychain only)
│   ├── git/                            (Git status, diff, branch, worktree helper)
│   └── server.ts                       (127.0.0.1 HTTP REST + WebSocket hub + static UI serving, bearer token auth)
│
└── Contents/Resources/ui/              (Static Vite + Preact/React build for thinny-ui)
    └── T3 Code-inspired control plane (strictly compliant with global flat/sober UI rules)
```

## 3. Shared Data Model & Session State Machine

### Session States
- `idle`: open/unclosed session waiting for next order
- `running`: agent is actively executing a turn
- `waiting_approval`: agent requested tool/command permission (needs human or assistant decision)
- `completed`: last turn finished cleanly, session still unclosed (visible in Slime until closed or archived)
- `error`: last turn failed or process exited abnormally
- `archived`: archived out of active Slime view, preserved in history/archives

### Slime Visibility Rule
A session appears on the **Slime** if and only if:
`status !== 'archived' && closedAt === null`
(i.e. all active, running, waiting-approval, unfinished, or unclosed sessions).

### Slime Visual States (Priority Order)
1. `listening` (microphone active, capturing user voice)
2. `speaking` (the assistant speaking its TTS response)
3. `thinking` (the assistant planning/routing or supervising)
4. `needs_approval` (at least one session is `waiting_approval`)
5. `error` (at least one unclosed session is in `error`)
6. `working` (at least one session is `running`)
7. `idle` (calm state, badge shows count of open/unclosed sessions)

## 4. Communication Protocol (Loopback HTTP + WebSocket)

On startup, `thinny-daemon` binds to `127.0.0.1` (default port `47321`, configurable via `THINNY_PORT`), generates a random 256-bit auth token (unless `THINNY_TOKEN` is set), and writes `~/.thinnytt/daemon.json` with `chmod 0600`.

### REST Endpoints (Bearer token required except `/health` and local hooks validated by hook secret)
- `GET /health` -> `{ ok, version, pid, agentsDetected }`
- `GET /api/state` -> full snapshot `{ projects, sessions, approvals, missions, assistantMessages, settings, slimeState }`
- `GET /api/projects`, `POST /api/projects`, `DELETE /api/projects/:id`
- `GET /api/sessions` (filters: `activeOnly`, `archived`, `projectId`, `agentType`), `POST /api/sessions` (create + optional initial prompt), `GET /api/sessions/:id` (with messages + git diff)
- `POST /api/sessions/:id/messages` (continue/send order to session)
- `POST /api/sessions/:id/cancel` (stop running turn)
- `POST /api/sessions/:id/close` (mark finished/closed -> removes from Slime without archiving)
- `POST /api/sessions/:id/reopen` (reopen closed/archived session -> back on Slime)
- `POST /api/sessions/:id/archive` (archive session + snapshot + native archive when supported)
- `POST /api/sessions/discover` (trigger immediate read-only scan of Claude/ZCode/Hermes)
- `POST /api/approvals/:id/resolve` (`{ decision: 'allow' | 'deny', note? }`)
- `POST /api/assistant/message` (`{ text, language?, source: 'voice' | 'text', autonomous?: boolean }`) -> `{ replyText, speechText, language, actions, missionId? }`
- `GET /api/assistant/missions`, `POST /api/assistant/missions/:id/stop`
- `GET /api/settings`, `PATCH /api/settings`
- `POST /api/voice/transcribe` (optional cloud STT audio upload when voice mode = cloud)
- `POST /api/voice/synthesize` (optional cloud TTS audio synthesis when voice mode = cloud)
- `POST /hooks/claude`, `POST /hooks/agent` (local agent hook ingestion)

### WebSocket `/ws?token=<token>`
Server-pushed events (`ServerEvent`):
- `snapshot` (initial state)
- `session.updated`, `session.message`, `session.stream_delta`
- `approval.created`, `approval.resolved`
- `assistant.message`, `assistant.mission_updated`, `assistant.speak` (`{ text, speechText, language }`)
- `slime.state` (`{ mood, activeSessionCount, pendingApprovalCount, subtitle }`)
- `project.updated`, `settings.updated`

## 5. Autonomous Assistant Supervisor & Hybrid FR/EN Voice

- **Dual Output**: Every assistant reply produces both `replyText` (markdown for Main Window & Slime bubble) and `speechText` (short, clean spoken summary in the active language, FR or EN).
- **Autonomous Supervision**:
  - When a user sends a request, the assistant classifies whether it is a direct command (e.g. create/resume/archive/approve/status) or a multi-step autonomous mission.
  - Tool suite: `list_projects`, `list_sessions`, `create_session`, `continue_session`, `send_order`, `read_session_progress`, `approve_request`, `deny_request`, `close_session`, `archive_session`, `get_git_diff`.
  - If an LLM provider is configured via environment variables (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, or `THINNY_LLM_BASE_URL` + `THINNY_LLM_API_KEY`), the assistant uses native tool-calling for planning, delegation, and autonomous follow-up when worker sessions emit `completed` or `error` events (bounded to max 3 autonomous retries per task).
  - If no cloud LLM key is configured, the assistant falls back cleanly to a local CLI supervisor (Claude Code / Hermes headless) OR an instant deterministic FR/EN command parser so voice/text orchestration works immediately out of the box with zero configuration!
- **Voice Pipeline (Hybrid FR/EN)**:
  - **Local mode (default)**: `ThinnyShell` captures mic via `AVAudioEngine` + `SFSpeechRecognizer` (`fr-FR` or `en-US` matching language setting), streams partial transcripts to the Slime bubble, sends final transcript to `/api/assistant/message`, and speaks `speechText` via `AVSpeechSynthesizer` (with instant barge-in cancellation when the user clicks or hits hotkey).
  - **Cloud mode**: `ThinnyShell` records WAV/M4A buffer and posts to `/api/voice/transcribe` (OpenAI/Groq Whisper via env key) and optionally plays audio returned by `/api/voice/synthesize` (OpenAI/ElevenLabs TTS via env key), falling back automatically to local speech if offline or missing key.

## 6. UI & Visual Constraints (Strict AGENTS.md Compliance)

- **Flat, sober, fast, readable** aesthetic across both Slime popover and `thinny-ui`:
  - Opaque surfaces only (no glassmorphism / backdrop-blur).
  - Neutral borders only (gray/slate scale, never colored/glowing borders).
  - Solid flat typography (Inter / system-ui / -apple-system, no Space Grotesk, no serif italic accents, no gradient text).
  - Zero emojis in headings, section labels, badges, or buttons.
  - Zero Lucide icons (only minimal custom inline SVGs where genuinely needed).
  - Transitions <= 200ms; no scroll fade-in; no hover-only ghost buttons; no button translateY/scale hover lift.
  - Regular spacing scale (4, 8, 16, 24, 32, 48, 64 px).
  - Zero em dashes anywhere in UI text or code.

## 7. Security & Testing

- **Credentials**: Strictly loaded from environment variables or macOS Keychain. Zero credential literals in source, docs, examples, or tests.
- **Process execution**: All external CLIs (`claude`, `node zcode.cjs`, `hermes`, `git`) invoked with `Bun.spawn([...args])` argument arrays, never shell interpolation.
- **Read-only external DBs**: ZCode `db.sqlite` and Hermes `state.db` are opened strictly read-only (`{ readonly: true }`) to avoid WAL locks or corruption.
- **Testing**:
  - `packages/daemon`: unit & integration tests with `bun test` covering SQLite store, ACP JSON-RPC client (mock stdio server), Claude/ZCode/Hermes discovery & adapters, the assistant autonomous supervisor & FR/EN router, and HTTP/WS API endpoints.
  - `packages/ui`: TypeScript typecheck, production Vite build, and static UI audit verifying compliance with all 16 AGENTS.md rules.
  - `macos/ThinnyShell`: native `clang -fobjc-arc` compilation check, full `scripts/build-app.sh` producing `dist/ThinnyTT.app`, codesign verification, and live end-to-end daemon + UI smoke verification.
