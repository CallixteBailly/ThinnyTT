# Plan 4: The sessions of the Mac on the phone

**Branch:** `feat/link-sessions`
**Worktree:** `/Users/anthonybailly/Projects/.sdd-work/wt-link-sessions` (from `origin/main`, after plan 3 is merged)
**Depends on:** plan 3 (`PocketState`, `PocketDeps`, `Notifier`, `DaemonAccess`, `PocketIcons`, `PhoneTest`)
**Tech Stack:** Kotlin, Compose Material 3, Robolectric, `kotlinx-coroutines-test`

> Corrections written on 2026-12-27, after the execution and the final review (merged by PR #62,
> `c5fe08c`). The code on `main` is the truth; the listing below stays as it was written.
> - The scope of the state runs on one lane (`Dispatchers.IO.limitedParallelism(1)`, given by
>   `PocketDeps.device()`): every model takes that scope as a constructor parameter and opens
>   none of its own; there is no `Mutex` around a write.
> - An event of a link that is no longer the link at work is dropped inside the coroutine its
>   handler launches (the handler captures the link at arrival).
> - The cards of approval are keyed on `approval.id`: two approvals of the same tool no longer
>   share a key.
> - `SessionsErrorLine` stands on the list, the page of a session, the home and the page of a new
>   order, eight lines at most; `archive` and `delete` answer a Boolean and the page stays on a
>   failure.
> - On the page of a session, the field of a new order empties only when the daemon took the
>   order; on a failure the text stays under the words of the error.
> - The specimens of the contract give a distinct placeholder to every distinct identifier of one
>   document (`<id>`, `<id-2>`, ...), so the rows of the telephone are keyed on real identities.
> - `PhoneTest` gained `closingState` (closes a state in `finally`), `settlePool`, `HeldTransport`
>   and two `awaitCalls`; its builders take the transport; every test that lets a paired state
>   read plans the answers of `/api/glance` and `/api/sessions` before it closes its state.
> - Two residuals left for the final audit: a stale answer of `GET /api/sessions` can replace the
>   list after a newer event; `create()` carries no stamp into its follow-up `open`.

## Goal

The sessions of the Mac on the phone, by state, live (L5); a session whole: transcript,
reasoning, tool calls, cost, stop, retry, resume, archive, and an answer typed from the phone
(L6); a new order from the phone: project, agent, order (L7); the approvals: allow or deny in
the list, on the page, and on the home (L8, the notification comes with plan 6).

## Architecture

- `SessionsModel` holds the lists and answers the events of the link. It takes `DaemonAccess`,
  `Notifier` and the words of the errors, so a test drives it with a scripted transport, a
  scripted link and a recording notifier.
- The list of sessions comes from `GET /api/sessions` (the main sessions, without their
  subagents) and from the snapshot of the link. The transcript of a session is read whole when
  its page opens; while the link is up, `session.message` and `session.stream_delta` extend it
  without a read, text and reasoning in two buffers.
- The approvals come from the snapshot and its events: there is no route that lists them.
- A notification is decided on an event, never on a read: the first snapshot after a
  connection notifies nothing.

## Global Constraints

The constraints of plan 3, whole: English in code and tests, the words in two languages under
the formal imperative, no em dash, no emoji, no gradient, neutral borders, 200 ms at most,
the spacing scale, the own vectors, the token in the `Authorization` header alone, the rule of
the address before any connection, no credential literal, the neutral names of the specimens,
nothing written on disk, two spaces.

And here:
- A notification carries a title and one line: never a transcript, never the text of a tool.
- No transcript is cached on disk.
- A click that destroys (delete) asks first; a click that spends (retry, a new order) does not
  ask: the owner pressed it on purpose.
- A turn that runs: the order typed waits. The daemon answers 409 to a second message; the
  application never sends one (the control is disabled and says why).

---

### Task 1: The model of the sessions, the approvals and the stream

**Files:**
- Create: `android/app/src/main/java/com/thinnytt/pocket/app/SessionsModel.kt`
- Modify: `android/app/src/main/java/com/thinnytt/pocket/app/PocketState.kt` (`val sessions: SessionsModel`, the events handed to it, `refresh()` reads the list, `clear()` on unpair and on a refusal)
- Test: `android/app/src/test/java/com/thinnytt/pocket/app/SessionsModelTest.kt`, `RecordingNotifier.kt` (the fake of the tests)

**Interface:**

