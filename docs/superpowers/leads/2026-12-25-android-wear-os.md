# Lead: Android and Wear OS pocket client

Written on 2026-12-25 for deliverable D12 of the spec
`docs/superpowers/specs/2026-12-25-portable-pocket-design.md`. It is a lead, not an
implementation: the machine of the owner has no JDK and no Android SDK, and a first
Gradle build of an Android project writes several gigabytes of caches and takes several
gigabytes of memory. On 2026-12-25 the swap of this machine sat at 8.5 of 10 GB, so the
first build was not tried here. Everything below is written to be run later, when the
machine has room or on another machine.

Everything the Android client needs of the daemon already exists and is served today by
the second ear of the daemon (the phone ear, `packages/daemon/src/remote-access.ts`):
the pairing by six digits and `GET /api/glance`, both over HTTPS from a certificate the
owner provides. The Android client is another consumer of the same contract the Swift
core reads (`apple/ThinnyPocketCore/Sources/`), and the same fixture
`apple/ThinnyPocketCore/Tests/Fixtures/glance.json` can serve its tests.

## What was read, and when

The names and versions below were read on 2026-12-25 from the documentation of the
tools. They age: check them again on the day the work starts.

- Android SDK command line tools: release 22.0 is the current line, and the macOS
  download was `commandlinetools-mac-14742923_latest.zip` (the number in the name is a
  build id that changes; take the current one from the download page,
  developer.android.com/studio).
- Android Gradle Plugin: JDK 17 is required to run AGP since 8.0 (April 2023); AGP 8.10
  was stable in May 2025 and the 9.x line continued after it. JDK 17 satisfies the whole
  8.x line; check the release notes of the AGP you pin.
- Kotlin: 2.5.0 was the stable line at the reading.
- Jetpack Compose: BOM `2025.10.00` was stable at the reading (the BOM mapping page
  gives the versions each BOM pins).
- Jetpack Glance: `androidx.glance:glance-appwidget` 1.2.0 is stable (August 2026). The
  old `glance-wear-tiles` artifact is deprecated; for wear surfaces the tiles libraries
  below are the way.
- Wear Tiles: `androidx.wear.tiles:tiles` 1.6.2 stable (July 2026) with
  `androidx.wear.protolayout:protolayout` 1.4.2 and `protolayout-material` 1.4.2. Tiles
  1.6 asks for compileSdk 35 and its default minSdk is API 23. Wear OS 6 corresponds to
  SDK level 36.
- EncryptedSharedPreferences (Jetpack security-crypto) is deprecated and unmaintained:
  the recommended way for a secret is the Android Keystore used directly, with the
  ciphertext kept in Jetpack DataStore.

## What to install

The steps assume macOS with Homebrew, as this machine has.

1. A JDK 17. For example `brew install --cask temurin@17` (Temurin 17), then point
   `JAVA_HOME` at it. Verify with `java -version`: it must say 17.
2. The Android SDK command line tools, not Android Studio. Download the current macOS
   zip from the Android Studio page (the "Command line tools only" section), then:

   ```sh
   mkdir -p ~/Library/Android/sdk/cmdline-tools
   unzip commandlinetools-mac-<build>_latest.zip -d ~/Library/Android/sdk/cmdline-tools
   mv ~/Library/Android/sdk/cmdline-tools/cmdline-tools ~/Library/Android/sdk/cmdline-tools/latest
   ```

   The `latest` folder name matters: the tools find themselves through it.
3. The SDK pieces, through the manager that zip brings:

   ```sh
   export ANDROID_HOME=~/Library/Android/sdk
   sdkmanager "platform-tools" "platforms;android-36" "build-tools;36.0.0"
   ```

   Run `sdkmanager --list` first and take the newest platform and build-tools it offers;
   `android-36` and `36.0.0` are the ones current at the reading. Wear OS work needs no
   extra platform package: the wear module compiles against the same platform.
4. The licences, before any build (Gradle refuses to start without them):

   ```sh
   yes | sdkmanager --licenses
   ```

5. An `adb` on the PATH: it comes with `platform-tools` above. A device (phone, and the
   watch through the phone or its own adb over Wi-Fi) is how anything gets run; nothing
   here runs on a Mac emulator alone, because the interesting surfaces are the widget and
   the tile.

Room to plan for: the platform package, the build tools, the Gradle distribution the
wrapper downloads (about 150 MB) and the caches of a first build together write several
gigabytes, and the Kotlin plus Compose compilers want several gigabytes of heap. Set
`org.gradle.jvmargs=-Xmx4g` in `gradle.properties` (more if the machine has it) and do
the first build when nothing heavy runs beside it.

## The project

Two Gradle modules in one project, both in Kotlin, sharing one small module of contract
code (the JSON of the glance, the pairing request, the address rule):

- `app`, the phone application: Kotlin and Jetpack Compose. One screen of pairing (the
  address of the daemon, the six digits, the name of the device), one screen of glance.
  The token of the device is held in the encrypted store of the device: a key generated
  in the Android Keystore (`KeyGenParameterSpec`, hardware backed where the device
  offers it) encrypts the token, and the ciphertext is kept in Jetpack DataStore. Do not
  reach for EncryptedSharedPreferences: it is deprecated.
- `wear`, the Wear OS application: Compose for Wear OS for the list of the glance, one
  tile (a `TileService` with the Material3 renderer) and one complication (a
  complication data source of `androidx.wear.watchface`).

