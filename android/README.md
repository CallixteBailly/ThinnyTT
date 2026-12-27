# Thinny Pocket: the Android client of ThinnyTT, for the phone and for the watch

This folder holds the pocket client of ThinnyTT for Android: a phone application that
carries the console in the pocket (the sessions of the Mac, the approvals, the scheduled
tasks, the assistant), and a standalone Wear OS application that reads the sessions and
answers an approval from the wrist. Three Gradle modules: `core` (the contract of the
daemon, an Android library), `app` (the phone) and `wear` (the watch). The sources of the
core are compiled into both applications.

The captures below were taken on emulators against the daemon of rehearsal
(`android/rehearsal/run.sh`, a real daemon on an empty base with neutral seeds only), in
French and in English, by day and by night: `../docs/screenshots/android/fr-day/`,
`en-day/`, `fr-night/`, `en-night/`, and `../docs/screenshots/android/wear/` for the
watch. The screens of the application before this program are in
`../docs/screenshots/android/before/`.

## What the phone application does

Four tabs, in French « Accueil », « Sessions », « Tâches », « Assistant »
(`../docs/screenshots/android/fr-day/01-home.png`):

- **Accueil** draws the glance of the daemon: the counts, the sessions at work, the last
  result, the next task, and the approvals that wait (« Ce qui attend votre décision »).
  A strip says how the link stands (live, connecting, every fifteen seconds, refused).
- **Sessions** lists the sessions of the Mac by state (all, running, waiting, ended) and
  live: a session that starts or ends on the Mac moves the list without a pull. A tap
  opens one page of session: the transcript whole (the order, the reasoning, the tool
  calls and their results, the answers), the cost, the last turn, and Stop, Retry, Resume,
  Archive, Delete. Under the transcript, the composer sends an order to the session; on a
  session that waits, the card of approval stands with Allow and Deny and an optional note
  for the Mac (`../docs/screenshots/android/fr-day/03-session.png`).
- **Tâches** lists the scheduled tasks with their rhythm, their next run and their
  switch; a page per task carries its facts and its last runs (delivered, skipped,
  failed), and « Exécuter maintenant » starts one
  (`../docs/screenshots/android/fr-day/05-tasks.png`, `06-task.png`).
- **Assistant** is the thread of the assistant Thinny: a question typed or spoken, the
  reply read aloud on a device that has a voice
  (`../docs/screenshots/android/fr-day/07-assistant.png`).

The **new order** page takes a project, an agent and the text, and opens the session it
started (`../docs/screenshots/android/fr-day/04-new-order.png`).

The approvals are answered from the phone in three ways: from the list and from the page
of the session, from the home card, and from the notification itself (its Allow and Deny
actions reach the daemon while the application stays closed; when the daemon cannot be
reached, the notification says so in words and stays).

The **settings** page (`../docs/screenshots/android/fr-day/08-settings.png`) holds the
name and the address of the device, the link, the notifications, the voice, the version,
and « Oublier ce démon », which erases the token and returns to the pairing:

- « **Surveiller en continu** » keeps the link open with the screen off, under a
  persistent notification (« Surveillance du démon », with a Stop watching action). The
  service is START_STICKY: when the system kills the process, the service comes back by
  itself. With the watch on, a session that ends or fails, an approval that waits and a
  scheduled task that fails each tell it in a notification of its channel, on or off the
  three switches of the page.
- The notifications ask the permission of Android once; until it is granted, the page
  says that the system does not let the application notify yet.

## The pairing and the surfaces

Each device pairs on its own with a fresh six digit code, and each pairing can be a
gesture: the console of the Mac shows a QR code and a link of pairing
(`thinnytt://pair?...`); opened on the phone, the link fills the address, the code and
the name of the device in one step. Typed by hand, the page asks the address of the
daemon, the six digits and a name, and says every refusal in words (a spent code, too
many attempts, an unreachable daemon, a certificate not trusted, an address refused).

