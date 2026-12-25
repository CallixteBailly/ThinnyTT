# Widget of the Mac: a WidgetKit extension built with the Command Line Tools

Plan of the spec `docs/superpowers/specs/2026-12-25-portable-pocket-design.md` (deliverable D10).
Branch `feat/widget-mac`, cut from `main` once the plan
`2026-12-25-pocket-1-https-glance.md` is merged (the widget draws the glance of its part 2).

## What the spike of the day proved (2026-12-25, report in the folder of the program)

- An extension of WidgetKit is built with `swiftc`, signed ad hoc with the entitlement of the
  sandbox, embedded in a host, and accepted by `chronod` (its log: `Added extensions`).
- An extension that is sandboxed reads a file written by a process that is not, into its own
  container under `~/Library/Containers/<its bundle id>/Data/Library/Application Support/`.
- `WidgetCenter.shared.reloadTimelines(ofKind:)` is accepted from a binary built by `swiftc`.
- An extension that is not sandboxed is refused (`plug-ins must be sandboxed`).
- Two traps of the Command Line Tools 26.3: their folder `usr/include/swift/` holds two maps of
  the module `SwiftBridging`, which breaks `swiftc` as soon as it imports a framework of Objective
  C; an overlay of the file system given to the compiler hides one of them. And the host must be
  known to Launch Services before its extension is registered.
- NOT proven, because only the owner can do it: a widget that nobody has placed gets no
  timeline, so the provider of the extension never ran. Whether the gallery of the widgets lists
  an extension signed ad hoc is the risk of this plan. If it does not, the extension stays built
  and the report says so.

## Global constraints

The same as the plans of the same day (no em dash, tests by path, the notes on the hooks, no
subagent, no commit on `main`, a French commit message). And:

- The build of the app stays what it is for a machine without the extension: the script checks
  for `swiftc` and says clearly when it lacks it. The bundle in service (`dist/ThinnyTT.app`) and
  the app that runs are never touched by an implementer: the build of the branch goes to a folder
  apart (`THINNY_BUILD_DIR`, read below).
- The daemon that runs in service is never used for a rehearsal: a false home, its own port.

## Task 1: the extension and its build

**Files.** `macos/ThinnyWidget/Widget.swift` (new), `macos/ThinnyWidget/Widget.entitlements`
(new), `scripts/build-app.sh`, `scripts/build-widget-overlay.ts` (new, writes the overlay),
`tests/e2e-bundle.test.ts` (three cases).
**Tests.** The three cases of the bundle, run on macOS alone (`skipIf` elsewhere).

**Requirements.**

1. `Widget.swift`: a `TimelineProvider` whose entries are read from the glance (the file
   `Application Support/ThinnyTT/glance.json` of the container of the extension, through
   `FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)`), with
   three answers: a placeholder (a state of demonstration, marked as redacted, so the gallery
   draws something), a snapshot (the same), and the timeline (one entry now, a new one asked
   fifteen minutes later). When the file is missing or cannot be read, the entry says that the
   daemon is not there.
2. The widget `ThinnyGlance` draws, in `systemSmall`, the three counts (at work, waiting, failed)
   and the title of the last result; in `systemMedium`, the sessions at work (at most four, with
   their agent), the three counts and the next run. The words are those of the console of the
   Mac, in French and in English. A tap opens the application on the session (`widgetURL` with
   the scheme `thinnytt:` of the app, as its shell reads it today; when the shell reads no
   session in a URL, the widget opens the console and the report says so).
   `containerBackground(for: .widget)` is set, as macOS 14 asks. The families are
   `systemSmall` and `systemMedium`.
3. `scripts/build-app.sh`, after the shell and before the signature:
   - writes `Contents/PlugIns/ThinnyWidget.appex/Contents/{MacOS,Info.plist}`: the plist of an
     extension (`CFBundlePackageType` `XPC!`, the identifier `com.thinnytt.app.Widget`,
     `LSMinimumSystemVersion` `14.0`, `NSExtension.NSExtensionPointIdentifier`
     `com.apple.widgetkit-extension`, the name `ThinnyTT`);
   - writes the overlay (a file of the file system of the compiler that hides
     `/Library/Developer/CommandLineTools/usr/include/swift/module.modulemap` behind an empty
     file) only when that second map of `SwiftBridging` is there;
   - compiles with
     `swiftc -parse-as-library -target arm64-apple-macos14.0 -sdk "$(xcrun --show-sdk-path)" -Xcc -ivfsoverlay -Xcc <overlay> -O -framework WidgetKit -framework SwiftUI -framework Foundation`;
   - signs the extension first, with its entitlements, then the application as today but without
     `--deep` (which would sign the extension again without its entitlements), then verifies
     with `--deep --strict`;
   - registers: `lsregister -f <the bundle>` then `pluginkit -a <the appex, by absolute path>`;
   - prints one line: the extension is in the bundle, or why it is not.