```kotlin
/** The text and the reasoning a session at work streams, until done or reset. */
data class LiveText(val text: String = "", val thinking: String = "")

/** The sessions of the Mac: the lists, the approvals that wait, the sessions read whole with their stream. */
class SessionsModel(
  private val access: DaemonAccess,
  private val notifier: Notifier,
  /** The words of an error of the daemon, as the state writes them. */
  private val words: (DaemonError) -> String,
) {
  /** The main sessions, without their subagents, in the order of the daemon. */
  var sessions: List<SessionSummary> by mutableStateOf(emptyList()); private set
  /** The approvals that wait for the owner, the oldest first. */
  var approvals: List<Approval> by mutableStateOf(emptyList()); private set
  /** What was read whole, by identifier. Nothing is written on disk. */
  val details: SnapshotStateMap<String, SessionDetail> = mutableStateMapOf()
  /** The stream of the sessions at work, by identifier. */
  val live: SnapshotStateMap<String, LiveText> = mutableStateMapOf()
  /** The identifiers whose action is in flight: a second tap does nothing. */
  val busy: SnapshotStateSet<String> = mutableStateSetOf()
  var error: String? by mutableStateOf(null); private set
  var showClosed: Boolean by mutableStateOf(false)

  suspend fun refresh()                                   // GET /api/sessions, activeOnly = !showClosed
  suspend fun open(id: String)                            // GET /api/sessions/:id into details
  fun session(id: String): SessionSummary?                // the list first, else the session of its detail
  fun approvalsOf(sessionId: String): List<Approval>      // those that wait, for this session
  fun apply(event: DaemonEvent)                           // the rules below
  suspend fun send(id: String, prompt: String)            // POST /api/sessions/:id/messages, then open(id)
  suspend fun retry(id: String); suspend fun cancel(id: String); suspend fun reopen(id: String)
  suspend fun archive(id: String); suspend fun delete(id: String)   // each followed by what its answer changes
  suspend fun resolve(approvalId: String, decision: ApprovalDecision, note: String? = null)   // then open(sessionId)
  suspend fun create(order: NewOrder): SessionSummary     // POST /api/sessions, then open(id)
  fun clear()                                             // everything forgotten: unpair, refusal
}
```

The rules of `apply(event)`:

| Event | What changes |
|---|---|
| `Snapshot` | `sessions` = the main open sessions of the payload (no subagent); `approvals` = its approvals that are pending. Nothing is notified. |
| `SessionUpdated(session)` | A main open session upserts the list; a closed one, a subagent, leaves it. `details[id]` gets the new summary with its messages kept. A session that was in the list, running or waiting, and is now completed or failed: `notifier.turnEnded`. |
| `SessionDeleted(id)` | Leaves the list and `details`. |
| `SessionMessage(sessionId, message)` | Appended to `details[sessionId].messages` when that detail is read and holds no message of the same id; `live[sessionId]` goes. |
| `StreamDelta(sessionId, delta, done, thinking, reset)` | `reset` empties the two buffers; the delta goes to its buffer (the detail needs not be read: the page draws `live` beside an empty or a read transcript). `done` empties the buffers and reads the detail again, once (the message is stored on the Mac by then). |
| `ApprovalCreated(approval)` | In `approvals`; `notifier.approvalWaiting(approval, sessionTitle)`. |
| `ApprovalResolved(approval)` | Leaves `approvals`; the detail of its session is read again (the tool got its result). |

Every call of the client: a `DaemonError.Refused` calls `access.revoked()`; another
`DaemonError` writes `words(error)` in `error`; the cancellation is thrown again. `busy` holds
the identifier during an action.

`RecordingNotifier` (the tests): records every call as a list of strings (`"turnEnded <id>"`,
`"approvalWaiting <id>"`, `"taskRunFailed <id>"`, `"message <title>"`).

**Steps:**

