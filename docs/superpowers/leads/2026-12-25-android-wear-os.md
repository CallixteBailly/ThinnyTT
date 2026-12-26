# Lead: Android and Wear OS pocket client

> **Read this first (2026-12-25, 23:50).** This lead has been executed: the project is in
> `android/` (three Gradle modules: `core`, `app` for the phone, `wear` for Wear OS), built
> and tested on the machine of the owner, with `android/README.md` as its guide. The first
> paragraph below was wrong on one point: the machine had a JDK 21 and the Android command
> line tools since 2026-12-24 (Homebrew: `openjdk@21`, not linked, and the cask
> `android-commandlinetools`), which `/usr/libexec/java_home` does not see. The versions
> read here were checked again on the day of the build: two differ (Android Gradle Plugin
> 9.5.3 is the newest of its line; the Compose BOM 2026.12.00 needs SDK 37.1, so 2026.09.00
> was taken). The rest of the lead stays as written, for its reasoning and its sources.

Written on 2026-12-25 for deliverable D12 of the spec
`docs/superpowers/specs/2026-12-25-portable-pocket-design.md`. It is a lead, not an
implementation: the machine of the owner has no JDK and no Android SDK, and a first
Gradle build of an Android project writes several gigabytes of caches and takes several
gigabytes of memory. On 2026-12-25 the swap of this machine sat at 8.5 of 10 GB, so the
first build was not tried here. Everything below is written to be run later, when the
machine has room or on another machine.

What the client needs of the daemon is all there on 2026-12-25. The pairing by six
digits, the token of a device and the rules of what a paired device may read are on
this branch, in the second ear of the daemon (`packages/daemon/src/remote-access.ts`).
The two pieces beside them are on main too since pull request #40 merged the same day:
`GET /api/glance`, proven by `packages/daemon/tests/glance.test.ts` for the route and
its payload, and the TLS of that ear, proven by
`packages/daemon/tests/remote-access-tls.test.ts` for the certificate and for the ear
left plain HTTP without both files of the certificate. The Android client is another
consumer of the same contract the Swift core reads
(`apple/ThinnyPocketCore/Sources/`), and the same fixture
`apple/ThinnyPocketCore/Tests/Fixtures/glance.json` can serve its tests.

## What was read, and when

Read on 2026-12-25, each fact from the source named beside it. They age: check them
again on the day the work starts.

- Command line tools: the SDK manifest `repository2-3.xml` on dl.google.com (read
  2026-12-25) lists `cmdline-tools;latest` at revision 24.0. The Studio page
  (developer.android.com/studio, Last-Modified 2026-12-17) offers the zip named by
  architecture, without a build id: `commandlinetools-mac_arm64_latest.zip` on this Mac
  (Apple silicon), `commandlinetools-mac_x86_64_latest.zip` on Intel.
- Android Gradle Plugin: 9.5.0 is the current line (October 2026); JDK 17 is its
  minimum and default, Gradle 9.6.0 the minimum, SDK Build Tools 36.0.0 the default,
  maximum API level 37 (release notes, developer.android.com/build/releases/
  agp-9-5-0-release-notes, Last-Modified 2026-12-24). Kotlin is built in since AGP 9.0
  (notes of 9.0.1, Last-Modified 2026-12-24), so a template that still adds the plugin
  `org.jetbrains.kotlin.android` is older, not wrong. Gradle wants a JVM between 17 and
  27 (docs.gradle.org compatibility matrix, version 9.9.4, read 2026-12-25).
- Kotlin: 2.5.0 is the latest release (api.github.com, JetBrains/kotlin, published
  2026-12-02, not a prerelease).
- Jetpack Compose: BOM `2026.12.00` is the newest the mapping page lists
  (developer.android.com/develop/ui/compose/bom/bom-mapping, Last-Modified 2026-12-24).
  It pins ui 1.13.1 and material3 1.5.0, whose AARs declare minCompileSdk 37, minSdk 24
  (Google Maven, read 2026-12-25).