The address must be `https:` anywhere, or `http:` on the loopback alone (`127.0.0.1`,
`localhost`, `::1`), which is checked before any connection is opened. A base that
carries a user and a password, a query or a fragment, or a port no socket could take, is
refused before any connection. The client follows no redirect.

The surfaces of Android (`../docs/screenshots/android/tile.png`):

- The **widget of the glance** on the home screen: the counts as a title, and from 80 dp
  high the first session at work and the last result. A tap opens the application.
- The **tile of the quick settings**: the name of the application and the counts of the
  last glance; paired and nothing read, its line stays empty until the first glance
  lands. A tap opens the application, and on a paired device it toggles the watch.
- Three **static shortcuts** in the launcher: new order, sessions, tasks. The dumpsys
  that proves them is kept at `../docs/screenshots/android/shortcuts.txt`.
- The **link of pairing** and the QR code on the Mac, above.

## The watch

The Wear OS application is standalone: it pairs by itself (its page asks the address,
the code and the name, typed on the round screen). Its home lists the approval that
waits before the sessions; a session opens with its messages and stops from the wrist;
an approval is allowed or denied whole inside the round screen. The captures are in
`../docs/screenshots/android/wear/`.

## The tests, in their layers

1. **The JVM suites** (no device needed), from `android/`:

   ```sh
   ./gradlew :core:testDebugUnitTest :app:testDebugUnitTest :wear:testDebugUnitTest
   ```

   - `core` (115 tests): the lenient types and the fixtures of the contract, the client of
     the daemon (method, path, body, the token in the header alone, every status told
     apart), the WebSocket link against a fake server (events in order, a drop reopened,
     a refused token), the address rule, the pairing link, the store of the token, the
     cipher AES-256-GCM, the dates in the zone of the device.
   - `app` (148 tests): the screens and the models of the phone on the JVM (Compose tests
     of the four tabs and their pages), the words of the schedule, the decisions of the
     notifications (what is posted, on which channel, when), the actions of an approval
     answered from the notification, the service of the watch and its restart, the
     content of the tile and of the widget.
   - `wear` (18 tests): the screens of the watch and the words of its states.

2. **The rehearsal** (the real applications on emulators against the real daemon), from
   the root of the repository:

   ```sh
   bash android/rehearsal/run.sh phone                          # the journey, 12 instrumented tests
   bash android/rehearsal/run.sh phone --captures --locale fr   # the walk of the captures alone
   bash android/rehearsal/run.sh phone --captures --locale fr --night
   bash android/rehearsal/run.sh wear                           # the watch, 7 instrumented tests
   bash android/rehearsal/run.sh apk                            # the two debug APKs in dist/android/
   ```

   The script starts the daemon of rehearsal, boots the emulator headless, opens the
   tunnels of `adb reverse`, runs the instrumented tests, pulls the captures into
   `docs/screenshots/android/` and stops everything. `--attached` uses an emulator that
   already runs and never stops it. On the phone the journey pairs by the link, reads the
   seeds, answers an approval from the phone (and while the daemon fails), starts a new
   order, stops the long session, runs a task now, talks to the assistant, hears that
   there is no voice, receives a notification with the screen off and taps it, forgets
   the daemon, and walks every screen for the captures; a render test draws the widget on
   the seeds. On the watch, seven tests pair, read, stop and answer, each proven test by
   test (see the limits below).

3. **The continuous integration** (`.github/workflows/ci.yml`): the job `android` runs
   the JVM suites, lint and the two builds on every pull request that touches the folder;
   the job `android-functional` boots an emulator of the runner and runs
   `android/rehearsal/run.sh phone --attached --locale fr` end to end. The watch is left
   out of it: its x86_64 image was not verified, so the rehearsal of the watch runs on
   the machine of the owner.

## The known limits

- The emulator has **no microphone and no voice**: the assistant answers typed, the
  words « This device has no speech recognizer » and « This device has no voice to read
  aloud » are drawn where the voice would be. A real phone carries the voice.