- [ ] **Step 1: Failing tests.** `SessionsModelTest : PhoneTest()` (`runTest(dispatcher)`, `runCurrent()`
  after every call; the model is built on a `DaemonAccess` of the test whose `client()` is
  `DaemonClient(base, store, transport)` and whose `revoked()` sets a flag and clears):
  - `theListReadsTheMainSessions`: `/api/sessions` answered with the specimen `sessions`:
    `sessions` holds what the specimen decodes, no subagent; `callsTo("GET", "/api/sessions")` has one call.
  - `theClosedSessionsComeOnlyWhenAsked`: `showClosed = true`, `refresh()`: the path carries
    `activeOnly=false`; by default `activeOnly=true`.
  - `aSessionIsReadWholeWhenOpened`: the specimen `session-detail`: the messages, the usage.
  - `theEventsUpsertAndRemoveWithoutARead`: `SessionUpdated` of a new session adds it; of a
    closed one removes it; `SessionDeleted` removes both the row and the detail; no new call.
  - `theTranscriptFollowsTheStreamInTwoBuffers`: `StreamDelta(reset = true, "Hel")`,
    `StreamDelta("lo")`, `StreamDelta("je pense", thinking = true)`, `StreamDelta(done = true)`:
    `live` is empty and the detail was read again once.
  - `aStoredMessageJoinsTheReadTranscriptOnce`: `SessionMessage` twice with the same id: once.
  - `anApprovalThatComesIsListedAndTold`: `ApprovalCreated` (the approval of the specimen
    with `status` = `pending`) adds it and the notifier says `approvalWaiting`; a `Snapshot`
    alone says nothing.
  - `allowSendsTheDecisionAndTheNote`: `resolve(id, ApprovalDecision.ALLOW, "d accord")`: one
    `POST` to `/api/approvals/<id>/resolve`, its body holds `"decision":"allow"` and the note,
    its `Authorization` is the token; the approval left; the detail of its session was read.
  - `anOrderTypedIsPostedAndTheSessionReadAgain`: `send(id, "Va jusqu au bout")`: one `POST` to
    `/api/sessions/<id>/messages`, body `{"prompt":"Va jusqu au bout"}`; a second read of the detail.
  - `everyActionTakesItsRoute`: retry, cancel, reopen, archive, delete: the method and the path
    of each; `delete` removes the row and the detail.
  - `aTurnThatEndsIsToldOnce`: the list holds the session running; `SessionUpdated(completed)`
    then the same again: `turnEnded` once.
  - `createSendsWhatWasPicked`: `create(NewOrder("Releve les nouveautes", "p1", null, null))`:
    `POST /api/sessions`, body `{"prompt":"Releve les nouveautes","projectId":"p1"}`; then a
    read of the new session.
  - `aRefusalIsHandedToTheApplication`: 401 on the list: the flag of `revoked` is set, `sessions` is empty.

  Run: `./gradlew :app:testDebugUnitTest`
  Expected: FAIL (does not compile).

- [ ] **Step 2: The code.** `SessionsModel.kt`; `PocketState` owns one, hands it every event of
  the link, reads the list in `refresh()`, clears it in `revoked()` and `unpair()`.

- [ ] **Step 3: Green.** Run: `./gradlew :app:testDebugUnitTest`

- [ ] **Step 4: Commit.** `feat(link): le modele des sessions, des approbations et du flux`

---

### Task 2: The list, the page of a session, the new order

**Files:**
- Create: `android/app/src/main/java/com/thinnytt/pocket/app/SessionsScreen.kt`, `SessionScreen.kt`, `Transcript.kt`, `ApprovalCard.kt`, `NewOrderScreen.kt`
- Modify: `MainScaffold.kt` (the tab and the two pages wired), `PocketIcons.kt` (`Plus`, `Send`, `Stop`, `Play`, `Archive`, `Trash`, `Chevron`, `Close`), `PocketState.kt` (the actions called from the screens run on `scope` and write `error`)
- Modify: `android/app/src/main/res/values/strings.xml`, `values-fr/strings.xml`
- Test: `android/app/src/test/java/com/thinnytt/pocket/app/SessionsFlowTest.kt`

**The list** (`SessionsScreen(state)`): a header with the title of the tab and an action
`sessions_new_order` (`PocketIcons.plus`) that opens `NewOrderPage`. A row of four
`FilterChip`s: all, running, waiting, ended (`sessions_filter_*`); the filter keeps the
sessions of its state (ended = completed, error, or a session closed). The rows in a
`LazyColumn`, separated by `HorizontalDivider` (`outlineVariant`), `16.dp` of padding: the
title (`titleMedium`), the project and the agent (`bodySmall`, `onSurfaceVariant`), the state
as a word beside a box of 8 dp (the primary colour for running, `tertiary` for waiting, the
colour of the errors for failed, `onSurfaceVariant` otherwise), the moment of the last
activity (`bodySmall`). A tap opens `SessionPage(id)`. At the end, a `TextButton` that shows or
hides the closed sessions. The words of `error` above the list, in the colour of the errors.

**The page of a session** (`SessionScreen(state, id)`): a top bar (`PocketIcons.back`, the
title, the state as on a row); under it a column:
1. The facts: project, agent, model, the cost (`session_cost`), the last turn (`session_turn`),
   in `bodySmall`, two by line.
2. The approvals of the session (`ApprovalCard`).
3. The transcript (`Transcript`) in a `LazyColumn` that takes the height left, opened at its
   end (`scrollToItem`, never animated), and kept at its end while a stream writes.
