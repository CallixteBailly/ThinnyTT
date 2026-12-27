# The full link between the Mac and the pocket: design

Owner's words (2026-12-27, about 01:00, a /goal): « JE veux que tu me fasse un PLAN Complète qui
permet de connecté complètement le desktop avec l'application ensuite que tu m'implémente tout je
veux des tests fonctionnels trouve moi une solution pour faire les tests je te laisse en autonomie
pour créer l'application il y a déjà des références de projet que je t'avais demandé que tu peux
utiliser ou cherches sur GitHub https://github.com/ccch1mneyyy/dsh-Go Utilises les
recommandations je te laisse en autonomie si tu veux créer des agents ou autres ». Every choice
below was taken in his place under that sentence and [[full-autonomy-on-thinnytt]].

## What this program delivers

Each line is a deliverable with its proof. A line is done only when its proof exists.

| # | Deliverable | Proof |
|---|---|---|
| L1 | One client of the daemon in the pocket core, for every call the application makes | JVM tests against a fake daemon: method, path, body, the token in the header alone, each status told apart |
| L2 | The types of the console read on the phone: sessions, transcript, approvals, tasks, projects, the assistant | The contract fixtures captured from the real daemon are decoded by the Kotlin decoders |
| L3 | A live link: the WebSocket of the daemon held by the phone, reconnected by itself | JVM tests against a fake socket server: events in order, a drop reopens, a refused token stops |
| L4 | The shell of the phone application: four tabs, pages that open whole and come back, a state that takes fakes | Compose tests on the JVM, then the instrumented tests on an emulator |
| L5 | The sessions of the Mac on the phone, by state, live | The same two layers |
| L6 | A session whole on the phone: transcript, reasoning, tool calls, cost, stop, retry, resume, archive, and an answer typed from the phone | The same two layers |
| L7 | A new order from the phone: project, agent, order | The same two layers |
| L8 | The approvals on the phone: allow or deny, in the list, on the page, and from a notification | The same two layers |
| L9 | The scheduled tasks on the phone: list, runs, run now, on and off | The same two layers |
| L10 | The assistant Thinny from the phone: its thread, an order typed or spoken, the reply read aloud | Compose tests with a fake voice; the refusals in words on an emulator that has no recognizer |
| L11 | The settings of the application: continuous watch, voice, notifications, forget this daemon | Compose tests |
| L12 | Notifications when the screen is off, by a service that holds the link | Tests of the decision logic, Robolectric reads what was posted, a real notification on the emulator |
| L13 | The surfaces of Android: the widget opens the session at work, a tile of the quick settings, three shortcuts, the link of pairing | Tests on the JVM, evidence on the emulator |
| L14 | The watch on Wear OS: the sessions, an approval allowed or denied from the wrist, a session read, a stop | Instrumented tests on a Wear OS emulator, the first run of the watch application |
| L15 | The daemon knows its devices: who holds a link, a message sent to one device, a run of a task told on the link, the link of pairing | Tests of the daemon |
| L16 | The console of the Mac: a QR code and a link to pair in one gesture, a device shown live, a test message | Tests of the interface, the QR read back by an independent decoder |
| L17 | The solution of tests: the contract between two languages, the screens on the JVM, the real application on real systems against the real daemon, and the same in the continuous integration | This spec, part 7, and the plans that apply it |
| L18 | Captures before and after, in French and in English, by day and by night, shown in the chat and on a sheet | `docs/screenshots/android/` and the sheet |

## Non-goals

- Running the daemon on a phone: dsh-Go does it; ThinnyTT reaches a daemon hosted on the Mac.
- Writing the settings of the daemon from a phone: the second ear refuses them, and nothing here
  changes that rule.
- The iOS and watchOS client: it waits for Xcode, which asks for the Apple ID of the owner.
- Firebase Cloud Messaging: it would send the events of his sessions through a third party. The
  notifications of a native Android application travel on the link of the daemon itself.
- The connector settings, the keys, the Computer Use permissions: they stay on the Mac, as today.

## What exists on 2026-12-27

- The second ear of the daemon (`packages/daemon/src/remote-access.ts`) already forwards to the
  first ear almost the whole API of a paired phone: orders, sessions, approvals, the assistant,
  the tasks, the usage, the screen of the Mac; and it pipes the WebSocket `/ws`. Only the secrets
  and the settings that could loosen the rules stay on the Mac (`isRemotePathAllowed`, line 49).