- Jetpack Glance: `androidx.glance:glance-appwidget` 1.2.0 is stable, August 26, 2026
  (developer.android.com/jetpack/androidx/releases/glance, Last-Modified 2026-11-20),
  and the widgets overview (developer.android.com/develop/ui/views/appwidgets/
  overview, Last updated 2026-12-24) still sends Compose-style widgets to Glance. The
  old `glance-wear-tiles` artifact is deprecated in favor of `androidx.glance.wear`,
  alpha only (1.0.0-alpha25, December 16, 2026; releases/glance-wear, Last-Modified
  2026-12-16): with no stable behind it, the tiles libraries below stay the way for
  wear surfaces in this lead.
- Wear Tiles: `androidx.wear.tiles:tiles` 1.6.2 stable, July 29, 2026
  (developer.android.com/jetpack/androidx/releases/wear-tiles, Last-Modified
  2026-07-29), with `protolayout` 1.4.2, `protolayout-material` 1.4.2 and
  `protolayout-material3` 1.4.2 on Google Maven. The note asks compileSdk 35; the
  published AAR declares minSdk 26 (Google Maven, read 2026-12-25), which is what a
  build enforces, not the 23 of the note.
- Compose for Wear OS: `androidx.wear.compose:compose-foundation` and
  `compose-material3` 1.7.2, and an advice not to add `compose-material` (the Compose
  for Wear OS page, Last updated 2026-12-16). Their AARs declare minCompileSdk 37,
  minSdk 25 (Google Maven, read 2026-12-25).
- Complications: `androidx.wear.watchface:watchface-complications-data-source` 1.3.0
  stable, February 25, 2026 (developer.android.com/jetpack/androidx/releases/
  wear-watchface, Last-Modified 2026-02-25). The watch face artifacts are deprecated
  in favor of the Watch Face Format, and the complication APIs are not deprecated and
  will remain, says the same page. Its AAR declares minSdk 26 (Google Maven,
  2026-12-25).
- EncryptedSharedPreferences (Jetpack security-crypto) is deprecated: 1.1.0 stable of
  July 30, 2025 deprecated all APIs in favor of existing platform APIs and direct use
  of Android Keystore (developer.android.com/jetpack/androidx/releases/security,
  Last-Modified 2026-12-02). The choice of this lead, not a recommendation read
  anywhere: a key generated in the Android Keystore, used directly, with the ciphertext
  kept in Jetpack DataStore, 1.3.0 stable of December 16, 2026 (releases/datastore,
  Last-Modified 2026-12-16).

## What to install

The steps assume macOS with Homebrew, as this machine has.

1. A JDK 17. For example `brew install --cask temurin@17`, then:

   ```sh
   export JAVA_HOME=$(/usr/libexec/java_home -v 17)
   "$JAVA_HOME/bin/java" -version        # must say 17
   ```

   Verify through `JAVA_HOME`, not a bare `java -version`: on macOS `/usr/bin/java`
   resolves to the newest JDK installed.
2. The Android SDK command line tools, not Android Studio. Download
   `commandlinetools-mac_arm64_latest.zip` from the Android Studio page
   (developer.android.com/studio, "Command line tools only"; the x86_64 zip on Intel),
   then:

   ```sh
   mkdir -p ~/Library/Android/sdk/cmdline-tools
   unzip commandlinetools-mac_arm64_latest.zip -d ~/Library/Android/sdk/cmdline-tools
   mv ~/Library/Android/sdk/cmdline-tools/cmdline-tools ~/Library/Android/sdk/cmdline-tools/latest
   ```

   The `latest` folder name matters: the tools find themselves through it (page of
   sdkmanager, developer.android.com/tools/sdkmanager, Last-Modified 2026-12-24). That
   page also opens with: "The sdkmanager tool is deprecated. Instead, use the Android
   CLI android sdk command." The syntax it documents still runs. The current tool is
   the Android CLI: `brew tap android/tap` then `brew install android-cli`
   (developer.android.com/tools/agents/android-cli/download, Last updated 2026-12-15);
   either installs the same packages, both are written below.
