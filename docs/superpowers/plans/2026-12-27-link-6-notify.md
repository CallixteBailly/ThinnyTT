# Plan 6: The notifications, the watch service, the surfaces of Android

**Branch:** `feat/link-notify`
**Worktree:** `/Users/anthonybailly/Projects/.sdd-work/wt-link-notify` (from `origin/main`, after plan 4 is merged)
**Depends on:** plans 3 and 4 (`Notifier`, `AppPrefs`, `SessionsModel`, `PairingLink`, `GlanceWidget`)
**Tech Stack:** Kotlin, Compose Material 3, Robolectric, the framework of Android: channels of notification, a foreground service, a tile of the quick settings, static shortcuts

> Corrections written on 2026-12-27, after the execution and the final review (merged by PR #69).
> The code on `main` is the truth; the listing below stays as it was written.
> - The branch carries plans 5 and 7; `main` was merged into it twice.
> - A session the owner stops from the telephone is not announced as ended: the model of the
>   sessions keeps a mark `stopped`, removed when the call of the stop fails, when the end is
>   seen, or when the session leaves the list. An approval answered retires its notification
>   from any surface (`SessionListener.approvalAnswered`, in the common module since plan 7).
> - The receiver of the actions of a notification decides through the client of the daemon on
>   the scope of the state, not through the model, which turns every error into words and
>   cannot keep a 404 or a 409 silent. It finishes its pending result only when the system
>   gave one (`goAsync()` is null on a direct call).
> - A refusal (401 or 403) hands the device back to the pairing. A service the system stopped
>   is opened again on resume when the watch is on; its destruction leaves the preference as
>   it is; turning the watch on an unpaired device does nothing; `init` opens the link and the
>   polling when the watch is on, application resumed or not.
> - The tile says "Not paired" only when no address is paired. Paired and nothing read, its
>   line is empty and the name of the tile stays whole under Android 10. A read on demand that
>   failed is not asked again for fifteen seconds (`PocketState.glanceReadWanted`): its failure
>   redraws the tile, which would read again without end while the daemon is down.
> - The first snapshot after a connection notifies nothing, and a read never notifies, as
>   written; a message of the daemon to this phone alone is notified too (`Notifier.message`).

## Goal

The notifications when the screen is off, by a service that holds the link (L12). The surfaces
of Android (L13): the widget opens the session at work, a tile of the quick settings, three
shortcuts, the link of pairing that fills the pairing and pairs.

## Architecture

- `NoticeRules` is pure: it reads what it was told before and answers the notification to post,
  or nothing, with its key of dedupe (`sessionId|kind`, as the service worker of the console
  does). `AndroidNotifier` posts what it answers, on one of the four channels: `sessions`,
  `approvals`, `tasks`, `link`. While the application is in front, nothing is notified.
- `PocketLinkService` is a foreground service of type `specialUse`. It keeps the process alive
  and shows one notification of low importance. The link itself lives in `PocketState`: the
  service only calls `startLink()` and keeps the process with the screen off.
- An approval notified carries the actions Allow and Deny: `ApprovalActionReceiver` calls the
  daemon directly, and says so in words when the daemon cannot be reached.
- The tile, the shortcuts, the widget and the notifications open the application on a page:
  they all go through the intent of `MainActivity` and its two extras, `page` and `id`.

## Global Constraints

The constraints of plans 3 and 4, whole (the words in two languages under the formal
imperative, no em dash, no emoji, no gradient, neutral borders, 200 ms at most, the spacing
scale, the own vectors, the token in the header alone, no credential literal, the neutral names
of the specimens, nothing written on disk but the preferences).

And here:
- A notification shows a title and one line: never a transcript, never the text of a tool, never
  the payload of an approval. On a locked screen, Android hides the text of the notifications
  by default.
- The manifest adds `POST_NOTIFICATIONS`, `FOREGROUND_SERVICE` and
  `FOREGROUND_SERVICE_SPECIAL_USE`, and nothing else. Each permission has a comment that says
  why (lint asks for it).
- `POST_NOTIFICATIONS` is asked when the owner turns the watch or a notification on, on Android
  13 and later, never before, never at the launch.
- The first snapshot after a connection notifies nothing. A read never notifies.
- The service is started from the foreground of the application alone (the settings, the
  activity the tile opens): Android 12 refuses a start from the background.
- The token never reaches a `PendingIntent`, an extra, a log line or a notification.

---

### Task 1: The decision of a notification, and its posting

**Files:**
- Create: `android/app/src/main/java/com/thinnytt/pocket/app/NoticeRules.kt`, `AndroidNotifier.kt`
- Modify: `PocketDeps.kt` (`device()` gives an `AndroidNotifier`), `PocketApplication.kt` (the channels created at the launch), `values/strings.xml`, `values-fr/strings.xml`
- Test: `android/app/src/test/java/com/thinnytt/pocket/app/NoticeRulesTest.kt`, `AndroidNotifierTest.kt`

**Interfaces:**

```kotlin
/** A notification to post. */
data class Notice(
  /** What tells the same news apart: `sessionId|kind`. */
  val key: String,
  val channel: String,          // NoticeChannels.SESSIONS, APPROVALS, TASKS, LINK
  val title: String,
  /** One line. Never a transcript, never the text of a tool. */
  val body: String,
  /** The page the tap opens: "session" with [sessionId], or null. */
  val page: String? = null,
  val sessionId: String? = null,
  /** Set for an approval: the notification carries the actions Allow and Deny. */
  val approvalId: String? = null,
)

/** The words of a notification, given by the application: the rules stay pure. */
interface NoticeWords {
  fun sessionEnded(title: String): String
  fun sessionFailed(title: String): String
  fun approvalWaiting(tool: String, sessionTitle: String): String
  fun taskFailed(title: String): String
}

/** The decision to notify, pure: the same key is told once. The keys told are kept in memory, the last [limit] of them. */
class NoticeRules(private val words: NoticeWords, private val limit: Int = 256) {
  fun turnEnded(session: SessionSummary): Notice?
  fun approvalWaiting(approval: Approval, sessionTitle: String): Notice?
  fun taskRunFailed(run: ScheduleRun, title: String): Notice?
  fun message(title: String, body: String): Notice            // every time: a test message is one shot
  val told: Int get()                                       // for the tests
}

object NoticeChannels {
  const val SESSIONS = "sessions"; const val APPROVALS = "approvals"; const val TASKS = "tasks"; const val LINK = "link"
  /** Creates the four channels once. Their importance: APPROVALS high (a sound), the others low (no sound). */
  fun create(context: Context)
}

/** Posts what the rules answer, unless the application is in front or the kind is off in the preferences. */
class AndroidNotifier(
  private val context: Context,
  private val prefs: AppPrefs,
  /** True while the activity is resumed. */
  private val inFront: () -> Boolean,
) : Notifier {
  fun post(notice: Notice)              // a builder with the content intent, the actions of an approval
  fun cancel(key: String)               // when the approval was answered from the notification
}
```

`turnEnded`: the key `<sessionId>|ended`; the title is the title of the session (or its project
when the title is blank, or `notice_session_title_fallback`); the body says
`notice_session_ended` for a session completed and `notice_session_failed` for one failed.
`approvalWaiting`: the key `<approvalId>|approval`; the title `notice_approval_title`; the body
`notice_approval_text` with the name of the tool and the title of the session, and nothing of
its payload or of its description. `taskRunFailed`: the key `<runId>|task`; the body
`notice_task_failed`.

`AndroidNotifier.post`: a `NotificationCompat.Builder` on the channel of the notice; the content
intent opens `MainActivity` with the extras `page` and `id` (`FLAG_ACTIVITY_SINGLE_TOP`,
`PendingIntent.FLAG_UPDATE_CURRENT or FLAG_IMMUTABLE`); an approval adds the two actions
(`ApprovalActionReceiver` with the extras `approvalId` and `sessionId`, `FLAG_IMMUTABLE`; its
class is written in task 2: `post` refuses an approval notice until then is not needed, task 2
lands before any approval is posted); the notification is posted under the id `key.hashCode()`;
the builder never receives a token.

**Steps:**

- [ ] **Step 1: Failing tests.**
  `NoticeRulesTest` (plain JVM, a `NoticeWords` of the test that returns fixed words):
  - `aSessionThatEndsIsToldOnce`: `turnEnded(completed)` gives a notice on `sessions` with the
    page `session`; the same session again gives null.
  - `anApprovalIsToldOnceWithTheToolAlone`: the body holds the tool and the title of the
    session; a second call gives null.
  - `aTaskThatFailsIsToldOncePerRun`.
  - `theKeysToldAreBounded`: `limit = 3`: after three other keys, the first can be told again.
  - `aMessageIsToldEveryTime`.
  - `aNoticeCarriesOneLineAndNothingOfTheTool`: an approval whose `payloadJson` and
    `description` hold a marker: neither its title nor its body contains the marker.

  `AndroidNotifierTest` (Robolectric, `PhoneTest` without Compose):
  - `theFourChannelsExistWithTheirImportance`: after `create`, the shadow of the manager of
    notifications holds `sessions`, `approvals`, `tasks` and `link`; `approvals` is
    `IMPORTANCE_HIGH`, the others `IMPORTANCE_LOW`.
  - `aTurnThatEndsIsPostedOnItsChannel`: one notification, its channel `sessions`, its extras
    carry `page = session` and the id.
  - `nothingIsPostedWhileTheApplicationIsInFront`.
  - `nothingIsPostedWhenTheKindIsOff`: `setNotifyApprovals(false)`: an approval posts nothing.
  - `cancelRemovesTheNotification`.

  Run: `./gradlew :app:testDebugUnitTest`
  Expected: FAIL.

- [ ] **Step 2: The code.** The two files; `PocketDeps.device()` builds the notifier with
  `inFront = { PocketState.of(context).resumed }`. The four channels are created when the
  application starts (`PocketApplication.onCreate`).

- [ ] **Step 3: Green.** Run: `./gradlew :app:testDebugUnitTest :app:assembleDebug :app:lintDebug`

- [ ] **Step 4: Commit.** `feat(link): la decision d une notification et son affichage`

---

### Task 2: The service that holds the link, the actions of a notification, the permission

**Files:**
- Create: `android/app/src/main/java/com/thinnytt/pocket/app/PocketLinkService.kt`, `ApprovalActionReceiver.kt`, `NotificationPermission.kt`
- Modify: `AndroidManifest.xml`, `PocketState.kt` (`watch(on: Boolean)`, `openFromExtras(page: String?, id: String?)`), `SettingsScreen.kt` (the four switches wired), `MainActivity.kt` (the extras of the intent read on create and on a new intent), `AndroidNotifier.kt` (the two actions of an approval), `values/strings.xml`, `values-fr/strings.xml`
- Test: `android/app/src/test/java/com/thinnytt/pocket/app/PocketLinkServiceTest.kt`, `ApprovalActionReceiverTest.kt`

**The service** (`PocketLinkService`):

```kotlin
class PocketLinkService : Service() {
  override fun onCreate()                      // NoticeChannels.create, the state of the process
  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int
  //   startForeground(ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
  //   PocketState.of(this).startLink(); START_STICKY; an intent with ACTION_STOP ends the watch
  companion object {
    const val ID = 41; const val ACTION_STOP = "com.thinnytt.pocket.app.LINK_STOP"
    /** Starts the watch: the preference goes on, the service is started from the foreground. */
    fun start(context: Context)
    /** Ends the watch: the preference goes off, the service stops, the link stops when the application is not in front. */
    fun stop(context: Context)
  }
}
```

The persistent notification: channel `link`, ongoing, no sound, the text `service_watching`,
a tap that opens the application, an action `service_stop` that sends `ACTION_STOP` to the
service (`FLAG_IMMUTABLE`). `TYPE_SPECIAL_USE` exists from API 34: under 34,
`startForeground(ID, notification)` alone (the minimum of the application is 26).

`PocketState.watch(on: Boolean)`: `prefs.setKeepLink(on)`; on: `PocketLinkService.start(appContext)`
and `startLink()`; off: `PocketLinkService.stop(appContext)`, and `stopLink()` when not resumed.
`unpair()` calls `watch(false)`.

**The receiver** (`ApprovalActionReceiver`, `android:exported="false"`, the actions
`com.thinnytt.pocket.app.APPROVAL_ALLOW` and `APPROVAL_DENY`): `onReceive` takes `goAsync()`,
runs on the scope of the state `state.sessions.resolve(approvalId, ALLOW or DENY)`, then
`notifier.cancel("<approvalId>|approval")` and finishes the pending result. When the daemon
answers 404 or 409 (the approval is already resolved): the notification is cancelled and
nothing is said. When it cannot be reached, or refuses otherwise: a notification on
`approvals` (`notice_action_failed`), then the pending result is finished.

**The permission** (`NotificationPermission.kt`): `@Composable fun rememberNotificationPermission(): () -> Unit`
gives a function that asks `POST_NOTIFICATIONS` on API 33 and later, and does nothing under
33 or when it is granted. Each of the four switches of the settings calls it when turned on.

**The extras of the intent**: `MainActivity` reads `page` and `id` in `onCreate` and in
`onNewIntent`, and calls `state.openFromExtras(page, id)`:

| `page` | What opens |
|---|---|
| `session` | the tab Sessions, then `SessionPage(id)` |
| `new_order` | `NewOrderPage` |
| `sessions`, `tasks` | the tab |
| absent or unknown | nothing |

**The manifest**: the three permissions with their comments; the service
(`android:exported="false"`, `android:foregroundServiceType="specialUse"`, and the property
`android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE` whose value says in words what the service
holds: a link kept open to the daemon of the owner, to tell him when a session ends, an
approval waits or a task fails); the receiver with its two actions.
`android:launchMode="singleTop"` on the activity, so a tap on a notification comes back to the
activity that runs.

**The words.**

| Name | English | French |
|---|---|---|
| `channel_sessions` | Sessions | Sessions |
| `channel_approvals` | Approvals | Approbations |
| `channel_tasks` | Scheduled tasks | Tâches planifiées |
| `channel_link` | The link | La liaison |
| `notice_session_ended` | %1$s ended | %1$s a terminé |
| `notice_session_failed` | %1$s failed | %1$s a échoué |
| `notice_session_title_fallback` | Session | Session |
| `notice_approval_title` | An approval waits | Une approbation attend |
| `notice_approval_text` | %1$s in %2$s | %1$s dans %2$s |
| `notice_task_failed` | The task %1$s failed | La tâche %1$s a échoué |
| `notice_action_failed` | The decision could not reach the daemon. Open the application to answer. | La décision n'a pas atteint le démon. Ouvrez l'application pour répondre. |
| `service_watching` | Watching the daemon | Surveillance du démon |
| `service_stop` | Stop watching | Arrêter la surveillance |

(`approval_allow` and `approval_deny` exist since plan 4: reused, not added.)

**Steps:**

- [ ] **Step 1: Failing tests.** Both under Robolectric.
  `PocketLinkServiceTest`:
  - `theServiceHoldsTheLinkAndSaysSo`: `buildService`, `create()`, `startCommand(null, 0, 1)`:
    the state reads `linkState == CONNECTED` (the scripted link opened), the service is in the
    foreground with the notification `ID`.
  - `stopEndsTheWatch`: `startCommand(ACTION_STOP)`: `keepLink` is false, the service stops.
  - `watchTurnsThePreferenceAndTheLinkTogether`: `state.watch(true)`: the preference is on and
    the link opens; `state.watch(false)`: both off.

  `ApprovalActionReceiverTest`:
  - `allowFromTheNotificationReachesTheDaemon`: `onReceive` with `APPROVAL_ALLOW`: one `POST`
    to `/api/approvals/<id>/resolve` with `"decision":"allow"`.
  - `anApprovalAlreadyAnsweredIsSilent`: the transport answers 409: no notification of failure.
  - `aDaemonUnreachableIsSaidInWords`: the transport throws no network: one notification on
    `approvals`.
  - `anApprovalCarriesItsTwoActions` (in `AndroidNotifierTest`): the notification has two actions.

  Run: `./gradlew :app:testDebugUnitTest`
  Expected: FAIL.

- [ ] **Step 2: The code.**

- [ ] **Step 3: Green.** Run: `./gradlew :app:testDebugUnitTest :app:assembleDebug :app:lintDebug`

- [ ] **Step 4: Commit.** `feat(link): le service qui garde la liaison et les actions d une notification`

---

### Task 3: The tile, the shortcuts, the widget and the link of pairing

**Files:**
- Create: `android/app/src/main/java/com/thinnytt/pocket/app/PocketTileService.kt`, `TileContent.kt`
- Create: `android/app/src/main/res/xml/shortcuts.xml`, `drawable/ic_shortcut_sessions.xml`, `drawable/ic_shortcut_tasks.xml`, `drawable/ic_shortcut_order.xml`, `drawable/ic_tile.xml`
- Modify: `AndroidManifest.xml` (the filter of `thinnytt://pair`, the tile service, the meta-data of the shortcuts), `MainActivity.kt` (`onPairingLink`, the toggle of the tile), `PocketState.kt` (`pairingFromLink(text: String)`), `widget/GlanceWidget.kt` (`WidgetTarget.intent(context, data)`), `values/strings.xml`, `values-fr/strings.xml`
- Test: `android/app/src/test/java/com/thinnytt/pocket/app/SurfacesTest.kt`

**The tile of the quick settings** (`PocketTileService : TileService`): `onStartListening` and
`onTileAdded` draw `TileContent.of(state)`:

```kotlin
data class TileContent(val subtitle: String, val active: Boolean) {
  companion object {
    /** The counts of the last glance as subtitle, or "Not paired"; active while the watch runs. */
    fun of(state: PocketState): TileContent
    /** What a tap does: NOT_PAIRED (open the pairing), START (turn the watch on), STOP (turn it off). */
    fun tap(state: PocketState): TileTap
  }
}
enum class TileTap { NOT_PAIRED, START, STOP }
```

`onClick`: `startActivityAndCollapse` the intent of `MainActivity` with the extra
`watch = toggle`; when not paired, the same intent opens the pairing. The service itself never
starts a foreground service: the activity does, from the foreground.

**The shortcuts** (`shortcuts.xml`, three static ones on the launcher activity): the new order
(`page = new_order`), the sessions (`page = sessions`), the tasks (`page = tasks`); each with
its icon and its label. `MainActivity` reads `page`.

**The widget**: `WidgetTarget.intent(context, data)` builds the intent of the tap: with a
session at work in the glance, `page = session` and its `id`; without, no extra (the home).
`GlanceWidget` uses it in `actionStartActivity(intent)`.

**The link of pairing**: the filter on `MainActivity` (`ACTION_VIEW`, `DEFAULT`, `BROWSABLE`,
`scheme thinnytt`, `host pair`); `MainActivity` calls `state.pairingFromLink(intent.data.toString())`
in `onCreate` and `onNewIntent`. `pairingFromLink`: a good link pairs at once; a refused one
writes `pairingError` (`pairing_link_not_a_link`, `error_bad_address` or
`pairing_error_bad_code` by the refusal) and moves to the pairing.

**The toggle of the tile**: `MainActivity` reads `watch = toggle` and calls
`state.watch(!AppPrefs.of(this).keepLink)`.

**The words.**

| Name | English | French |
|---|---|---|
| `tile_label` | ThinnyTT | ThinnyTT |
| `tile_not_paired` | Not paired | Non appairé |
| `shortcut_new_order_label` | New order | Nouvel ordre |
| `shortcut_sessions_label` | Sessions | Sessions |
| `shortcut_tasks_label` | Tasks | Tâches |
| `pairing_link_not_a_link` | This link does not pair a device. | Ce lien n'appaire pas d'appareil. |

**Steps:**

- [ ] **Step 1: Failing test.** `SurfacesTest` (Robolectric):
  - `theManifestDeclaresTheSurfaces`: `queryIntentActivities` on `thinnytt://pair?base=x`
    finds `MainActivity`; `getServiceInfo` of the tile service has the permission
    `android.permission.BIND_QUICK_SETTINGS_TILE`.
  - `threeShortcutsOpenTheirPages`: `resources.getXml(R.xml.shortcuts)` parsed: three
    shortcuts, whose intents carry `page` = `new_order`, `sessions`, `tasks`.
  - `theTileSaysTheCountsAndFollowsTheWatch`: `TileContent.of(state)` with the glance of the
    specimen: the subtitle is the counts text of the specimen, `active` false; with
    `keepLink` true: `active` true; unpaired: the subtitle `tile_not_paired` and the tap
    `NOT_PAIRED`; then `START`, then `STOP`.
  - `theWidgetOpensTheSessionAtWork`: with a running session in the glance: the intent carries
    `page = session` and its id; without: no extra.
  - `theExtrasOpenTheirPages`: `openFromExtras("session", "a")` opens the tab Sessions and its
    page; `("new_order", null)` the new order; `("sessions", null)` the tab.
  - `aPairingLinkPairsAndABadOneIsSaidInWords`: with Compose (`createEmptyComposeRule`), the
    activity launched with the intent `thinnytt://pair?base=...&code=123456` and the transport
    answering `/pair`: the home is drawn; with a code of five digits: the pairing is drawn with
    `pairing_error_bad_code`.

  Run: `./gradlew :app:testDebugUnitTest`
  Expected: FAIL.

- [ ] **Step 2: The code.**

- [ ] **Step 3: Green.** Run: `./gradlew :app:testDebugUnitTest :app:assembleDebug :app:lintDebug`

- [ ] **Step 4: Commit.** `feat(link): la tuile, les raccourcis, le widget et le lien d appairage`

---

### Task 4: The whole check, the push, the pull request

- [ ] From `android/`, with `JAVA_HOME` and `ANDROID_HOME` set:
  `./gradlew :core:testDebugUnitTest :app:testDebugUnitTest :wear:testDebugUnitTest :app:assembleDebug :wear:assembleDebug :app:lintDebug :wear:lintDebug`
  then `./gradlew --stop`. Expected: every suite green. Lint warnings on the type `specialUse`
  or on `POST_NOTIFICATIONS` are answered by the comments of the manifest, never silenced.
- [ ] `git push -u origin feat/link-notify`, `gh pr create` into `main`: the title
  `feat(link): les notifications, la surveillance continue et les surfaces d android`, the body
  in French.
- [ ] The implementer reports the number of the pull request and the outputs. The controller
  reviews the branch whole, then merges.