4. The composer: an `OutlinedTextField` of one to five lines (`session_order_hint`) and the
   button `action_send` (`PocketIcons.send`). While the session runs or waits: the field is
   disabled and `session_turn_running` says why.
5. The actions, in a `FlowRow` of outlined buttons: `action_retry` (failed or completed),
   `action_stop` (running or waiting), `action_resume` (closed), `action_archive` (open),
   `action_delete` (always). Delete asks first (a dialog: `session_delete_title`,
   `session_delete_text`, `settings_cancel`, `action_delete`). Archive and delete come back to
   the list. A refusal or a failure writes `error` on the page.

**The transcript** (`Transcript(detail, live)`, composable rows):

| Message | Row |
|---|---|
| user | a box of `surfaceContainerHighest` with 12 dp of radius on the right, `bodyLarge` |
| assistant text | plain `bodyLarge` on the left, without a box |
| thinking | one muted line `transcript_thinking` (`bodySmall`, `onSurfaceVariant`); a tap unfolds the text |
| tool call | one line `toolName` and its input on one line, `bodySmall` in `FontFamily.Monospace`; a tap unfolds the whole input |
| tool result | `transcript_tool_result`, or `transcript_tool_failed` in the colour of the errors; a tap unfolds the output |
| error | the text in the colour of the errors |

`live` draws its thinking above its text, at the end.

**The card of an approval** (`ApprovalCard(approval, onDecide: (ApprovalDecision, String?) -> Unit`):
a box with a border of 1 dp (`outlineVariant`), `16.dp` of padding: `toolName` (`titleSmall`),
the description (`bodyMedium`), a `TextButton` `approval_details` that unfolds `payloadJson` in
monospace, a field of one line for a note (`approval_note_hint`), and two buttons in a row:
`approval_deny` (outlined) and `approval_allow` (filled).

**The new order** (`NewOrderScreen(state)`): a top bar (`PocketIcons.back`, `new_order_title`);
the projects in an `ExposedDropdownMenuBox` (`new_order_project`), the first selected, or
`new_order_no_project` when the daemon holds none; the agent of the project (`new_order_agent`);
an `OutlinedTextField` of three to eight lines (`new_order_hint`); the button `new_order_start`
(`action_send`), filled, disabled while the order is blank. What it does: `selectTab(SESSIONS)`,
`back()` closes the page, `open(SessionPage(id))` opens the new one.

**The words.**

| Name | English | French |
|---|---|---|
| `sessions_filter_all` | All | Toutes |
| `sessions_filter_running` | Running | En cours |
| `sessions_filter_waiting` | Waiting | En attente |
| `sessions_filter_ended` | Ended | Terminées |
| `sessions_show_closed` | Show the closed sessions | Afficher les sessions fermées |
| `sessions_hide_closed` | Hide the closed sessions | Masquer les sessions fermées |
| `sessions_empty` | No session | Aucune session |
| `sessions_new_order` | New order | Nouvel ordre |
| `state_running` | Running | En cours |
| `state_waiting` | Waiting for you | En attente de vous |
| `state_completed` | Completed | Terminé |
| `state_error` | Failed | Échec |
| `state_idle` | Idle | Au repos |
| `state_archived` | Archived | Archivé |
| `session_cost` | Cost: %1$.2f USD | Coût : %1$.2f USD |
| `session_turn` | Last turn: %1$d s | Dernier tour : %1$d s |
| `session_no_messages` | No message yet | Aucun message pour l'instant |
| `session_order_hint` | Write an order for this session | Écrivez un ordre pour cette session |
| `session_turn_running` | A turn is running. Wait for its end, or stop it. | Un tour est en cours. Attendez sa fin, ou arrêtez-le. |
| `session_delete_title` | Delete this session? | Supprimer cette session ? |
| `session_delete_text` | The session leaves the lists. Its costs stay in the ledger of the Mac. | La session quitte les listes. Ses coûts restent dans le registre du Mac. |
| `transcript_thinking` | Reasoning | Raisonnement |
| `transcript_less` | Less | Réduire |
| `transcript_tool_result` | Result | Résultat |
| `transcript_tool_failed` | Failed result | Résultat en échec |
| `action_send` | Send | Envoyer |
| `action_retry` | Retry | Réessayer |
| `action_stop` | Stop | Arrêter |
| `action_resume` | Resume | Reprendre |
| `action_archive` | Archive | Archiver |
| `action_delete` | Delete | Supprimer |
| `approval_allow` | Allow | Autoriser |
| `approval_deny` | Deny | Refuser |
| `approval_details` | Details | Détails |
| `approval_note_hint` | A note for the Mac (optional) | Une note pour le Mac (facultatif) |
| `new_order_title` | New order | Nouvel ordre |
| `new_order_project` | Project | Projet |
| `new_order_agent` | Agent: %1$s | Agent : %1$s |
| `new_order_hint` | Describe the work to do | Décrivez le travail à faire |
| `new_order_start` | Start the session | Démarrer la session |
| `new_order_no_project` | No project. The order goes without one. | Aucun projet. L'ordre part sans projet. |

