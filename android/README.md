# Thinny Pocket: the Android application, the widget, the watch, its tile and its complication

This folder holds the pocket client of ThinnyTT for Android: a small application for the
phone that pairs with the daemon and draws the glance, a widget of the home screen, and a
standalone application for Wear OS that pairs on its own, draws the glance as a list, one
tile and one complication. Three Gradle modules: `core` (the contract of the daemon, an
Android library), `app` (the phone) and `wear` (the watch). The sources of the core are
compiled into both applications.

## What is verified today (2026-12-25)

- The core passes its unit tests on the JVM: `./gradlew :core:testDebugUnitTest`
  (44 tests, 0 failed, 0 skipped on the run of this date). They cover the whole fixture
  `apple/ThinnyPocketCore/Tests/Fixtures/glance.json` (a copy lives in
  `core/src/test/resources/`, with a test that fails when the copies differ), every
  missing field of the glance, the four errors of the client (against a server of the JDK
  on the loopback and against an injected transport), the address rule (the same cases as
  `Pairing.isAllowedBase` of the Swift core), the bounded name, the six digits, a 200
  whose token does not start with `tdv_`, the store in memory, the pairing exchange, and
  the AES-256-GCM round trip of the cipher with a software key of the JDK.
- The two applications compile to debug APKs: `./gradlew :app:assembleDebug
  :wear:assembleDebug` ends with `BUILD SUCCESSFUL` and writes
  `app/build/outputs/apk/debug/app-debug.apk` and
  `wear/build/outputs/apk/debug/wear-debug.apk`.
- Lint passes with no error on both applications: `./gradlew :app:lintDebug
  :wear:lintDebug`. The warnings left are the two intended ones and two outside the
  sources: the network security config trusts the authorities installed by the user on
  purpose (that is how the certificate of the daemon is trusted), the tile declares no
  preview asset on purpose (the system builds one), and one warning of a library lint
  jar (`lifecycle-runtime`) whose checks are skipped, not ours.
- Nothing else. Nothing of this folder was run on a device: no phone and no watch is
  attached to this machine, so no emulator, no device install, and no runtime behavior
  is proven. The pairing by a real phone or watch, the widget on a home screen, the tile
  and the complication on a watch face, the trust of the certificate on each device, and
  the network of a watch all wait for hardware.

## The toolchain

The build runs on this machine with two variables exported before every `./gradlew`
command:

```sh
export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
export ANDROID_HOME=/opt/homebrew/share/android-commandlinetools
export PATH="$ANDROID_HOME/platform-tools:$PATH"
```

The JDK is not linked into `/Library/Java`, so `/usr/libexec/java_home` finds nothing:
always verify through `$JAVA_HOME/bin/java -version`. The wrapper is committed (Gradle
9.9.4, its SHA-256 checked). The versions are pinned in `gradle/libs.versions.toml`,
each verified on Google Maven or Maven Central on 2026-12-25: AGP 9.5.3 (built-in
Kotlin 2.2.10, no `org.jetbrains.kotlin.android` plugin anywhere), the Compose BOM
2026.09.00 (see the comment in the catalog: the newest BOM 2026.12.00 asks for
`platforms/android-37.1`, which this machine does not have, and installing is out of
bounds), Compose for Wear OS 1.7.2, tiles 1.6.2 with protolayout and
protolayout-material3 1.4.2, glance-appwidget 1.2.0, watchface-complications-data-source
1.3.0, datastore-preferences 1.3.0. `gradle.properties` sets
`android.builder.sdkDownload=false`, so a build misses instead of downloading SDK
packages behind the back of the owner. `local.properties` is never committed.

## The commands

```sh
./gradlew :core:testDebugUnitTest              # the unit tests of the core, on the JVM
./gradlew :app:assembleDebug :wear:assembleDebug   # the two debug APKs
./gradlew :app:lintDebug :wear:lintDebug       # lint, no error
adb install -r app/build/outputs/apk/debug/app-debug.apk      # the phone, attached by USB
adb install -r wear/build/outputs/apk/debug/wear-debug.apk    # the watch, through its own adb or the phone
```

Nothing ships through a store in this project: the debug builds are signed by the debug
key that the build generates, and the APKs are installed with `adb`.

## The pairing

Each device pairs on its own, and each pairing needs a fresh six digit code: a code
works once and holds two minutes, and asking for a new code on the Mac replaces the one
before it.

1. In the daemon console, ask for a pairing code.
2. Open the application on the phone, type the address of the daemon, the six digits and
   the name of the phone, then pair. The screen shows the errors of the daemon in words:
   a wrong or spent code, too many attempts, an unreachable daemon.
3. Ask a new code in the console for the watch, then do the same on the watch, which has
   its own screen of pairing and keeps its own token in its own store.
4. A device whose token the owner revoked on the Mac reads its next glance as refused:
   the application forgets its token and returns to the pairing. The tile and the
   complication of the watch say the pairing is gone, in words, and open the application.

The address must be `https:` anywhere, or `http:` on the loopback alone (`127.0.0.1`,
`localhost`, `::1`), which is checked before any connection is opened, by the client as
by the pairing. `http:` off the loopback reads as a refused address.

### The certificate of the daemon on each device

The daemon serves HTTPS from the certificate named in its settings
(`remoteAccessTlsCert` and `remoteAccessTlsKey`, on main since pull request #40). The
network security config of both applications trusts the authorities of the system and
those installed by the user, and adds, in debug builds only, the same anchors as debug
overrides. Two cases:

- A certificate from an authority the device knows (a Tailscale certificate, a public
  authority you control): it just works, nothing to install.
- A certificate you made yourself: install it once on the phone as a CA certificate
  (Settings > Security > Encryption & credentials > Install a certificate > CA
  certificate; the exact screen varies by maker). On the watch, no page read says Wear
  OS offers a screen that installs a CA: the documented route that needs no screen is
  the debug build itself, whose debug overrides trust the user authorities; install the
  CA on the watch the same way if its system offers the screen, and say so here when
  tried. This certificate step on each device was not run here: no device was attached.

Without a trusted certificate, every read fails as an SSL error, which reads like an
unreachable daemon: check the certificate first.

## What the three modules are

| Module | What it is |
| --- | --- |
| `core` | The contract of the daemon: the lenient types of the glance, the client of `GET /api/glance`, the pairing of `POST /pair`, the address rule, the store of the token. Compiles into both applications; its unit tests run on the JVM. |
| `app` | The phone: the screens of pairing and of glance in Compose Material 3, the widget of the home screen with Jetpack Glance, one tap that opens the application. |
| `wear` | The watch: the glance as a list in Compose for Wear OS (compose-foundation and compose-material3, no compose-material), one tile on the Material 3 renderer of the tiles, one complication of short text, marked standalone in the manifest. |

## Where the secrets live

- The token of a device never sits in the clear: it is encrypted with AES-256-GCM under
  a key of 256 bits generated in the Android Keystore (`KeyGenParameterSpec`, no user
  authentication asked, so the widget, the tile and the complication read it while the
  device is locked), and the ciphertext, the address of the daemon and the name of the
  device are kept in Jetpack DataStore
  (`datastore/thinnytt.pocket.tokens.preferences_pb`).
- That file of DataStore is excluded from the cloud backup, from the device transfer and
  from the pre-Android-12 backup by `app` and `wear` backup rules.
- The token is never written to a log, never put in a query parameter, and never carried
  in the message of an exception. It travels only in the header
  `Authorization: Bearer` of the two requests the daemon answers.
- No token, no address and no key of the owner is written anywhere in this folder; the
  tests build their tokens at runtime, and none of them opens anything.
