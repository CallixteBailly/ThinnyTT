# Thinny Pocket: the Android application, the widget, the watch, its tile and its complication

This folder holds the pocket client of ThinnyTT for Android: a small application for the
phone that pairs with the daemon and draws the glance, a widget of the home screen, and a
standalone application for Wear OS that pairs on its own, draws the glance as a list, one
tile and one complication. Three Gradle modules: `core` (the contract of the daemon, an
Android library), `app` (the phone) and `wear` (the watch). The sources of the core are
compiled into both applications.

## What is verified (2026-12-26)

- The core passes its unit tests on the JVM: `./gradlew :core:testDebugUnitTest` (48 tests,
  0 failed, 0 skipped). They cover the whole fixture
  `apple/ThinnyPocketCore/Tests/Fixtures/glance.json` (a copy lives in
  `core/src/test/resources/`, with a test that fails when the copies differ), every
  missing field of the glance, the four errors of the client (against a server of the JDK
  on the loopback and against an injected transport), the address rule (the same cases as
  `Pairing.isAllowedBase` of the Swift core, and an address without a host), the bounded
  name, the six digits, a 200 whose token does not start with `tdv_`, the store in memory,
  the pairing exchange, the date written on four digits in the zone of the device, and the
  AES-256-GCM round trip of the cipher with a software key of the JDK.
- The two applications compile to debug APKs: `./gradlew :app:assembleDebug
  :wear:assembleDebug` ends with `BUILD SUCCESSFUL` and writes
  `app/build/outputs/apk/debug/app-debug.apk` (about 15 MB) and
  `wear/build/outputs/apk/debug/wear-debug.apk` (about 15 MB).
- Lint passes with no error on both applications: `./gradlew :app:lintDebug
  :wear:lintDebug`. Three warnings are left: `AcceptsUserCertificates`, once per
  application, which says that the authorities installed by the user are trusted (a
  decision, see "The certificate of the daemon on each device"), and
  `ObsoleteLintCustomCheck`, which comes from the lint jar of a library, not from these
  sources.