No third party beyond the AndroidX and JetBrains artifacts named here: the HTTP client
is the Kotlin one that ships with the platform (`HttpsURLConnection` is enough for two
requests, or OkHttp if the implementer prefers; both are fine, but the daemon contract
needs no more than a GET and a POST).

The pairing is the pairing of the phone of today, the same one the Swift core speaks:

- `POST <base>/pair` with the JSON body `{"code": "123456", "name": "Pixel"}`, answered
  by `{"deviceToken": "tdv_...", "device": {"name": "Pixel"}}`. The code is shown on the
  Mac, six digits. The token always starts with `tdv_`: refuse a 200 that brings
  anything else.
- `GET <base>/api/glance` with the header `Authorization: Bearer tdv_...`, answered by
  the glance JSON: `generatedAt`, `running[]` (id, title, agent, projectName, since),
  `waiting`, `failed`, `last` (id, title, agent, state, at), `nextRun` (id, title, at).
  Read it leniently, as the Swift core does: a missing count reads zero, a missing list
  reads empty, a missing date reads nil. The fixture in
  `apple/ThinnyPocketCore/Tests/Fixtures/glance.json` is a valid answer and can drive
  unit tests without a daemon.

Token sharing between the phone application and its watch application: the simplest
honest route is to let the watch pair on its own, with its own six-digit code shown on
the Mac, and keep its own token in its own encrypted store. The alternative, sharing the
token of the phone through the Wear Data Layer API, pulls Google Play Services into both
builds and adds a trust decision; it is not needed for a glance. Start with an
independent watch pairing.

The widget of the home screen is a Jetpack Glance `GlanceAppWidget` (artifact
`glance-appwidget` 1.2.0 at the reading): the counts as a headline, the first session at
work as a line, the last result as a footer, a tap opening the application. The tile on
the watch is built with `Material3TileService` from tiles 1.6.2 (one suspend function
returns the layout; compileSdk 35 is asked by the library). The complication is a
`ComplicationDataSourceService` from `androidx.wear.watchface:watchface-complications-data-source`
(pin the current stable from the androidx release page when starting); it shows the
counts text, and taps open the application on the watch.

## What the platform refuses

- The address must be `https:`. Cleartext HTTP is blocked by default for applications
  targeting API 28 and later, and no exception is written here: the daemon serves TLS
  from the certificate in its settings, and plain HTTP across a network is exactly what
  the pairing refuses on every platform. Accept an `http:` base only when its host is
  the loopback, as the Swift core does, and on a phone that case never fires.
- A certificate the owner provides (self signed, or from a private authority) is not
  trusted by an application by default: since API 24, the user-installed CAs of the
  device are invisible to applications unless the application declares it. Ship a
  network security config (`android:networkSecurityConfig` in the manifest) whose trust
  anchors are `system` and `user`, and the owner installs the certificate once on the
  phone (Settings > Security > Install a certificate > CA certificate) and on the watch
  if the watch reaches the daemon directly. Without it, every read fails as an SSL
  error, which reads like an unreachable daemon: check the certificate first.
- The network of a watch passes by the phone (Bluetooth, through its tether) or by the
  watch's own Wi-Fi or LTE. A Wear OS application that uses the network alone must be
  marked standalone (`<meta-data android:name="com.google.android.wearable.standalone"
  android:value="true"/>`), or the system assumes it needs the phone. Reaching a daemon
  on the home network from the wrist works only when the watch is on that Wi-Fi.
- Nothing ships through a store in this project: the APKs are installed with `adb`.
  Debug builds are signed by the debug key that the build generates.

## The commands of the first build

From the root of the Android project (a project created once from a template, with a
Gradle wrapper committed; the wrapper downloads the Gradle distribution it names on
first use):

```sh
java -version                       # 17, before anything
./gradlew --version                 # downloads the distribution, prints the JVM it uses
./gradlew assembleDebug             # the first real build: the slow one, several GB of caches
adb install -r app/build/outputs/apk/debug/app-debug.apk
./gradlew installDebug              # same thing through Gradle, for the module given with -P or in the module
./gradlew :wear:installDebug        # the watch module, when a watch is attached
```

`assembleDebug` twice: the second one is fast. `installDebug` on the phone module and on
the wear module each need their device attached (the watch through its own adb, or
through the phone if the watch is paired to it).

## The order of the work

1. Set the machine up (JDK 17, command line tools, licences) and build an empty project
   once, just to pay the first-build cost when it is cheap to pay.
2. The contract module: the glance JSON reader (lenient, tested against the fixture),
   the pairing request, the address rule (`https:` anywhere, `http:` loopback only, the
   same words as `Pairing.isAllowedBase` of the Swift core).
3. The phone application: pairing screen, encrypted store (Keystore key plus DataStore),
   glance screen. Verify against a real daemon over Tailscale or the LAN with the
   certificate installed.
4. The Glance widget of the home screen, reading the same store, with a tap that opens
   the application.
5. The watch module: the glance as a list in Compose for Wear OS, pairing on its own.
6. The tile, then the complication.
7. Re-verify all of it after a daemon restart, and note in the README of the project
   what the certificate step was on each device.

## What was not tried here

No JDK, no SDK, no Gradle build, no compile of any Android or Wear OS code, and no run
on any device happened on this machine on 2026-12-25. The lead is written from the
documentation of the tools named above (read that day) and from the contract the daemon
already serves and the Swift core already tests. Every version number here is a pointer,
not a pin: check the current one on the day the work starts.
