# Apple project: the widget of the iPhone and the complication of the Apple Watch

Plan of the spec `docs/superpowers/specs/2026-12-25-portable-pocket-design.md` (deliverables D11
and D12). Branch `feat/apple-pocket-project`, cut from `main` once the plan
`2026-12-25-pocket-3-push.md` is merged (the core reads `GET /api/glance`, landed by the plan of
the same day `2026-12-25-pocket-1-https-glance.md`).

## Global constraints

The same as the plans of the same day (strict typing, no new dependency in the repository, no
em dash, the notes on the hooks, no subagent, no commit on `main`, a French commit message), and:

- **No credential in the tree.** The token of a phone is kept in the Keychain by the application;
  a test uses a store in memory. No address, token or key of the owner in a file.
- **Nothing is installed on the machine of the owner except one tool by Homebrew, a bottle**
  (`xcodegen`), which the controller installs before the dispatch and which leaves with
  `brew uninstall xcodegen`. The sources are compiled with the Command Line Tools alone.
- **What cannot be verified here is said so, in the file and in the report.** Xcode is not on the
  machine (it asks for the Apple ID of the owner): nothing that needs the SDK of iOS or of
  watchOS is compiled here. Such a file starts with a comment of two lines: what it is and that
  it was not compiled on 2026-12-25.

## What is true today (measured on 2026-12-25)

- `swiftc` 6.2.4 is on the machine (`/usr/bin/swiftc`, Command Line Tools 26.3), and compiles
  for macOS 14 and later.
- `swift build` and `swift test` fail on every package: the manifest does not link, because the
  module `PackageDescription` of the tools (2026-03-03) is newer than their library
  `libPackageDescription.dylib` (2026-02-21). There is no `XCTest.framework` in the tools.
  So: no Swift package, no XCTest. The core is a folder of sources compiled by `swiftc`, as the
  shell of the app is compiled by `clang`.
- `xcodegen` is not installed. Homebrew is (`/opt/homebrew/bin/brew`).
- `GET /api/glance` answers `{ generatedAt, running[], waiting, failed, last, nextRun }` (the
  plan of the same day, part 2). A paired phone calls it with `Authorization: Bearer tdv_...`.
- The second ear serves HTTPS from a certificate given in the settings (the same plan, part 1).
- A widget of WidgetKit on iOS 16.4 and later and on watchOS 9 and later draws the families
  `systemSmall`, `systemMedium`, `accessoryCircular`, `accessoryRectangular`, `accessoryInline`
  and `accessoryCorner`; on the watch they are the complications and the cards of the Smart
  Stack. The transport of iOS needs HTTPS for an address that is not on the loopback.

## Task 1: the core, compiled and tested by `swiftc`

**Files.** `apple/ThinnyPocketCore/Sources/` (`Glance.swift`, `GlanceClient.swift`,
`TokenStore.swift`, `Pairing.swift`), `apple/ThinnyPocketCore/Tests/` (`TestSupport.swift`,
`GlanceTests.swift`, `GlanceClientTests.swift`, `PairingTests.swift`, `main.swift`),
`apple/ThinnyPocketCore/Tests/Fixtures/glance.json`, `scripts/apple-core-check.sh`.
**Tests.** The folder above, run by the script.

**Requirements.**

1. `Glance.swift`: the types of the answer of `GET /api/glance` (a lenient decoder: a missing
   count reads zero, a missing list reads empty, a missing date reads nil, an unknown agent is
   kept as its word), and what a widget draws: a line for a session at work, the counts, the
   text of the state.
2. `GlanceClient.swift`: `func glance() async throws -> Glance` on `URLSession`: a GET on
   `<base>/api/glance` with the token of the device, a timeout of eight seconds, the errors
   told apart (no network, refused (401 or 403), unreachable daemon, an answer that cannot be
   read).
3. `TokenStore.swift`: a protocol (`read`, `write`, `erase`) with a store in the Keychain
   (service `thinnytt.pocket`, account the address of the daemon) and a store in memory.
4. `Pairing.swift`: the request of pairing: a POST on `<base>/pair` with the six digits and the
   name of the device, which answers the token of the device; the validation of the six digits
   and of the address (an `https:` address, or `http:` on the loopback alone).
5. The sources compile to a module and a library with one command:
   `swiftc -parse-as-library -emit-module -emit-module-path <out>/ThinnyPocketCore.swiftmodule -emit-library -o <out>/libThinnyPocketCore.dylib -target arm64-apple-macos14.0 -sdk "$(xcrun --show-sdk-path)" apple/ThinnyPocketCore/Sources/*.swift`
6. The tests compile to an executable linked with that library, with no framework of test: a
   helper of the tests (`expect(_ condition:, _ message:, file:, line:)` counts its failures and
   the program exits by 1 when there is one). The network of the tests is a `URLProtocol` false,
   registered in a session configuration of the test: no request leaves the machine.