3. The SDK pieces. Both tools need their folder and the platform tools on the PATH
   first:

   ```sh
   export ANDROID_HOME=~/Library/Android/sdk
   export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$PATH"
   sdkmanager "platform-tools" "platforms;android-37.2" "platforms;android-37.0" "build-tools;36.0.0"
   ```

   or, with the Android CLI (developer.android.com/tools/agents/android-cli/commands/
   sdk_install, Last updated 2026-12-14; the `--sdk` option read on it 2026-12-25):
   `android sdk install --sdk "$ANDROID_HOME" platform-tools platforms/android-37.2
   platforms/android-37.0 build-tools/36.0.0`. The `--sdk` flag is what pins the
   packages to the folder Gradle is pointed at: the pages of the command state no
   default directory for it, so without it the install may land elsewhere than
   `ANDROID_HOME`. `sdkmanager --list` and `android sdk list --all` list what exists;
   an install without a version takes the latest of the stable channel. The platform
   of level 37 is named with its minor level (`platforms;android-37.0`, `37.1`,
   `37.2` on the day of the reading): `android-37` alone is not a package, and
   semicolon paths are also accepted by the Android CLI for backward compatibility
   (commands/sdk, Last updated 2026-12-14). Two of the level are installed, 37.2 and
   37.0, because which of 37.0, 37.1 and 37.2 AGP takes for a compileSdk of 37 was
   not read in a page: if a build still refuses for want of a platform of the level,
   install the one it asks for with the same command, named with its minor level
   (`platforms;android-37.1` would be the name of the middle one). Platform 37 is the
   floor of this project, not a taste: its compileSdk is 37, because the newest
   stable libraries the build takes (Compose BOM 2026.12.00, Wear Compose 1.7.2)
   declare minCompileSdk 37 in their published AARs (2026-12-25). Wear OS needs no
   extra platform: the wear module compiles against the same platform. The build
   tools line installs 36.0.0, the version the build uses: the compatibility table of
   the AGP page (developer.android.com/build/releases/gradle-plugin, read
   2026-12-25) gives 36.0.0 as the minimum and as the default the plugin takes when
   the project sets none, and this project sets no `buildToolsVersion`.
4. The licences, before any build. Gradle starts without them and the first build by
   AGP fails while they are not accepted:

   ```sh
   yes | sdkmanager --licenses
   ```

   How the Android CLI accepts them is not written on its pages: not settled here.
5. An `adb` on the PATH: it comes with `platform-tools`, and the PATH line of step 3
   puts it there. A device (phone, and the watch through the phone or its own adb over
   Wi-Fi) is how anything gets run; nothing here runs on a Mac emulator alone, because
   the interesting surfaces are the widget and the tile.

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
  offers it) encrypts the token, and the ciphertext is kept in Jetpack DataStore. Do
  not reach for EncryptedSharedPreferences: it is deprecated.
- `wear`, the Wear OS application: Compose for Wear OS for the list of the glance
  (compose-foundation 1.7.2 and compose-material3 1.7.2, no `compose-material`), one
  tile (a `TileService` with the Material3 renderer) and one complication (a
  complication data source of `androidx.wear.watchface`).

Both modules declare `minSdk 26`, the floor the libraries set: the published AARs of
tiles 1.6.2, protolayout-material3 1.4.2 and watchface-complications-data-source 1.3.0
declare minSdk 26, Wear Compose 1.7.2 asks 25, Compose 24, Glance 23 (all read on
Google Maven 2026-12-25). A module set below the minSdk of a library it takes is
refused when the manifests merge (a behavior of AGP known to the tools, not re-read in
a page that day): 26 avoids the question. Both manifests declare the `INTERNET`
permission; nothing here runs without it.

The AndroidX artifacts of the build (current stable of each on the day the work
starts):

- `androidx.glance:glance-appwidget` 1.2.0, the widget of the home screen.
- `androidx.wear.tiles:tiles` 1.6.2, the tile.
- `androidx.wear.protolayout:protolayout` 1.4.2 and
  `androidx.wear.protolayout:protolayout-material3` 1.4.2. The second must be
  declared: this tile is built on `Material3TileService`, whose layout function takes a
  `MaterialScope` from `androidx.wear.protolayout.material3`, and the POM of tiles
  1.6.2 carries `protolayout-material3` at runtime scope only, out of the classpath of
  compilation (POM on Google Maven, 2026-12-25). `protolayout-material` is the
  Material 2 line, for the older `MaterialTileService`; not used here.
- `androidx.wear.watchface:watchface-complications-data-source` 1.3.0, the complication.