- The continuous integration (`.github/workflows/ci.yml`) runs the tests, lint and the two
  builds on every pull request that touches this folder, and keeps the two APKs. First run
  on GitHub on 2026-12-26 (pull request #47): green in 3 minutes 11 seconds on a runner
  that had nothing installed.
- The phone application ran on an emulator (Android 14, API 34, the image of a Pixel 6,
  1080 x 2400) against a daemon of rehearsal on the loopback of the machine, reached
  through `adb reverse` (the recipe is below):
  - the pairing with a fresh code is accepted, and the glance is drawn: the counts, the
    last result, the next task with its date ("Jan 1, 2099, 9:00 AM"), in the light scheme
    and in the night one, each following the mode of the system;
  - the glance is still there after the application is closed and opened again;
  - the same in French, after setting the application to French on the emulator: the
    screens and the words of the counts ("1 échec", "Échec"), and the date of the next
    task ("1 janv. 2099, 09:00");
  - the widget is listed by the launcher, placed on the home screen, and draws in the light
    and in the night: the counts, and from 80 dp high the first session at work and the
    last result. A failed count is drawn in the colour of failures;
  - a request of the application draws the widget again, outside the window told in "The
    widget of the home screen", and inside it a minute later;
  - a device revoked on the Mac is refused at its next read: the application forgets its
    token and returns to the pairing, saying why ("The daemon no longer accepts this
    device. Pair again."), the widget asks to pair again, and the token is gone after a
    restart;
  - no token in the log of the device, read after a pairing and a read, and no crash.
- Never seen: a real phone, a watch of any kind (the watch application is compiled and
  packaged only: its screens, its tile and its complication never ran), a tile, a
  complication, a certificate trusted on a device, the network of a watch, the secure
  store of a real device. One image of one API level was run: the behaviour from API 26 to
  33, and from 35 on, is not seen.

## The toolchain

The build runs on this machine with two variables exported before every `./gradlew`
command:

```sh
export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
export ANDROID_HOME=/opt/homebrew/share/android-commandlinetools
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
```

Both were installed with Homebrew (`openjdk@21` and `android-commandlinetools`, on
2026-12-24). The JDK is not linked into `/Library/Java`, so `/usr/libexec/java_home`
finds nothing: always verify through `$JAVA_HOME/bin/java -version`. The wrapper is
committed (Gradle 9.9.4, its SHA-256 checked). The versions are pinned in
`gradle/libs.versions.toml`, each verified on Google Maven or Maven Central on
2026-12-25: AGP 9.5.3 (built-in Kotlin 2.2.10, no `org.jetbrains.kotlin.android` plugin
anywhere), the Compose BOM 2026.09.00 (see the comment in the catalog: the newest BOM
2026.12.00 asks for `platforms/android-37.1`, which this machine does not have), Compose
for Wear OS 1.7.2, tiles 1.6.2 with protolayout and protolayout-material3 1.4.2,
glance-appwidget 1.2.0, watchface-complications-data-source 1.3.0, datastore-preferences
1.3.0. `gradle.properties` sets `android.builder.sdkDownload=false`, so a build misses
instead of downloading SDK packages behind the back of the owner. `local.properties` is
never committed.

## The commands

```sh
./gradlew :core:testDebugUnitTest                    # the unit tests of the core, on the JVM
./gradlew :app:assembleDebug :wear:assembleDebug     # the two debug APKs
./gradlew :app:lintDebug :wear:lintDebug             # lint, no error
adb install -r app/build/outputs/apk/debug/app-debug.apk      # the phone, attached by USB
adb install -r wear/build/outputs/apk/debug/wear-debug.apk    # the watch, through its own adb or the phone
```

Nothing ships through a store in this project: the debug builds are signed by the debug
key that the build generates, and the APKs are installed with `adb`.

## Run the phone application on an emulator

The captures of `docs/screenshots/android/` were taken this way, on a daemon of rehearsal
whose data are specimens: `pairing-light.png`, `pairing-after-revoke-light.png`,
`glance-light.png`, `glance-night.png`, `widget-light.png` and `widget-night.png`. The
same four screens in French are in `docs/screenshots/android/fr/`, taken after setting
the application to French (`adb -e shell cmd locale set-app-locales
com.thinnytt.pocket.app --locales fr`).

```sh
# Once: a device on the image of Android 14 (the name is free, thinny_pocket here).
avdmanager create avd -n thinny_pocket -k "system-images;android-34;default;arm64-v8a" -d pixel_6
# The emulator, without a window.
emulator -avd thinny_pocket -no-window -no-audio -no-boot-anim -no-snapshot \
  -gpu swiftshader_indirect -memory 2048
# In another terminal: the daemon of rehearsal listens on the loopback of the machine, on
# the port the devices use (47492 here). The reverse of adb opens it inside the emulator.
adb -e reverse tcp:47492 tcp:47492
adb -e install -r app/build/outputs/apk/debug/app-debug.apk
adb -e shell am start -W -n com.thinnytt.pocket.app/.MainActivity
```

In the application, the address is then `http://127.0.0.1:47492`: the rule of the address
accepts `http:` on the loopback alone, and the reverse of adb is on the loopback. A
screenshot is written with `adb -e exec-out screencap -p > screen.png`. The mode of the
system changes with `adb -e shell cmd uimode night yes` (or `no`). The widget is placed
like any other: a long press on the home screen, the widgets, "ThinnyTT glance".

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
network security config of both applications (`res/xml/network_security_config.xml`)
trusts the authorities of the system and those the user installed, in every build, and
nothing else. That is a decision, written in the config itself with its cost: the daemon
is often reached with a certificate signed by an authority of the owner, and a build that
trusted only the system would never reach it. The cost: an authority installed on the
device can read the traffic of this application to the daemon, that is the token of the
device and the glance. The warning `AcceptsUserCertificates` of lint says the same, and
stays.

- A certificate from an authority the device knows (a Tailscale certificate, a public
  authority): nothing to install.
- A certificate made by the owner: its authority has to be installed once on the device
  as a CA certificate. On a phone, Settings > Security > Encryption & credentials >
  Install a certificate > CA certificate (the exact screen varies by maker). On a watch,
  no page read says Wear OS offers such a screen: install it if its system does, and say
  so here when tried.

This step was not run here: no device was attached. Without a trusted certificate, every
read fails as an SSL error, which reads like an unreachable daemon: check the certificate
first.

## The widget of the home screen

The widget draws the counts of the glance as a title ("1 failed", "3 running"), the first
session at work and the last result. One line high (40 dp), it holds the counts alone;
from 80 dp high, the two lines follow. A tap opens the application. It reads the same
store and the same client as the activity, so it asks the daemon itself at each drawing.

It is drawn by the launcher (every thirty minutes, the period of its description, and on
a resize, a restart or a change of mode) and by the application, which asks a drawing
after a pairing, after each read, and after a token is forgotten (`GlanceWidget.update`).

One limit of the library (Glance 1.2.0) was found on the emulator and read in its code:
a request is dropped while a worker of the widget is still alive, and one stays alive
for some time after any drawing, 15 to 46 seconds were measured, whether that drawing
came from the launcher or from the application. So `GlanceWidget.update` watches for a
drawing after its request and, when none began, asks again: a minute after the drawing
before, never less than thirty seconds later, up to three times. Seen on the emulator: a
request sent 3 seconds after a drawing of the launcher was dropped, and the second one
drew.

A second limit, read in the code of the library and not seen: it lists the widgets of a
receiver from what the launcher told it, kept with the data of the application. After
those data were cleared, a request of the application would find nothing to ask until
the next update of the launcher, and the widget would follow the launcher alone.

## Where the words live

The core carries the words of the counts in English and in French (`GlanceLanguage`),
chosen from the language of the device. The two applications carry their screens in
`values/strings.xml` and `values-fr/strings.xml`. The date of the next task follows the
locale and the zone of the device (`Moments` in the core).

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