7. `scripts/apple-core-check.sh` does both in a temporary folder, prints one line per test file
   and the count, and exits by the result. It is run by the continuous integration on the job
   `macos` (a line added to `.github/workflows/ci.yml`, landed by the plan B).

**Tests to write.** The decoding of the fixture and of answers with a field missing; the client
with a false protocol (the headers sent: the token of the device and nothing else; the path
alone, no query; the four errors); the store in memory; the pairing (a good code gives a token,
a wrong one gives refused, a bad address gives an error before any request).

**The fixture kept in step.** `packages/shared/tests/glance.test.ts` reads
`apple/ThinnyPocketCore/Tests/Fixtures/glance.json` and checks that it is a `GlancePayload`:
the two sides read the same answer.

## Task 2: the project written without Xcode

**Files.** `apple/project.yml` (the description read by `xcodegen`), `apple/ThinnyPocket/`
(the application of the iPhone: `ThinnyPocketApp.swift`, `PairingView.swift`, `GlanceView.swift`,
`Info.plist`), `apple/ThinnyPocketWidget/` (the extension: `ThinnyPocketWidget.swift` and its
views, `Info.plist`), `apple/ThinnyPocketWatch/` (the application of the watch:
`ThinnyPocketWatchApp.swift`, `Info.plist`), `apple/README.md`, `scripts/apple-generate.sh`,
the section of the root `README.md` and of `README.fr.md`.

**Requirements.**

1. One project, three targets: `ThinnyPocket` (iOS 17 and later, SwiftUI), `ThinnyPocketWidget`
   (an extension of WidgetKit with the destinations iOS and watchOS: the families of the home
   screen of the iPhone and the families of the watch), `ThinnyPocketWatch` (watchOS 10 and
   later, SwiftUI). The three compile the sources of the core (added as sources of each target,
   since no package can be built on this machine); no target depends on a third party.
2. `project.yml` sets, for each target, the identifier of the bundle under
   `com.thinnytt.pocket`, the version of deployment, `INFOPLIST_FILE`, and for the extension the
   point `com.apple.widgetkit-extension`. The signing is left to the team chosen in Xcode
   (`CODE_SIGN_STYLE: Automatic`, no team written).
3. The application of the iPhone: a screen of pairing (the address of the daemon, the six digits,
   the name of the device), the token kept in the Keychain, then the glance. The address typed
   is kept with the token.
4. The widget: the glance drawn in `systemSmall` and `systemMedium` (the sessions at work, the
   three counts, the last result), in `accessoryCircular` (a gauge: the share of sessions at work
   among those open), `accessoryRectangular` (three lines), `accessoryInline` (one line), and
   `accessoryCorner` on the watch. The timeline asks a new reading every fifteen minutes; a
   `Button` with an `AppIntent` opens the application on the session.
5. The application of the watch: the glance as a list, with a control to open the iPhone or to
   read the glance again.
6. Every file that needs the SDK of iOS or of watchOS starts with the comment of two lines
   (above). The files of the core carry none.
7. `apple/README.md` (English) and the two README of the repository say: what is verified today
   (the core), what waits for Xcode, and the steps that remain once Xcode is installed: open
   `ThinnyTT.xcodeproj`, choose the team (free for seven days on a device, the account of the
   developer at 99 dollars a year to keep it), connect the iPhone, run; the address of the
   daemon must be `https:` (the certificate of the settings), the pairing is the pairing of the
   phone of today.

**Acceptance.**

- `xcodegen generate` in `apple/` (run by `scripts/apple-generate.sh`) writes
  `apple/ThinnyTT.xcodeproj` or says exactly what it could not decide without Xcode: in that
  case the description is checked against the specification of xcodegen (`xcodegen dump`) and
  the project is not committed.
- `scripts/apple-core-check.sh` exits by zero on this machine.
- A reader of Swift reviews the core (the agent `swift-reviewer`), and the files of the views
  are read by the same reader, with the limit said in its report.

## Task 3: the lead of Android and Wear OS

**Files.** `docs/superpowers/leads/2026-12-25-android-wear-os.md`.
**Why a lead.** The machine has no JDK and no Android SDK, and a first Gradle build of a
project of Android writes several gigabytes and takes several gigabytes of memory: on
2026-12-25 the swap of the machine was at 8.5 of 10 GB.

**Requirements.** The lead says, in English, with its steps: what to install (a JDK 17, the
tools of the command line of the Android SDK, the licences accepted), the project (an
application of Android in Kotlin and Jetpack Compose that pairs and holds its token in the
encrypted store of the device; a widget of the home screen in Jetpack Glance; a tile and a
complication on Wear OS), what each reads (`GET /api/glance`, the same pairing by six digits),
what is refused by the platform (the address must be `https:`; the network of a watch passes by
the phone or by its own Wi-Fi), the commands of the first build (`./gradlew assembleDebug`,
`installDebug`), and the order of the work. It names what was not tried.

## Dispatch

Two implementers in sequence (Task 1 with its review by `swift-reviewer`, then Tasks 2 and 3
with a review), then the review of the branch and the pull request.
