# Portable and pocket: design

Owner's words (2026-12-25, after the assessment of the same day): « Comment a faire tout les
implementations utilise plusieurs agents s'il faut et les skills nécessaire et les recommandations
je te laisse choisir en autonomie ». Every choice below was taken in his place under that sentence.

## What this program delivers

Each line is a deliverable with its proof. A line is done only when its proof exists.

| # | Deliverable | Proof |
|---|---|---|
| D1 | One preparation of the order in the orchestrator | A test proves the preview equals the prompt sent |
| D2 | One way to the model: the assistant goes through `llm-client.ts` | No raw fetch to a provider in `assistant.ts`, one table of endpoints, a failure told apart from an empty answer |
| D3 | Settings normalized once | One function in `packages/shared`, called by the read, the write and the route |
| D4 | The daemon runs its commands on a machine without `zsh` | A shell chosen per machine, `zsh` in the container, a Linux build proven by a CI |
| D5 | A continuous integration | A workflow that typechecks, tests and builds the Linux archive on every push and pull request |
| D6 | HTTPS on the second ear | The phone ear serves TLS from a certificate given in the settings |
| D7 | A glance of the state for a widget or a watch | `GET /api/glance`, one small read, allowed to a paired phone |
| D8 | A phone layout | Three tabs at the foot on a narrow screen; captures before and after at 390 by 844 |
| D9 | Push notifications on a phone | A service worker, subscriptions kept by the daemon, a message on a turn that ends, waits or fails |
| D10 | A widget on the Mac | A WidgetKit extension built with the Command Line Tools alone, in the bundle of the app |
| D11 | The widget of the iPhone and the complication of the Apple Watch, ready to build | An Xcode project generated without Xcode, its core compiled and tested on the Mac |
| D12 | The same for Android and Wear OS | Built only if the machine can bear a Gradle build; otherwise written as a lead with its steps |

## Non-goals

- Running the daemon on a phone. dsh-Go does it; ThinnyTT reaches a daemon hosted elsewhere.
- Windows. The blockers are named in the assessment of the day; nothing here removes them.
- An adapter of DeepSeek Harness. A lead, not a deliverable of this program.

## Part A: three retouches of the architecture

Nothing changes for the owner: same prompts, same answers, same settings. The retouches move code
so that one behavior is read and tested in one place.

**A1, one preparation of the order.** `previewOrder`, `prepareOrder` and `sendMessageToSession`
each gather the inputs of `buildOrder` by hand today, and two of them already differ on
`taskRecap`. One step prepares the order (the brief, the skills, the model) and the three call it.
The preview of an order and the order sent are built from the same preparation.

**A2, one way to the model.** `assistant.ts` (the module of the assistant, named since
2026-12-25) keeps a table of provider endpoints of its own and three
raw requests to the Anthropic format, beside a deep `llm-client.ts` that already speaks the three
formats. The assistant uses that client and that table alone. `askModel` no longer swallows its
errors: a model that refuses and a model that cannot be reached are told apart by its callers.

**A3, settings normalized once.** The settings are normalized by a list of 57 lines when they are
read and by a list of 94 lines when they are written, and checked again in the route. One pure
function in `packages/shared` holds the defaults and the coercions; the read, the write and the
route call it. This is the first slice of the split of `db.ts`, in the style of `automation-db.ts`.

## Part B: portability and continuous integration

**B1, a shell per machine.** Two executors launch `/bin/zsh -fc` and break on a machine without
`zsh` (the container shipped today). One helper chooses the shell: the one named by
`THINNY_SHELL` when it exists, else `zsh`, else `bash`, else `sh`, with the flags that fit each
shell: `-fc` for zsh alone (there `-f` only skips its files of start and the joker stays on),
plain `-c` for every other shell, since under bash `-f` would mean noglob and turn the joker
off, and the policy of the commands of the built-in agent counts on the joker expanding. A
command keeps its joker on under every shell (corrected on 2026-12-25 after the first run of
the continuous integration on Linux). Agents are found with `Bun.which` instead of the
`which` command.
The container installs `zsh`, `git` and the certificates of the authorities (without them no
request reaches a provider over HTTPS). The isolated browser looks for the browsers of Linux too.

**B2, a continuous integration.** One workflow, two jobs. `linux` runs on every push and every
pull request: install, typecheck, the three suites, the Linux archive built and kept as an
artifact. `macos` runs on demand and on a pull request that touches `macos/` or a native test
(it costs ten minutes of quota per minute): typecheck, the suites, `build:app`, `test:e2e`. The
repository is private and its quota is the owner's: the Mac job stays rare on purpose.

## Part C: the pocket