4. A variable of the environment `THINNY_BUILD_DIR` (a folder apart) lets the script build the
   bundle somewhere else than `dist/`, for a rehearsal; by default nothing changes.
5. The shell (`macos/ThinnyShell`): at each launch, when the extension is not listed by
   `pluginkit -m -p com.apple.widgetkit-extension -i com.thinnytt.app.Widget`, it registers it
   again as above (a bundle moved by hand loses its registration). On the event `slime.state`
   of the daemon, when one of the three counts or the last result changed, it asks WidgetKit to
   reload the timelines of the kind `ThinnyGlance`, at most once in fifteen seconds. The shell
   links `WidgetKit`.
6. The two README of the repository: a short section "The widget of the Mac": how to place it
   (right click on the desktop, Edit Widgets, ThinnyTT), what it shows.

**Tests to write (in `tests/e2e-bundle.test.ts`, on the bundle the script built).**

- `Contents/PlugIns/ThinnyWidget.appex` exists, its plist says the point
  `com.apple.widgetkit-extension` and the identifier `com.thinnytt.app.Widget`;
- `codesign -d --entitlements :- <appex>` shows `com.apple.security.app-sandbox`;
- `codesign --verify --deep --strict` passes on the bundle, and `pluginkit -m -p
  com.apple.widgetkit-extension -v` lists `com.thinnytt.app.Widget(1.0)` once the script
  registered it.

## Task 2: the daemon writes the glance of the widget

**Files.** `packages/daemon/src/widget-glance.ts` (new), `packages/daemon/src/orchestrator.ts`
(one call after `emitSlimeState()`), `packages/daemon/src/server.ts` (the wiring).
**Tests.** `packages/daemon/tests/widget-glance.test.ts`.

**Requirements.**

1. `widgetGlancePath(home)` gives
   `<home>/Library/Containers/com.thinnytt.app.Widget/Data/Library/Application Support/ThinnyTT/glance.json`.
2. `WidgetGlanceWriter.update(glance)` writes the glance as JSON, in one piece (a temporary file
   then a rename), only when the content changed, two seconds after the last change at the
   earliest. Its errors are printed and never thrown: a widget that cannot be written must not
   touch a session. On a machine that is not a Mac it writes nothing.
3. The orchestrator calls it after each `emitSlimeState()`, with `getGlance()`.
4. The file holds the glance and nothing else (the keys of `GlancePayload`).

**Tests to write.** The path; the first write creates the folders and the file; a second update
with the same glance writes nothing (watched by the time of the file); a change is written after
the wait; a folder that cannot be written prints and does not throw; `process.platform` other
than `darwin` writes nothing.

## Acceptance

- `bun run typecheck` clean; the tests above green.
- `THINNY_BUILD_DIR=<a folder apart> bun run build:app` builds a bundle with its extension,
  signed, listed by `pluginkit` after its registration. `ls -la` of the appex and the line of
  `pluginkit` are copied in the report of the task.
- On a daemon of rehearsal (a false home, its own port): the file of the glance exists under the
  false home at the path above, with the glance of a session seeded; it changes when the session
  changes.
- The bundle in service and the app that runs are untouched: the pid of the daemon in service
  and the stamp of `dist/ThinnyTT.app/Contents/Resources/build.json` are the same before and
  after the task (read them in the report).

## What the owner does once, and what stays unverified

After the deployment: right click on the desktop, Edit Widgets, look for ThinnyTT, place the
small and the medium. Then the provider of the extension runs for the first time and the widget
shows the glance. Not verified on 2026-12-25: that the gallery lists an extension signed ad hoc,
the look of the views, and the first run of the provider. The report of the program says these
three lines to the owner.

## Dispatch

Two implementers in sequence (Task 2 first, small and pure; then Task 1, the build), a review of
each, then the review of the branch and the pull request.