No third party beyond the AndroidX and JetBrains artifacts named here: the HTTP client
is `HttpsURLConnection`, a class of the Java library of the platform (enough for two
requests, or OkHttp if the implementer prefers; the daemon contract needs no more than
a GET and a POST).

The pairing is the pairing of the phone of today, the same one the Swift core speaks,
read from `packages/daemon/src/remote-access.ts` on this branch on 2026-12-25:

- `POST <base>/pair` with the JSON body `{"code": "123456", "name": "Pixel"}`, answered
  by `{"deviceToken": "tdv_...", "device": {"name": "Pixel"}}`. The code is shown on the
  Mac, six digits. The token always starts with `tdv_`: refuse a 200 that brings
  anything else.
- The code holds two minutes and works once, whoever sends the second request: after
  the phone has linked, a second POST with the same code reads 401. A code asked for
  again on the Mac replaces the one before it, so the watch pairs with a fresh code:
  once the phone is paired, ask a new code on the Mac for the watch.
- The answers of error the screens must handle: 401 `Unknown or expired code` (wrong,
  expired or already used), 429 `Too many attempts` (five wrong tries from one address
  during the life of a code), 400 `Invalid body`, 413 `Body too long`.
- The name is bounded before it is sent and reads the same after: the daemon cuts it to
  60 characters, folds runs of spaces, and calls one left empty `Phone`
  (`cleanDeviceName`). The Swift core bounds it the same way (`Pairing.boundedName`);
  the form does too.
- `GET <base>/api/glance` with the header `Authorization: Bearer tdv_...`, answered by
  the glance JSON: `generatedAt`, `running[]` (id, title, agent, projectName, since),
  `waiting`, `failed`, `last` (id, title, agent, state, at), `nextRun` (id, title, at).
  Read it leniently, as the Swift core does: a missing count reads zero, a missing list
  reads empty, a missing date reads null. The fixture in
  `apple/ThinnyPocketCore/Tests/Fixtures/glance.json` is a valid answer and can drive
  unit tests without a daemon.
- A 401 on a read that worked before means the owner revoked this device on the Mac:
  the token opens nothing any more. The application forgets its token and pairs again.

The token is a secret, and the rules of this lead about it are strict:

- It is never written to a log: not logcat, not the message of an exception, not an
  analytics event, not a crash report. A failed request is logged with its address and
  its status, never with its headers.
- The daemon also accepts the token as a query parameter (`?token=`, read the same way
  in `authenticate` of remote-access.ts, on the HTTP reads as on `/ws`). That form puts
  the token in addresses, in server logs and in histories: the application sends the
  `Authorization: Bearer` header and never the query form, on HTTP as on WebSocket.
- The file of DataStore that holds the ciphertext is marked out of backups
  (`android:dataExtractionRules` and `android:fullBackupContent`). The ciphertext is
  unreadable without the key of the Keystore, which does not travel, but the rule is
  written rather than implied.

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
returns the layout; the library asks compileSdk 35, and the project already sits at
37). The complication is a `ComplicationDataSourceService` from
`androidx.wear.watchface:watchface-complications-data-source`; it shows the counts
text, and taps open the application on the watch.

## What the platform refuses

- The address must be `https:`. Cleartext HTTP is blocked by default for applications
  targeting API 28 and later (network security configuration,
  developer.android.com/privacy-and-security/security-config, Last-Modified 2026-12-09),
  and no exception is written here: the daemon serves TLS from the certificate in its
  settings, and plain HTTP across a network is exactly what the pairing refuses on
  every platform. Accept an `http:` base only when its host is the loopback, and only
  in a development build: the case exists for a daemon run by hand on the same machine,
  and on a phone it never fires.
- A certificate the owner provides (self signed, or from a private authority) is not
  trusted by an application by default: since API 24, the user-installed CAs of the
  device are invisible to applications unless the application declares it (same page).
  Ship a network security config (`android:networkSecurityConfig` in the manifest)
  whose trust anchors are `system` and `user`. With `system` alone, a certificate from
  a public authority, like the one Tailscale writes, needs nothing more; either way the
  host of the address typed must be one of the names or addresses on the certificate.
  The owner installs a self-signed certificate once on the phone, as a CA certificate,
  through the settings of the device (the exact screen varies by maker). On the watch,
  no page read says Wear OS offers a screen that installs a CA: not verified here. The
  documented route that needs no screen is `debug-overrides`: the certificate bundled
  in `res/raw`, trusted only while `android:debuggable` is true (security config page,
  Last-Modified 2026-12-09), and this project ships debug builds only, so that is the
  route the watch takes; whether a CA can be installed on a watch at all stays under
  what was not tried. Without a trusted certificate, every read fails as an SSL error,
  which reads like an unreachable daemon: check the certificate first.