**C1, HTTPS on the second ear.** Two settings, `remoteAccessTlsCert` and `remoteAccessTlsKey`,
name the files of a certificate and its key (what `tailscale cert` writes, or any pair). Both set:
the second ear serves TLS and the addresses shown to the owner start with `https://`. Either
empty: plain HTTP, as today. The first ear does not change: it stays on the loopback. The
certificate is read when the ear starts. The reason: the microphone of a browser, the push and
the native clients of Apple refuse a plain address.

**C2, the glance.** `GET /api/glance` answers what a glance needs and nothing more: the sessions
at work (id, title, agent, since), how many wait for the owner, how many failed, the last result
(title, state, at), the next planned run. It reads records, never a transcript, and a paired
phone may call it.

**C3, the phone layout.** Under 640 px of width the console becomes a phone app of its own: a
short header with the state dots, a body that scrolls, three tabs at the foot: Assistant,
Sessions, Tasks. A session opens as a whole page with a way back. The sidebar is gone. The safe
areas of a notched phone are kept. The rules of design of the owner hold there as everywhere
(opaque surfaces, neutral borders, spacing of the scale, no animation above 200 ms, no emoji).
The desktop console does not change.

**C4, push notifications.** The daemon holds the keys of VAPID and the subscriptions of the
paired phones (table `push_subscriptions`). A phone subscribes from its layout: a service worker
(`/sw.js`) receives the push and shows a notification; a click opens the session. The daemon
sends on three events: a turn that ends, a session that waits for the owner, a scheduled task
that fails. The payload is encrypted as RFC 8291 asks and signed as RFC 8292 asks, with the
WebCrypto of Bun and no library. An endpoint that answers 404 or 410 is forgotten. The daemon
posts only to a public address over HTTPS: an endpoint of a private or reserved network is
refused before any request (the rule of the security hook, and a door a paired phone must not
have). The service worker is registered by the phone layout alone: the app of the Mac keeps none.
Push is off until the owner turns it on, and offered only on a secure page.

## Part D: widgets and watch

**D10, the widget of the Mac.** A WidgetKit extension in the bundle of the app (macOS 14 and
later, interactive on the desktop), built with the Command Line Tools alone as the rest of the
shell. It shows the glance: sessions at work, waiting, failed, and a button that opens the
console on the session. The daemon writes the glance into the container of the extension (the
extension is sandboxed and reads nothing else); the shell asks WidgetKit to reload when a session
changes. A spike proves first that an extension built this way, signed as the app is, is accepted
by the system; if it is not, the lead is written with what blocked it and nothing half-working
stays in the bundle.

**D11, the project for the iPhone and the Apple Watch.** An Xcode project written without Xcode
(`xcodegen` writes a project from a description), one widget extension whose families cover the
home screen of the iPhone and the complications of the watch, and a small application that links
a phone to the daemon and keeps its token in the Keychain. The core (the glance read from the
daemon, its decoding) is a Swift package compiled and tested on the Mac today; its views wait for
Xcode, which the owner alone can install (it asks for his Apple ID). The project is delivered
with the steps that remain once Xcode is there.

**D12, Android and Wear OS.** The same glance in a widget of the home screen (Jetpack Glance) and
in a tile of Wear OS, linked to a small application that holds the token. It needs a JDK and the
Android SDK on this machine and a Gradle build of several gigabytes of memory: it is started only
when the machine has room, and otherwise delivered as a lead with its steps.

## Rulings taken in the owner's place

1. HTTPS comes from two settings and a certificate the owner provides; no certificate is made by
   the daemon. Wrong if he wanted it to work with no step: it costs him one `tailscale cert`.
2. Push goes through the WebCrypto of Bun, with no library: the daemon keeps its one dependency.
   Wrong if a corner of the protocol is subtle: the tests of the protocol with a known answer and
   one real subscription decide.
3. The phone layout starts under 640 px of width, paired or not. Wrong if he wants the desktop
   console on a narrow window of his Mac: the limit is one constant.
4. The Mac widget is tried before the project of the iPhone, because it is the only widget the
   owner can use today. Wrong if the system refuses an extension built without Xcode: the spike
   costs an hour and nothing stays.
5. Android waits for room on the machine. Wrong if his phone is an Android: the lead says what to
   run.
6. Each part lands on its own branch and its own pull request, merged into `main` as soon as its
   suite is green, so that a cut of quota leaves finished work on GitHub and not on his Mac.

## Testing

Every task brings its regression under the `tests/` of its workspace, in the style of the files
beside. The suites of the three packages stay green on macOS and become green on Linux. The
protocol of push is checked against a message encrypted by a code written apart from the one that
decrypts it. The phone layout is proven by captures at 390 by 844 on a daemon of rehearsal with
data of demonstration, before and after, shown to the owner in the chat and on a sheet. The
widget of the Mac is proven by its registration in the system and by the daemon writing its
container.

## Deployment

The bundle of the app is rebuilt and relaunched once the parts are merged, when no session run by
the daemon is at work, with the rehearsal on a copy of the base that the notes of the earlier
rounds describe.