- The Android client (`android/`, pull request #47) reads the glance alone: three screens
  (pairing, glance, and the widget), about 3,700 lines of Kotlin, tested on the JVM and run on one
  emulator. The watch application was compiled and packaged, never run.
- The web console has a layout under 640 px (pull request #42) with three tabs; it is the model of
  the native screens.
- The push messages of the daemon (pull request #44) go to a browser by Web Push. A native
  application receives none.
- Three gaps were measured in the daemon, closed by L15: the first ear ignores the header of a
  device on `/ws`, so it cannot tell which phone listens; no event tells the end of a run of a
  task, only the Web Push learns of a failure; the overview of the second ear gives addresses but
  no single link to pair.

## Ideas taken from dsh-Go, and what was left

dsh-Go is a Flutter client of DeepSeek Harness, AGPL-3.0 for the application. Nothing of its code
is taken. Its ideas about the link between a phone and a computer are ported by hand:

| Its idea | Here |
|---|---|
| « scan the QR code from your phone to pair over LAN » | The console shows a QR code and a link; the application opens `thinnytt://pair?base=...&code=...` with the address and the code already filled (L16, L13) |
| A Quick Settings tile | A tile that says the counts, starts or stops the watch, and opens the application (L13) |
| Launcher shortcuts | Three static shortcuts: new order, sessions, tasks (L13) |
| Notifications only while the application runs (its limit) | A service holds the link and notifies with the screen off (L12) |
| No watch at all | The Wear OS application reads the sessions and decides the approvals (L14) |
| Telemetry on by default (its limit) | Nothing leaves the phone but the calls to the daemon |

## Part 1: the daemon (L15)

**1.1 The device on the link.** The second ear opens its upstream WebSocket with
`/ws?token=<daemon>&device=<id of the phone>`. The first ear keeps that id on the socket
(`WsClientData.deviceId`). The overview of the second ear answers, for each device,
`connected: true` while a socket of that device is open.

**1.2 A message to one device.** `POST /api/remote/devices/:id/notify` with `{ title, body }`
(Mac alone, the second ear refuses `/api/remote/` to a phone) sends
`{ type: "notify", payload: { title, body, at } }` on every socket of that device and answers
`{ sent: <count> }`. It is the test of the notifications of a native application, and nothing
else sends it.

**1.3 The link of pairing.** The overview answers `pairingLink`: `thinnytt://pair?base=<base>&code=<code>`
while a code waits, null otherwise. The base is the first address of the overview without its
`/pair`. One spelling, written once, read by the QR code and by the button that copies it.

**1.4 The runs of a task on the link.** A new event `schedule.run_recorded` carries the
`ScheduleRun` the scheduler just wrote (delivered, skipped or failed). The push of a failure keeps
its own way; the native application decides a notification on this event.

**1.5 Nothing else changes in the rules.** No route is opened to a phone. The three routes a
phone lacks to read the approvals and the thread of the assistant do not exist for the Mac either:
both arrive in the snapshot of the socket and in its events, and the application reads them there.

## Part 2: the core in Kotlin (L1, L2, L3)

The core stays a library of plain Kotlin on the JDK for everything but the store: its unit tests
run without a device.

**2.1 `DaemonClient`** (`android/core/src/main/java/com/thinnytt/pocket/core/DaemonClient.kt`).
One door for every call: `call(method, path, body)` sends the token in the `Authorization` header
and nowhere else, checks the rule of the address before any connection, and maps every failure to
a `DaemonError`: the seven cases of `GlanceError` plus `Rejected(status, reason)` (a 4xx with the
words of the daemon) and `Failed(status, reason)` (a 5xx). The typed calls:

```kotlin
class DaemonClient(val base: String, private val tokenStore: TokenStore,
                   private val transport: HttpTransport = HttpURLConnectionTransport()) {
  suspend fun call(method: String, path: String, body: Any? = null): DaemonAnswer
  suspend fun glance(): Glance
  suspend fun sessions(activeOnly: Boolean = false): List<SessionSummary>
  suspend fun session(id: String): SessionDetail
  suspend fun createSession(order: NewOrder): SessionSummary
  suspend fun sendMessage(sessionId: String, prompt: String): SessionSummary
  suspend fun retry(sessionId: String): SessionSummary
  suspend fun cancel(sessionId: String): SessionSummary
  suspend fun reopen(sessionId: String): SessionSummary
  suspend fun archive(sessionId: String): SessionSummary
  suspend fun deleteSession(sessionId: String)
  suspend fun resolveApproval(approvalId: String, decision: ApprovalDecision, note: String? = null): Approval
  suspend fun schedules(): List<Schedule>
  suspend fun setScheduleEnabled(scheduleId: String, enabled: Boolean): Schedule
  suspend fun runSchedule(scheduleId: String): ScheduleRun
  suspend fun scheduleRuns(scheduleId: String): List<ScheduleRun>
  suspend fun projects(): List<Project>
  suspend fun sendAssistantMessage(text: String): AssistantReply
}
```

`GlanceClient` becomes a front of `DaemonClient.glance()` and keeps its errors, so the fifty
tests of the glance run through the new client.

**2.2 The types** (`Types.kt`): `SessionSummary`, `ChatMessage`, `Approval`, `SessionDetail`,
`Usage`, `Schedule`, `ScheduleRun`, `Project`, `AssistantMessage`, `AssistantAction`,
`AssistantReply`, `NewOrder`, `ApprovalDecision`. Every decoder is lenient, as `Glance` is: a
missing field reads its empty value, never a crash. The subagents are hidden by default, as the
console hides them.

**2.3 `DaemonLink`** (`DaemonLink.kt`). The WebSocket `/ws` of the daemon, on OkHttp 4.12.0 (the
one library the core takes, for the socket alone; HTTP keeps `HttpURLConnection`, proven on the
emulator). It reconnects by itself: one second, then times 1.6 at each failure, eight seconds at
most, as the console does. A 401 at the upgrade means the token is dead: the link says `Refused`
and stops. Every frame is decoded into a `DaemonEvent` (snapshot, session updated, deleted,
message, stream delta, approval created or resolved, schedule updated, deleted, run recorded,
project updated, deleted, assistant message, reply delta, speak, notify); a frame of another type
reads `Other(type)` and is never a failure.

## Part 3: the phone application (L4 to L11)

**3.1 The screens.** Four tabs at the foot: Home (the glance), Sessions, Tasks, Assistant. A page
opens whole over the tabs and comes back by the arrow of the system and by its own arrow: a
session, a new order, a task, the settings. No library of navigation: a stack of screens in the
state, as the sealed `Screen` of today.

**3.2 The state** (`PocketState`) takes its pieces from outside: the store of the token, the
transport, the factory of the link, the voice in and out, the preferences. The application of the
device gives the real ones; a test gives fakes and runs a whole flow on the JVM. Three models
hold the data and answer the events of the link: `SessionsModel` (sessions, approvals, the open
session and its stream), `TasksModel`, `AssistantModel`.

**3.3 Where the data comes from.** On open, on resume and every fifteen seconds while the link is
down, the models read the routes (`/api/sessions`, `/api/schedules`, `/api/projects`,
`/api/sessions/:id`). While the link is up, its events bring every change without a read: the
snapshot replaces the lists, then each event upserts or removes one row. The transcript of a
session at work follows `session.message` and `session.stream_delta` as the console does: text
and reasoning in two buffers, emptied by `done` or `reset`.

**3.4 What stays on the phone.** The preferences of the application (the continuous watch, the
replies read aloud) live in `SharedPreferences`, never in DataStore with the token. No transcript
is cached on disk: closing the application forgets it.

**3.5 The voice.** The microphone goes through `SpeechRecognizer` and the replies through
`TextToSpeech` of Android, behind two interfaces, so a test gives fakes. An order spoken on the
phone is sent to the assistant with `source: "text"`: the Mac does not read it aloud, the phone
does. A device without a recognizer or without a voice says so in words, never a crash.

## Part 4: notifications and the watch service (L12)

`PocketLinkService` is a foreground service of type `specialUse` (a link kept open to the
computer of the owner, declared in words in the manifest), started from the settings by
« Surveiller en continu ». It keeps the process alive and shows one notification of low priority
that says it watches. The link itself lives in `PocketState`, shared by the activity and the
service; the service only keeps it open with the screen off. Off by default.

`Notifier` is pure: it reads the events and the statuses seen before, and answers the notifications
to post, with their key of dedupe (`sessionId|kind`, as the service worker of the console does).
Three kinds: a turn that ends (completed or error), an approval that waits (with the actions
Allow and Deny that call the daemon directly), a run of a task that fails. The first snapshot
after a connection notifies nothing. While the application is in front, nothing is notified.

Channels: `sessions`, `approvals`, `tasks`, `link`. `POST_NOTIFICATIONS` is asked when the owner
turns the watch or the notifications on (Android 13 and later).

## Part 5: the surfaces of Android (L13, L16)

- The widget: a tap opens the application on the first session at work, or on the home.
- The tile of the quick settings: the counts as subtitle, active while the watch runs; a tap
  starts or stops the watch, and opens the pairing when the phone is not paired.
- Three static shortcuts: new order, sessions, tasks.
- `thinnytt://pair?base=&code=&name=` fills the pairing and pairs; a base or a code refused by the
  rules of `Pairing` is said in words on the screen of pairing.
- The console of the Mac: the group « Depuis le téléphone » shows the QR code while a code waits,
  a button that copies the link, a dot « en direct » on a device that holds a link, and a button
  that sends a test message to that device. The QR code is drawn by `qrcode-generator` (MIT, no
  dependency of its own), loaded only when a code is shown.

## Part 6: the watch (L14)

The application of Wear OS pairs on its own, as today. Its home lists the sessions at work and the
approvals that wait; a session opens as a list of its last messages with Stop; an approval opens
with Allow and Deny, two taps from the wrist. The tile says the counts and opens the approvals
when one waits. The complication is unchanged. Everything is proven on a Wear OS 5 emulator (API
34), an image the SDK manager offers for arm64: the first run of the watch application.

## Security rules kept, and added

- The token of a device travels in the `Authorization` header alone: never a query parameter, a
  log line, a notification or the message of an exception. The link of pairing carries the code
  of two minutes, one use, and the address: nothing that outlives the pairing.
- The rule of the address is checked before any connection, by the HTTP calls and by the link.
- A notification shows a title and one line, never a transcript, never the text of a tool. On a
  locked screen, Android hides the text of the notifications by default.
- A device revoked is forgotten at its next read or its next link, as today.
- The manifest adds `POST_NOTIFICATIONS`, `RECORD_AUDIO`, `FOREGROUND_SERVICE`,
  `FOREGROUND_SERVICE_SPECIAL_USE`. Nothing else.

## 7. Testing: the solution

Five layers, each cheap enough to run at every change, and one rehearsal.

**7.1 The contract between two languages.** `packages/daemon/tests/pocket-contract.test.ts` drives
a daemon on an empty base with quiet agents through the second ear of a paired phone and reads the
routes the application uses. Their answers are kept as specimens in
`android/core/src/test/resources/daemon/` (neutral data only). The same test compares the shape of
each real answer with its specimen: every key of the specimen exists in the answer with the same
JSON type; a key the daemon adds is free, a key it drops or retypes fails. The Kotlin tests decode
the same files with the real decoders. A change of the contract is thus seen on both sides.

**7.2 The core on the JVM.** The client and the decoders against a fake daemon written with the
`HttpServer` of the JDK; the link against MockWebServer, which speaks the WebSocket.

**7.3 The screens on the JVM.** Robolectric drives the real screens of Compose with the real
state, the real client and the real decoders, against a fake daemon in the same process and a fake
link. Each flow of the application is a test: pair, read the sessions, open one, answer, allow,
deny, run a task, talk to the assistant, forget the daemon. No emulator, about a minute.

**7.4 The real application on a real system.** The instrumented tests (`connectedDebugAndroidTest`)
run the built application on an emulator of Android 14 against the real daemon, on the loopback
of the machine through `adb reverse`. The daemon of rehearsal (`android/rehearsal/daemon.ts`)
starts from the sources with quiet agents that follow a scenario, seeds neutral sessions, and
serves a small control door that gives a fresh code of pairing to the test. The script
`android/rehearsal/run.sh` boots the emulator headless, starts the daemon, opens the tunnels, runs
the tests, pulls the captures and stops everything. The watch runs the same on an emulator of
Wear OS 5.

**7.5 The daemon and the console.** The tests of the daemon prove the device on the link, the
message to one device, the event of a run, the link of pairing; the tests of the console prove the
group of the phone, and the QR code is read back by `jsqr`, a decoder independent of the encoder.

**7.6 The continuous integration.** The job `android` of the workflow runs the three first layers
on Linux at each change of `android/`. A job `android-functional` boots an emulator on the runner
of GitHub and runs the fourth.

## Rulings taken in the owner's place

1. OkHttp for the socket alone, no library for HTTP: the transport of today is proven on the
   emulator for the errors that matter (a certificate not trusted, a redirect). Wrong if he wants
   one stack: the change is one class.
2. Robolectric for the screens on the JVM: the emulator costs minutes, the JVM seconds. Wrong if
   Robolectric refuses the tools of this machine: then the instrumented tests alone carry the
   screens, and the README says so.
3. No picker of model in a new order from the phone: project, agent, order. Wrong if he chooses a
   model per order from his phone: it is one list more in the same screen.
4. The watch service is of type `specialUse`, the honest type for an application installed by
   adb. Wrong if he publishes on a store: the type is declared again there.
5. The replies of the assistant are read on the phone by the voice of Android, never on the Mac:
   an order typed or spoken on the phone must not make the Mac speak. Wrong if he wants the Mac to
   answer aloud whatever the device that asked.
6. No Firebase: the notifications travel on the link of the daemon. Wrong if his phone kills a
   foreground service of an application installed by adb: the notification of the watch is then
   the price, and the tile restarts it.
7. Each plan lands on its own branch and its own pull request, merged into `main` as soon as its
   suites are green.

## Order of the plans

| Plan | Branch | What it brings |
|---|---|---|
| `2026-12-27-link-1-daemon.md` | `feat/link-daemon` | Part 1 and the console (L15, L16), the contract fixtures (7.1) |
| `2026-12-27-link-2-core.md` | `feat/link-core` | Part 2 (L1, L2, L3) |
| `2026-12-27-link-3-shell.md` | `feat/link-shell` | The shell and its tests on the JVM (L4, L11, 7.3) |
| `2026-12-27-link-4-sessions.md` | `feat/link-sessions` | L5, L6, L7, L8 |
| `2026-12-27-link-5-tasks-assistant.md` | `feat/link-tasks-assistant` | L9, L10 |
| `2026-12-27-link-6-notify.md` | `feat/link-notify` | L12, L13 |
| `2026-12-27-link-7-wear.md` | `feat/link-wear` | L14 |
| `2026-12-27-link-8-rehearsal.md` | `feat/link-rehearsal` | 7.4, 7.6, L18, the READMEs |

The plans 1 and 2 run together (they touch no common file); 3 follows 2; 4 and 5 follow 3; 6
follows 4; 7 follows 2; 8 closes the program.

## Deployment

The daemon in service is rebuilt and relaunched once the plans are merged, when no session run by
the daemon is at work, with the rehearsal on a copy of the base that the notes of the earlier
rounds describe. The application on a real phone is his hand: the APK of debug is built, and the
README says how to install it.

## Appendix A: the routes the phone uses

| Call | Route | Answer |
|---|---|---|
| The glance | `GET /api/glance` | `GlancePayload` |
| The sessions | `GET /api/sessions` | `{ sessions: SessionRecord[] }` |
| One session | `GET /api/sessions/:id` | `{ session, messages, subagents, parent, usage, ... }` |
| A new session | `POST /api/sessions` `{ projectId, agentType, title, prompt }` | 201 `{ session }` |
| An answer | `POST /api/sessions/:id/messages` `{ prompt }` | 202 `{ session }`; 409 while a turn runs |
| Retry | `POST /api/sessions/:id/retry` | 202 or 200 `{ session }` |
| Stop | `POST /api/sessions/:id/cancel` | `{ session }` |
| Resume | `POST /api/sessions/:id/reopen` | `{ session }` |
| Archive | `POST /api/sessions/:id/archive` | `{ session }` |
| Delete | `DELETE /api/sessions/:id` | `{ ok, id }`; 409 while it runs |
| An approval | `POST /api/approvals/:id/resolve` `{ decision: "allow" or "deny", note? }` | `{ approval }` |
| The tasks | `GET /api/schedules` | `{ schedules: ScheduleRecord[] }` |
| On or off | `POST /api/schedules/:id/enabled` `{ enabled }` (added on 2026-12-27: `HttpURLConnection` speaks no `PATCH`; the console keeps `PATCH /api/schedules/:id`) | `{ schedule }` |
| Run now | `POST /api/schedules/:id/run` | `{ run }` |
| The runs | `GET /api/schedules/:id/runs` | `{ runs: ScheduleRun[] }` |
| The projects | `GET /api/projects` | `{ projects: ProjectRecord[] }` |
| The assistant | `POST /api/assistant/message` `{ text, source: "text" }` | `{ speakId, messageId, replyText, speechText, ... }` |
| The link | `GET /ws` with the header | `{ type, payload }` frames; a `snapshot` first |

The approvals and the thread of the assistant have no route to read them: the snapshot of the
link carries `approvals` and `assistantMessages`, and the events `approval.created`,
`approval.resolved` and `assistant.message` carry each change.

## Appendix B: the words of the application

The application speaks the formal imperative of its first version (« Ouvrez l'application »,
« Appairez de nouveau »). No emoji, no tiret cadratin, no gradient. The complete table of the new
strings, English and French, is in the plan of the shell (`link-3`), and each plan after it adds
its own; the French is written in the plans, never left to a library of translation.