- The suite of the watch **proves each behaviour test by test but is not stable as a
  whole** on the image of today: the emulator of the watch returns to its face after
  about twenty-five seconds without an event, and a window the system replaces can leave
  the rule of the test asking a root that is gone while the pixels show the right screen.
  Each of the seven tests passes in at least one round; the application never showed a
  wrong screen. A real watch is the hand of the owner.
- A real phone and a real watch remain the hand of the owner: the stores of a real
  device, its network and its certificates were never run here.

## The toolchain

The build runs on this machine with two variables exported before every `./gradlew`
command:

```sh
export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
export ANDROID_HOME=/opt/homebrew/share/android-commandlinetools
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
```

Both were installed with Homebrew (`openjdk@21` and `android-commandlinetools`). The JDK
is not linked into `/Library/Java`, so `/usr/libexec/java_home` finds nothing: always
verify through `$JAVA_HOME/bin/java -version`. The wrapper is committed (Gradle 9.9.4,
its SHA-256 checked). The versions are pinned in `gradle/libs.versions.toml`, each
verified on Google Maven or Maven Central: AGP 9.5.3 (built-in Kotlin 2.2.10), the
Compose BOM 2026.09.00, Compose for Wear OS 1.7.2, tiles 1.6.2 with protolayout and
protolayout-material3 1.4.2, glance-appwidget 1.2.0,
watchface-complications-data-source 1.3.0, datastore-preferences 1.3.0.
`gradle.properties` sets `android.builder.sdkDownload=false`, so a build misses instead
of downloading SDK packages behind the back of the owner. `local.properties` is never
committed.

Both applications declare `targetSdk = 34`, the level of the image the rehearsal runs,
while `compileSdk` is 37, the level the Compose BOM asks for. From 35 on, Android
enforces edge to edge, and these screens do not pad the insets of the window yet: on a
newer device the application runs in the compatibility mode of its level, and the
warning `OldTargetApi` of lint stays until the insets are padded.

## Install the APKs

```sh
bash android/rehearsal/run.sh apk      # builds both, into dist/android/
adb install -r dist/android/thinnytt-phone-debug.apk     # the phone, attached by USB
adb install -r dist/android/thinnytt-watch-debug.apk     # the watch, through its own adb
```

Nothing ships through a store in this project: the debug builds are signed by the debug
key that the build generates, and the APKs are installed with `adb`. On the phone, open
the application and pair it with the link of the console (the QR code) or by typing the
address and a fresh code; the same on the watch, which keeps its own token.

## The certificate of the daemon on each device

The daemon serves HTTPS from the certificate named in its settings. The network security
config of both applications trusts the authorities of the system and those the user
installed, in every build, and nothing else. That is a decision, written in the config
itself with its cost: the daemon is often reached with a certificate signed by an
authority of the owner, and a build that trusted only the system would never reach it.
The cost: an authority installed on the device can read the traffic of this application
to the daemon, that is the token of the device. The warning `AcceptsUserCertificates` of
lint says the same, and stays. Without a trusted certificate, every read fails and the
application says so in words, on the page of pairing as on the home.

## Where the words live

The core carries the words of the counts in English and in French (`GlanceLanguage`),
chosen from the language of the device. The two applications carry their screens in
`values/strings.xml` and `values-fr/strings.xml`. The date of the next task follows the
locale and the zone of the device (`Moments` in the core).

## Where the secrets live

- The token of a device never sits in the clear: it is encrypted with AES-256-GCM under
  a key of 256 bits generated in the Android Keystore (`KeyGenParameterSpec`, no user
  authentication asked, so the widget, the tile and the services read it while the
  device is locked), and the ciphertext, the address of the daemon and the name of the
  device are kept in Jetpack DataStore
  (`datastore/thinnytt.pocket.tokens.preferences_pb`).
- That file of DataStore is excluded from the cloud backup, from the device transfer and
  from the pre-Android-12 backup by `app` and `wear` backup rules.
- The token is never written to a log, never put in a query parameter, and never carried
  in the message of an exception. It travels only in the header
  `Authorization: Bearer` of the calls the daemon answers.
- No token, no address and no key of the owner is written anywhere in this folder; the
  tests build their tokens at runtime, and none of them opens anything.