- The network of a watch passes by the phone (Bluetooth, through its tether) or by the
  watch's own Wi-Fi or LTE: on Bluetooth the traffic is "generally proxied through the
  phone", and when the phone is unavailable, Wi-Fi and cellular are used
  (developer.android.com/training/wearables/data/network-communication, Last-Modified
  2026-12-09, which also says not to use the Data Layer API to connect a Wear OS app to
  a network). Whether that proxy carries a watch to an address of the home network, or
  to the Tailscale of the phone, was not tried here. A Wear OS application that uses
  the network alone must be marked standalone
  (`<meta-data android:name="com.google.android.wearable.standalone"
  android:value="true"/>`, page of standalone apps, Last-Modified 2026-12-09), or the
  system assumes it needs the phone.
- Nothing ships through a store in this project: the APKs are installed with `adb`.
  Debug builds are signed by the debug key that the build generates.

## The commands of the first build

From the root of the Android project (scaffolded once, with a Gradle wrapper committed;
the wrapper downloads the Gradle distribution it names on first use). The Android CLI
scaffolds projects (`android create`, among its commands,
developer.android.com/tools/agents/android-cli, read 2026-12-25), or any Compose
template of the gallery serves; either way the wrapper must be committed.

```sh
"$JAVA_HOME/bin/java" -version      # 17, before anything (verify through JAVA_HOME, see above)
./gradlew --version                 # downloads the distribution, prints the JVM it uses
./gradlew assembleDebug             # the first real build: the slow one, several GB of caches
adb install -r app/build/outputs/apk/debug/app-debug.apk
./gradlew :app:installDebug         # the phone module, on the device attached
./gradlew :wear:installDebug        # the watch module, when a watch is attached
```

`assembleDebug` twice: the second one is fast. A bare task name runs in every
subproject that has it (Gradle manual, docs.gradle.org, version 9.9.4, read 2026-12-25),
so the module is chosen with its path, not with `-P`: `-P` sets a Gradle property and
selects nothing. `installDebug` on the phone module and on the wear module each need
their device attached (the watch through its own adb, or through the phone if the watch
is paired to it).

## The order of the work

1. Set the machine up (JDK 17, command line tools, licences) and build an empty project
   once, just to pay the first-build cost when it is cheap to pay.
2. The contract module: the glance JSON reader (lenient, tested against the fixture),
   the pairing request, the address rule (`https:` anywhere, `http:` loopback only, the
   same words as `Pairing.isAllowedBase` of the Swift core).
3. The phone application: pairing screen, encrypted store (Keystore key plus DataStore),
   glance screen. Verify against a real daemon over Tailscale or the LAN with the
   certificate installed, on any daemon built from main since pull request #40 merged
   (2026-12-25).
4. The Glance widget of the home screen, reading the same store, with a tap that opens
   the application.
5. The watch module: the glance as a list in Compose for Wear OS, pairing on its own.
6. The tile, then the complication.
7. Re-verify all of it after a daemon restart, and note in the README of the project
   what the certificate step was on each device.

## What was not tried here

No JDK, no SDK, no Gradle build, no compile of any Android or Wear OS code, and no run
on any device happened on this machine on 2026-12-25. The lead is written from the
documentation named above (each fact carries its page and its date) and from the
contract the daemon serves and the Swift core already tests. Beyond the versions,
these stayed open on 2026-12-25: whether Wear OS offers a screen that installs a CA
certificate, and whether the phone proxy of a Bluetooth watch reaches a home network
address; how the Android CLI accepts the licences; which of the platforms 37.0, 37.1
and 37.2 AGP takes for a compileSdk of 37; whether an emulator on this Mac could run
the widget, the tile and the complication; and what `installDebug` does with two
devices attached. Every version number here is a pointer, not a pin: check the current
one on the day the work starts.