An unknown state keeps its word of the daemon.

**Steps:**

- [ ] **Step 1: Failing test.** `SessionsFlowTest : PhoneTest()` with `createEmptyComposeRule()`,
  the activity launched in `@Before` (as `ShellTest`), the transport answering the routes of the
  specimens (`/api/glance`, `/api/sessions`, `/api/sessions/<id>`, `/api/projects`):
  - `theSessionsTabListsTheSessions`: a click on the tab, the titles of the specimen on nodes;
    the chip `sessions_filter_running` keeps the running ones only.
  - `aSessionOpensWholeWithItsTranscript`: a click on a row: the title of the session in the
    bar, the text of its user message and of its assistant message on nodes, the line of its
    tool call with the name of the tool; `onBackPressedDispatcher` comes back to the list.
  - `anApprovalIsAllowedFromThePage`: `ApprovalCreated` pushed for the session read: the card
    shows the tool; a click on `approval_allow`: one `POST` to `/api/approvals/<id>/resolve`
    with `"decision":"allow"`.
  - `anOrderTypedIsSent`: the composer takes a text, a click on `action_send`: one `POST` to
    `/api/sessions/<id>/messages`, the field is empty again.
  - `aNewOrderStartsASession`: the new order page, a click on `new_order_start`: one `POST` to
    `/api/sessions` whose body holds the project of the specimen; the page of a session opens.
  - `deleteAsksBeforeItActs`: a click on `action_delete` posts nothing until the action of the
    dialog, then one `DELETE`.
  - `theStreamDrawsAsItComes`: `StreamDelta(reset = true, "Bon")`, `StreamDelta("jour")`: a node
    reads "Bonjour".

  Run: `./gradlew :app:testDebugUnitTest`
  Expected: FAIL.

- [ ] **Step 2: The code.** The five screens, the wiring, the icons, the words.

- [ ] **Step 3: Green.** Run: `./gradlew :app:testDebugUnitTest :app:assembleDebug :app:lintDebug`

- [ ] **Step 4: Commit.** `feat(link): les sessions du mac sur le telephone`

---

### Task 3: The approvals on the home

**Files:**
- Modify: `android/app/src/main/java/com/thinnytt/pocket/app/HomeScreen.kt`, `values/strings.xml`, `values-fr/strings.xml`
- Test: `android/app/src/test/java/com/thinnytt/pocket/app/ShellTest.kt` (one test more)

Under the line of the link, a block `home_approvals_header`: the three approvals that waited
first, each as an `ApprovalCard`; a `TextButton` `home_approvals_all` when more wait, that
selects the Sessions tab. Without any: the muted line `home_approvals_none`.

| Name | English | French |
|---|---|---|
| `home_approvals_header` | Approvals waiting | Approbations en attente |
| `home_approvals_none` | Nothing waits for you | Rien ne vous attend |
| `home_approvals_all` | See all | Tout voir |

- [ ] **Step 1: Failing test.** In `ShellTest`: `theHomeShowsTheApprovalsThatWait`: an
  `ApprovalCreated` pushed, then `compose.waitForIdle()`: the name of the tool on a node; a
  click on `approval_deny` posts `"decision":"deny"`.
- [ ] **Step 2: The code.** Run: `./gradlew :app:testDebugUnitTest :app:assembleDebug`.
- [ ] **Step 3: Commit.** `feat(link): les approbations qui attendent sur l accueil`

---

### Task 4: The whole check, the push, the pull request

- [ ] From `android/`, with `JAVA_HOME` and `ANDROID_HOME` set:
  `./gradlew :core:testDebugUnitTest :app:testDebugUnitTest :wear:testDebugUnitTest :app:assembleDebug :wear:assembleDebug :app:lintDebug :wear:lintDebug`
  then `./gradlew --stop`. Expected: every suite green.
- [ ] `git push -u origin feat/link-sessions`, `gh pr create` into `main`: the title
  `feat(link): les sessions, les approbations et les nouveaux ordres sur le telephone`, the body
  in French (what the three tasks bring, the commands and their results).
- [ ] The implementer reports the number of the pull request and the outputs. The controller
  reviews the branch whole, then merges.
