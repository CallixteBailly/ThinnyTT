# Android project: the companion of the phone and the tile of the watch

Plan of the spec `docs/superpowers/specs/2026-12-25-portable-pocket-design.md` (deliverable
D12). Branch `feat/android-pocket`, cut from `main` c15837a. It turns the lead
`docs/superpowers/leads/2026-12-25-android-wear-os.md` into code: a Gradle project under
`android/`, on the model of `apple/` (a core, a phone companion, a watch application), built
and its unit tests run on the machine of the owner.

## Global constraints

The same as the plans of the same day (strict typing, no em dash, the notes on the hooks, no
commit on `main`, a French commit message), and:

- **No credential in the tree.** The token of a device lives in the Android Keystore (a key
  that never leaves it) and in DataStore as ciphertext. A test uses an invented token that
  opens nothing. No address, token or key of the owner in a file.
- **Nothing new is installed on the machine.** The JDK 21 of Homebrew, the Android SDK and
  its licences were already there (see below). The build writes its caches under `~/.gradle`
  and under `android/build`, which git ignores.
- **What cannot be verified here is said so, in the file and in the report.** No phone and
  no watch are attached: nothing is installed on a device. What is proven is the build and
  the unit tests.
- **Indentation of two spaces** under `android/`, like the TypeScript and the Swift of the
  repository. Comments in English. UI strings in English and in French (`values` and
  `values-fr`).

## What is true today (measured on 2026-12-25, 23:10)

- The lead says the machine has no JDK and no Android SDK. That was wrong: a JDK 21
  (`openjdk@21` 21.0.13.1, Homebrew, installed on 2026-12-24) and the Android command line
  tools (cask `android-commandlinetools`, the same day) are installed. macOS does not see the
  JDK (`/usr/libexec/java_home` finds none) because it is not linked: the build sets
  `JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home`.
- The SDK root is `/opt/homebrew/share/android-commandlinetools`: `platforms;android-37.0`,
  `build-tools` 36.0.0 and 37.0.0, `platform-tools` 37.0.3, `emulator`, one system image
  (`android-34`, `default`, `arm64-v8a`) and the licence `android-sdk-license`. Gradle finds
  it through `ANDROID_HOME` or `local.properties` (never committed).
- 55 GB free on the disk; 36 GB of memory. The network reaches `dl.google.com`,
  `services.gradle.org` and `repo.maven.apache.org`.
- The Gradle wrapper is committed: `gradlew`, `gradle/wrapper/`, Gradle 9.9.4 with its
  SHA-256. `./gradlew --version` runs on the JDK above.
- The lead lists the versions read on 2026-12-25: AGP 9.5.0 (JDK 17 or later, Gradle 9.6.0
  or later, build tools 36.0.0 by default), Kotlin built into AGP since 9.0, Compose BOM
  `2026.12.00`, Compose for Wear OS 1.7.2, tiles 1.6.2 with protolayout and
  protolayout-material3 1.4.2, glance-appwidget 1.2.0,
  watchface-complications-data-source 1.3.0, datastore-preferences 1.3.0. Every one is a
  pointer: the implementer checks it on Google Maven before pinning it.
- `GET /api/glance` answers `{ generatedAt, running[], waiting, failed, last, nextRun }`
  (`packages/shared/src`, the test `packages/daemon/tests/glance.test.ts`). A paired device
  calls it with `Authorization: Bearer tdv_...`.
- `POST <base>/pair` with `{"code": "123456", "name": "Pixel"}` answers
  `{"deviceToken": "tdv_...", "device": {"name": "Pixel"}}`; the errors are 401 `Unknown or
  expired code`, 429 `Too many attempts`, 400 `Invalid body`, 413 `Body too long`
  (`packages/daemon/src/remote-access.ts`). The name is cut to 60 characters and folded.
- The fixture `apple/ThinnyPocketCore/Tests/Fixtures/glance.json` is a valid answer of the
  glance. The Swift core (`apple/ThinnyPocketCore/Sources/`) is the model of the rules.

## Task 1: the project and the core

**Files.** `android/settings.gradle.kts`, `android/build.gradle.kts`,
`android/gradle.properties`, `android/gradle/libs.versions.toml`,
`android/core/build.gradle.kts`, `android/core/src/main/AndroidManifest.xml`,
`android/core/src/main/java/com/thinnytt/pocket/core/` (`Glance.kt`, `Json.kt`,
`GlanceClient.kt`, `Pairing.kt`, `TokenStore.kt`), `android/core/src/test/java/...`
(`GlanceTest.kt`, `JsonTest.kt`, `GlanceClientTest.kt`, `PairingTest.kt`,
`TokenStoreTest.kt`), `android/core/src/test/resources/glance.json` (a copy of the
fixture, with a test that fails when the two copies differ).

**Requirements.**

1. Three modules: `core` (an Android library), `app` (the phone), `wear` (the watch). The
   Android Gradle Plugin is applied from the version catalog. `compileSdk 37`, `minSdk 26`,
   `buildToolsVersion` left to the default of the plugin.
2. `Json.kt`: a small reader of JSON written here (no dependency): objects, arrays, strings,
   numbers, booleans and null, read into plain Kotlin types.
3. `Glance.kt`: the types of the answer of `GET /api/glance`, read leniently as the Swift
   core does (a missing count reads zero, a missing list reads empty, a missing date reads
   null, an unknown agent kept as its word), and the lines a widget or a tile draws.
