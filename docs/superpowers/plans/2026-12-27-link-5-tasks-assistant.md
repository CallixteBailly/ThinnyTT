# Plan 5: The scheduled tasks and the assistant on the phone

**Branch:** `feat/link-tasks-assistant`
**Worktree:** `/Users/anthonybailly/Projects/.sdd-work/wt-link-tasks-assistant` (from `origin/main`, after plan 4 is merged)
**Depends on:** plans 3 and 4 (`PocketState`, `PocketDeps`, `Notifier`, `DaemonAccess`, the icons, `PhoneTest`, `NewOrderScreen` whose selector of a project is reused)
**Tech Stack:** Kotlin, Compose Material 3, Robolectric, `kotlinx-coroutines-test`, `SpeechRecognizer` and `TextToSpeech` of Android behind two interfaces

> Corrections written on 2026-12-27, after the execution and the final review (merged by PR #66).
> The code on `main` is the truth; the listing below stays as it was written.
> - The branch carries the final wave of plan 4 and `main` up to `663c18d` (the watch).
> - The models of the tasks and of the assistant take the scope of the state as a constructor
>   parameter and open none of their own (the one lane of plan 4). `PocketDeps.device()` gives
>   the two voices, `AndroidSpeaker` and `AndroidListener`, whose `available` says whether the
>   device has an engine; the companions `Speaker.NONE` and `Listener.NONE` do not exist.
> - The guard of the voice is atomic: the identifier is marked under the lock before the
>   reading, and the mark goes if the reading throws. The engine of a task that throws does not
>   burn its slot, and the runs of the tasks that left are removed from a snapshot.
> - `Speaker.speak(text, onDone)` answers when the reading ends (`AndroidSpeaker` through an
>   `UtteranceProgressListener` posted on the main thread); the model shows `speaking` before
>   the text and clears it in the completion; a `Snapshot` clears the draft.
> - The microphone fills the field and never sends by itself; its button is disabled while it
>   hears, and described by `assistant_speak` ("Speak" / "Parlez") at rest.
> - `ScriptedTransport.replyFirst` plans the first answer of a route (the POST of a new order
>   answered with the identifier of the specimen).
> - The shadow based tests of the two device voices were not written: not cheap, by ruling.

## Goal

The scheduled tasks on the phone: the list, the runs, run now, on and off (L9). The assistant
from the phone: its thread, an order typed or spoken, the reply read aloud on the phone, never
on the Mac (L10). The home opens the task that runs next.

## Architecture

- `TasksModel` reads `GET /api/schedules`, `GET /api/projects` and `GET /api/schedules/:id/runs`,
  and answers the events of the link. A run that fails, told by an event, notifies.
- `AssistantModel` has no route to read: its thread comes from the snapshot of the link and
  its events. An order goes to `POST /api/assistant/message` with `source: "text"`, whatever
  the device heard, so the Mac never reads it aloud. The phone reads the reply itself, by its
  own voice, when the order was spoken and the setting is on.
- The voice in and the voice out sit behind two interfaces, `Listener` and `Speaker`, given to
  the state in `PocketDeps`. The device gives `SpeechRecognizer` and `TextToSpeech`; a test
  gives fakes that record. A device without a recognizer or without a voice says so in words.

## Global Constraints

The constraints of plans 3 and 4, whole (the words in two languages under the formal
imperative, no em dash, no emoji, no gradient, neutral borders, 200 ms at most, the spacing
scale, the own vectors, the token in the header alone, no credential literal, the neutral names
of the specimens, nothing written on disk).

And here:
- The manifest adds `RECORD_AUDIO` and nothing else in this plan. The permission is asked when
  the owner taps the microphone, never before.
- `SpeechRecognizer` and `TextToSpeech` are called on the main thread alone.
- A tap on the microphone never sends anything by itself: the words heard fill the field, the
  owner presses Send.
- The microphone and the voice never write anything on disk.
- An order sent from the phone always carries `source: "text"`.

---

### Task 1: The two models, the two voices behind their interfaces

**Files:**
- Create: `android/app/src/main/java/com/thinnytt/pocket/app/TasksModel.kt`, `AssistantModel.kt`, `Voice.kt`
- Modify: `PocketState.kt` (it owns the two models, hands them the events, reads the tasks in `refresh()`, clears them), `PocketDeps.kt` (`speaker`, `listener`)
- Test: `android/app/src/test/java/com/thinnytt/pocket/app/TasksModelTest.kt`, `AssistantModelTest.kt`, `RecordingSpeaker.kt`, `RecordingListener.kt`

**Interfaces:**

```kotlin
/** The voice that reads a reply aloud. */
interface Speaker {
  /** False when the device has no voice to read, or none for its language. */
  val available: Boolean
  fun speak(text: String)
  fun stop()
  companion object { val NONE: Speaker }
}

/** The voice that hears an order. */
interface Listener {
  /** False when the device has no speech recognizer. */
  val available: Boolean
  /** Starts one listening. The answer is the best text heard; an error is the code of the recognizer. */
  fun listen(onResult: (String) -> Unit, onError: (Int) -> Unit)
  fun stop()
  companion object { val NONE: Listener }
}

/** The scheduled tasks of the Mac and their runs. */
class TasksModel(private val access: DaemonAccess, private val notifier: Notifier, private val words: (DaemonError) -> String) {
  var schedules: List<Schedule>; var projects: List<Project>; val runs: SnapshotStateMap<String, List<ScheduleRun>>
  val busy: SnapshotStateSet<String>; var error: String?
  suspend fun refresh()                                 // GET /api/schedules and GET /api/projects
  suspend fun loadRuns(id: String)                      // GET /api/schedules/:id/runs into runs[id]
  suspend fun setEnabled(id: String, enabled: Boolean)  // the call of the client, then the list
  suspend fun runNow(id: String)                        // POST /api/schedules/:id/run: the run goes first in runs[id]
  fun schedule(id: String): Schedule?; fun project(id: String): Project?
  fun apply(event: DaemonEvent); fun clear()
}

/** The thread of the assistant, as the link brings it, and the reply as it streams. */
class AssistantModel(
  private val access: DaemonAccess,
  private val speaker: Speaker,
  /** Whether the replies are read aloud: the preference of the application. */
  private val readAloud: () -> Boolean,
  private val words: (DaemonError) -> String,
) {
  var messages: List<AssistantMessage>; var draft: String?; var error: String?
  var sending: Boolean; var hearing: Boolean
  suspend fun send(text: String, spoken: Boolean)       // POST /api/assistant/message {text, source: "text"}
  fun apply(event: DaemonEvent); fun clear()
}
```

The rules of `TasksModel.apply`: `Snapshot` replaces the schedules and the projects (nothing is
notified); `ScheduleUpdated` upserts; `ScheduleDeleted` removes the schedule and its runs;
`ScheduleRunRecorded` puts the run first in `runs[scheduleId]` and, when its `status` is
`failed`, calls `notifier.taskRunFailed(run, title)`.

The rules of `AssistantModel`:
- `Snapshot`: `messages` = the assistant messages of the payload (their order kept).
- `AssistantMessageArrived(message)`: upsert by id; when the message is not from the user, the
  draft goes.
- `AssistantReplyDelta(delta, reset)`: `reset` starts the draft over; the draft is the reply as
  it streams.
- `AssistantSpeak(speakId, speechText)`: read aloud when the last order was spoken and the
  preference is on; a `speakId` is read once (a bounded set of the ones read).
- `send`: the answer `AssistantReply` gives its `message` (upserted) and, when the order was
  spoken, the preference is on and the reply carries a `speechText`, that text is read at once
  (the Mac does not read it: the order went with `source: "text"`). A `Speaker` that is not
  available writes `voice_no_speaker` instead, and never crashes.
- A `DaemonError.Refused` calls `access.revoked()`; another writes its words in `error`.

`Voice.kt` holds the two interfaces and their `NONE`.

The fakes of the tests: `RecordingSpeaker(var available: Boolean = true)` keeps `said: List<String>`;
`RecordingListener(var available: Boolean = true)` keeps `listening: Boolean` and lets the test
answer: `fun result(text: String)`, `fun fail(code: Int)`.

**Steps:**

- [ ] **Step 1: Failing tests.**
  `TasksModelTest : PhoneTest()`:
  - `theTasksAndTheirProjectsAreRead`: the specimens `schedules` and `projects`; two calls.
  - `theSwitchIsSentAsTheDaemonReadsIt`: `setEnabled(id, false)`: one call whose body holds
    `"enabled":false`, and the method and the path the client of plan 2 uses for it.
  - `runNowPostsAndKeepsTheRun`: `runNow(id)`: one `POST` to `/api/schedules/<id>/run`; the
    answer is first in `runs[id]`.
  - `theRunsAreReadWhenAsked`: `loadRuns(id)`: `GET /api/schedules/<id>/runs`, the specimen
    `schedule-runs` decoded.
  - `theEventsUpsertAndRemoveWithoutARead`: `ScheduleUpdated`, `ScheduleDeleted`.
  - `aFailedRunIsToldAndACompletedOneIsNot`: `ScheduleRunRecorded(failed)`: the notifier says
    `taskRunFailed`; a `completed` one says nothing; a `Snapshot` says nothing.
  - `aRefusalIsHandedToTheApplication`.

  `AssistantModelTest : PhoneTest()`:
  - `anOrderGoesAsTextWhateverTheDeviceHeard`: `send("Quelle heure est-il", spoken = true)`:
    one `POST` to `/api/assistant/message`, body `{"text":"Quelle heure est-il","source":"text"}`.
  - `theThreadComesFromTheSnapshotAndItsEvents`: a `Snapshot` with the specimen
    `assistant-message`; a pushed `AssistantMessageArrived` is upserted once.
  - `theReplyStreamsThenStandsWhole`: two `AssistantReplyDelta` (the second after a `reset`),
    then `AssistantMessageArrived`: the draft is null and the message is in the thread.
  - `aReplyToASpokenOrderIsReadOnce`: spoken order, the answer of the specimen `assistant-reply`
    with a `speechText`, then the same `AssistantSpeak` pushed: the speaker said that text once.
  - `aReplyToATypedOrderIsNotRead`.
  - `aReplyIsNotReadWhenThePreferenceIsOff`.
  - `aDeviceWithoutAVoiceSaysSoAndNeverCrashes`: `RecordingSpeaker(available = false)`: `error`
    is not null, nothing thrown.

  Run: `./gradlew :app:testDebugUnitTest`
  Expected: FAIL (does not compile).

- [ ] **Step 2: The code.** The three files; `PocketState` and `PocketDeps`.

- [ ] **Step 3: Green.** Run: `./gradlew :app:testDebugUnitTest`

- [ ] **Step 4: Commit.** `feat(link): le modele des taches et celui de l assistant`

---

### Task 2: The tab of the tasks and the page of a task

**Files:**
- Create: `android/app/src/main/java/com/thinnytt/pocket/app/TasksScreen.kt`, `TaskScreen.kt`, `ScheduleWords.kt`
- Modify: `MainScaffold.kt` (the tab and the page wired), `HomeScreen.kt` (the next task opens its page), `PocketIcons.kt` (`Play`, `Clock`), `values/strings.xml`, `values-fr/strings.xml`
- Test: `android/app/src/test/java/com/thinnytt/pocket/app/TasksFlowTest.kt`, `ScheduleWordsTest.kt`

**The words of a timing** (`ScheduleWords.timing(schedule, locale)`), with the names of the days
from `java.time.DayOfWeek` in the locale of the device:

| Kind | English | French |
|---|---|---|
| `once` | Once, %1$s | Une fois, %1$s |
| `every` | Every %1$d min | Toutes les %1$d min |
| `daily` | Every day at %1$s | Tous les jours à %1$s |
| `weekly` | %1$s at %2$s | %1$s à %2$s |
| another | the word of the daemon | the word of the daemon |

The moments through `Moments.text(at, ZoneId.systemDefault(), Locale.getDefault())`.

**The tab of the tasks** (`TasksScreen(state)`): the title; the rows in a `LazyColumn`,
separated by `HorizontalDivider`: the title (`titleMedium`), the timing (`bodySmall`,
`onSurfaceVariant`), the next run (`task_next_run`, or `task_no_next_run`), the line
`task_folder_missing` in the colour of the errors when the folder is missing, and a `Switch`
that calls `setEnabled`. A tap on the row opens `TaskPage(id)`. Without a task: `tasks_empty`.

**The page of a task** (`TaskScreen(state, id)`): a top bar (`PocketIcons.back`, the title);
the prompt in a box of `surfaceContainerHighest` in `FontFamily.Monospace`, `bodySmall`; the
timing; the `Switch` of `task_enabled`; the last run (`task_last_run`) and `task_runs_count`;
the button `action_run_now` (filled, `PocketIcons.play`), disabled while the task runs its
action; under `task_runs_header` the runs: the moment, the status (`run_status_completed`,
`run_status_failed` in the colour of the errors, `run_status_skipped`), the reason or the error
on two lines at most. A run that has a session opens `SessionPage(sessionId)` when tapped. The
runs are read when the page opens. A failure writes `error` on the page.

**The home**: the line of the next task becomes a row that opens `TaskPage(id)`.

**The words.**

| Name | English | French |
|---|---|---|
| `tasks_empty` | No scheduled task | Aucune tâche planifiée |
| `task_timing_once` | Once, %1$s | Une fois, %1$s |
| `task_timing_every` | Every %1$d min | Toutes les %1$d min |
| `task_timing_daily` | Every day at %1$s | Tous les jours à %1$s |
| `task_timing_weekly` | %1$s at %2$s | %1$s à %2$s |
| `task_next_run` | Next run: %1$s | Prochaine exécution : %1$s |
| `task_no_next_run` | No next run | Aucune prochaine exécution |
| `task_last_run` | Last run: %1$s | Dernière exécution : %1$s |
| `task_runs_count` | %1$d runs | %1$d exécutions |
| `task_folder_missing` | The folder of the project is missing | Le dossier du projet est introuvable |
| `task_enabled` | Enabled | Activée |
| `task_runs_header` | Last runs | Dernières exécutions |
| `task_no_runs` | No run yet | Aucune exécution |
| `action_run_now` | Run now | Exécuter maintenant |
| `run_status_completed` | Completed | Terminé |
| `run_status_failed` | Failed | Échec |
| `run_status_skipped` | Skipped | Passée |

**Steps:**

- [ ] **Step 1: Failing tests.**
  `ScheduleWordsTest` (plain JVM, `Locale.US` and `Locale.FRANCE`): each of the four kinds, and
  the unknown one kept as its word.
  `TasksFlowTest : PhoneTest()` with `createEmptyComposeRule()`, the transport answering the
  routes of the specimens:
  - `theTasksTabListsTheTasksOfTheDaemon`: the titles of the specimen on nodes, with the words
    of a daily timing.
  - `theSwitchTurnsATaskOff`: a click on the switch: one call whose body holds `"enabled":false`.
  - `thePageRunsTheTaskNow`: the page of a task, a click on `action_run_now`: one `POST` to
    `/api/schedules/<id>/run`.
  - `aRunWithASessionOpensIt`: a click on a run that has a session: the bar shows the title of
    the session.
  - `theHomeOpensTheTaskThatRunsNext`: a click on the row of the next task: the page of the task.

  Run: `./gradlew :app:testDebugUnitTest`
  Expected: FAIL.

- [ ] **Step 2: The code.**

- [ ] **Step 3: Green.** Run: `./gradlew :app:testDebugUnitTest :app:assembleDebug :app:lintDebug`

- [ ] **Step 4: Commit.** `feat(link): les taches planifiees sur le telephone`

---

### Task 3: The assistant on the phone, the voice in and the voice out

**Files:**
- Create: `android/app/src/main/java/com/thinnytt/pocket/app/AssistantScreen.kt`, `AndroidSpeaker.kt`, `AndroidListener.kt`
- Modify: `MainScaffold.kt` (the tab wired), `PocketIcons.kt` (`Mic`, `Speaker`), `PocketDeps.kt` (`device()` gives the two voices of Android), `android/app/src/main/AndroidManifest.xml` (`RECORD_AUDIO`), `values/strings.xml`, `values-fr/strings.xml`
- Test: `android/app/src/test/java/com/thinnytt/pocket/app/AssistantFlowTest.kt`

**The two voices of the device.**
- `AndroidSpeaker(context)`: a `TextToSpeech` built on the main thread, `available` once its
  listener of init says `SUCCESS` and the language of the device (or English) is available;
  `speak` queues with `QUEUE_ADD`; `stop` interrupts the reading. The speaker lives as long as
  the process, like the state that holds it.
- `AndroidListener(context)`: `available` is `SpeechRecognizer.isRecognitionAvailable(context)`;
  `listen` starts one recognition on the main thread (`RecognizerIntent.ACTION_RECOGNIZE_SPEECH`,
  `LANGUAGE_MODEL_FREE_FORM`, the language of the device), `onResults` answers the best text,
  `onError` answers the code, and the recognition ends by itself.

**The tab of the assistant** (`AssistantScreen(state)`): the title; the thread in a `LazyColumn`
opened at its end: a message of the user as a box on the right, a message of the assistant as
plain text on the left, its actions as one muted line each (`action_summary`: the tool and its
summary), the `draft` as a text of the assistant still being written; the state of the link
when it is down (`assistant_link_down`, muted); `assistant_listening` while the device hears;
`assistant_speaking` while it reads. The composer at the foot: an `OutlinedTextField` of one to
five lines (`assistant_hint`), the button of the microphone (`PocketIcons.mic`) and the button
`action_send`. A device without a recognizer: the button of the microphone is disabled and
`voice_no_recognizer` says why.

The microphone: a tap asks `RECORD_AUDIO` through
`rememberLauncherForActivityResult(RequestPermission())` when it is not granted; granted, it
calls `listener.listen`: the text heard fills the field and marks the order as spoken; an error
writes `voice_nothing_heard` for the timeout and `voice_error` otherwise. Nothing is sent by
the microphone alone.

**The words.**

| Name | English | French |
|---|---|---|
| `assistant_hint` | Write or speak to the assistant | Écrivez ou parlez à l'assistant |
| `assistant_empty` | Nothing said yet | Rien n'a encore été dit |
| `assistant_link_down` | The thread comes with the live link. Wait for it, or watch continuously. | Le fil arrive avec la liaison en direct. Attendez-la, ou surveillez en continu. |
| `assistant_listening` | Listening | À l'écoute |
| `assistant_speaking` | Reading the reply | Lecture de la réponse |
| `action_summary` | %1$s: %2$s | %1$s : %2$s |
| `voice_no_recognizer` | This device has no speech recognizer. | Cet appareil n'a pas de reconnaissance vocale. |
| `voice_no_speaker` | This device has no voice to read aloud. | Cet appareil n'a pas de voix pour lire à haute voix. |
| `voice_nothing_heard` | Nothing was heard | Rien n'a été entendu |
| `voice_error` | The voice was not understood | La voix n'a pas été comprise |

**Steps:**

- [ ] **Step 1: Failing test.** `AssistantFlowTest : PhoneTest()` with `createEmptyComposeRule()`
  and a `RecordingListener`:
  - `anOrderTypedIsSentAndItsReplyShown`: the field takes a text, a click on `action_send`: one
    `POST` to `/api/assistant/message`; the text of the reply in the thread.
  - `aReplyIsDrawnAsItStreams`: two `AssistantReplyDelta` pushed: a node reads their sum.
  - `theWordsHeardFillTheFieldAndNothingLeavesByItself`: a click on the microphone, the
    listener answers "Quelle heure est-il": the field holds it; no call to the assistant route;
    then a click on `action_send`: one call.
  - `aDeviceWithoutARecognizerSaysSo`: `RecordingListener(available = false)`: the words
    `voice_no_recognizer` are drawn, the button is disabled.
  - `nothingHeardIsSaidInWords`: the listener fails with the code of the timeout: `voice_nothing_heard`.

  Run: `./gradlew :app:testDebugUnitTest`
  Expected: FAIL.

- [ ] **Step 2: The code.** The three files, the wiring, the permission, the words.

- [ ] **Step 3: Green.** Run: `./gradlew :app:testDebugUnitTest :app:assembleDebug :app:lintDebug`
  Expected: PASS. Lint may warn that the permission of the microphone lacks a comment: the
  comment is written in the manifest.

- [ ] **Step 4: Commit.** `feat(link): l assistant du telephone avec sa voix`

---

### Task 4: The whole check, the push, the pull request

- [ ] From `android/`, with `JAVA_HOME` and `ANDROID_HOME` set:
  `./gradlew :core:testDebugUnitTest :app:testDebugUnitTest :wear:testDebugUnitTest :app:assembleDebug :wear:assembleDebug :app:lintDebug :wear:lintDebug`
  then `./gradlew --stop`. Expected: every suite green.
- [ ] `git push -u origin feat/link-tasks-assistant`, `gh pr create` into `main`: the title
  `feat(link): les taches planifiees et l assistant sur le telephone`, the body in French.
- [ ] The implementer reports the number of the pull request and the outputs. The controller
  reviews the branch whole, then merges.
