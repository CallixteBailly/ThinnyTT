---
name: tt-macos
description: Work on ThinnyShell, speech, the desktop companion, ThinnyCUA or the macOS bundle.
---

Start in `macos/ThinnyShell/src/`. Follow `DaemonBridge` and `ThinnyModels` for data, `MainWindowController` for WKWebView, and `VoiceController` and `WakePhrase` for speech. The Computer Use helper lives in `macos/ThinnyCUA/main.m`.

Keep the WebView release on window close. Check main-thread rendering and observer lifetimes. The `tests/native-*.test.ts` suites compile probes with clang. Run `bun run agent check native` and report skipped tests.

For distribution checks, inspect `scripts/build-app.sh` and run `bun run build:app && bun run test:e2e`. The build replaces the local bundle.