4. `GlanceClient.kt`: a GET on `<base>/api/glance` with the token in the header
   `Authorization: Bearer`, a timeout of eight seconds, the errors told apart (no network,
   refused (401 or 403), unreachable daemon, an answer that cannot be read). The token is
   never sent as a query parameter and never written in a log or in the message of an
   exception.
5. `Pairing.kt`: the POST of pairing, the validation of the six digits, the name bounded
   before it is sent (60 characters, runs of spaces folded), the address rule (`https:`
   anywhere, `http:` on the loopback alone), a 200 whose token does not start with `tdv_`
   refused.
6. `TokenStore.kt`: a protocol (`read`, `write`, `erase`) with a store in memory (the
   tests) and a store of the device: an AES key of 256 bits generated in the Android
   Keystore (`KeyGenParameterSpec`, GCM, no authentication asked), the token encrypted with
   it and the ciphertext, the address and the name kept in DataStore. The file of DataStore
   is excluded from the backups.
7. The tests run on the JVM with no network: the HTTP of the tests is a server of the JDK
   on the loopback (`com.sun.net.httpserver`) or an injected transport.

## Task 2: the companion of the phone

**Files.** `android/app/build.gradle.kts`, `android/app/src/main/AndroidManifest.xml`,
`android/app/src/main/java/com/thinnytt/pocket/app/` (`MainActivity.kt`, `PairingScreen.kt`,
`GlanceScreen.kt`, `PocketApplication.kt`, `PocketState.kt`, `widget/GlanceWidget.kt`,
`widget/GlanceWidgetReceiver.kt`), `android/app/src/main/res/` (`values/strings.xml`,
`values-fr/strings.xml`, `xml/network_security_config.xml`, `xml/backup_rules.xml`,
`xml/data_extraction_rules.xml`, the icon and the theme).

**Requirements.**

1. Two screens in Compose (Material 3): the pairing (the address of the daemon, the six
   digits, the name of the device, the errors of the daemon in words), and the glance (the
   sessions at work, the counts, the last result, the next task, a control to read again).
2. A 401 on a read that worked before erases the token and returns to the pairing.
3. A widget of the home screen with Jetpack Glance: the counts as a title, the first
   session at work as a line, the last result as a footer, a tap that opens the
   application. It reads the same store and the same client.
4. The manifest declares `INTERNET`. A network security config refuses cleartext everywhere
   but the loopback, and only in a debug build; its debug overrides trust the authorities
   installed by the user as well as those of the system.
5. Debug builds only. Nothing goes through a store: the README gives the command of `adb`.

## Task 3: the watch

**Files.** `android/wear/build.gradle.kts`, `android/wear/src/main/AndroidManifest.xml`,
`android/wear/src/main/java/com/thinnytt/pocket/wear/` (`MainActivity.kt`,
`PairingScreen.kt`, `GlanceScreen.kt`, `tile/GlanceTileService.kt`,
`complication/GlanceComplicationService.kt`), `android/wear/src/main/res/` (the strings
in English and in French, the icons of the tile and of the complication, the security
config, the rules of backup).

**Requirements.**

1. The application of the watch pairs on its own (its own six digits, its own token in its
   own store), shows the glance as a list in Compose for Wear OS (`compose-foundation` and
   `compose-material3`, no `compose-material`), and is marked standalone.
2. One tile: a `TileService` on the renderer Material 3 of the tiles (`Material3TileService`
   or the class the library of the day offers), drawn from one read of the glance, a tap
   that opens the application.
3. One complication: a data source of short text with the counts, a tap that opens the
   application.
4. The tile and the complication read the store of the watch; when no token is there they
   say so in words and open the application.

## Task 4: the build, the tests, the README

**Files.** `android/README.md`, this plan, the two READMEs of the repository (one bullet
each), the header of the lead.

**Requirements.**

1. From `android/`, with `JAVA_HOME` and `ANDROID_HOME` set:
   `./gradlew :core:testDebugUnitTest :app:assembleDebug :wear:assembleDebug` ends with
   `BUILD SUCCESSFUL` and writes `app/build/outputs/apk/debug/app-debug.apk` and
   `wear/build/outputs/apk/debug/wear-debug.apk`.
2. `./gradlew :app:lintDebug :wear:lintDebug` ends without an error (warnings are listed in
   the report).
3. `android/README.md` says: what is verified and what is not, the toolchain and the two
   variables, the commands of build and of install, the pairing on the phone and on the
   watch, the certificate on each device, where the token lives.
4. The lead keeps its place and its content; a paragraph at its top says that the project
   exists and corrects its first paragraph (the toolchain was there).

## Acceptance

- A build from a clean state (`android/build`, `android/.gradle` and the `build` of the
  three modules removed) passes the command of Task 4.1.
- The unit tests of `core` cover: the fixture read whole, each missing field, the errors of
  the client (the four kinds), the address rule (the cases of `Pairing.isAllowedBase` of the
  Swift core), the name bounded, a token that does not start with `tdv_`, the store in
  memory, the transport of the pairing.
- No em dash (U+2014) under `android/`: `LC_ALL=C grep -rn $'\xe2\x80\x94' android/ --exclude-dir=build --exclude-dir=.gradle` is empty. No token that could open anything:
  `grep -rnE "tdv_[A-Za-z0-9]{16,}" android/ --exclude-dir=build --exclude-dir=.gradle` is empty.
- `git status` of the worktree shows nothing under `android/` that a `.gitignore` should
  have kept out (`local.properties`, `build`, `.gradle`, `*.iml`).
- Not proven here, and said so: anything on a device (the pairing by a real phone, the
  widget on a home screen, the tile and the complication on a watch), the certificate on
  each device, the network of a watch.
