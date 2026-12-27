package com.thinnytt.pocket.app

import android.content.ComponentName
import android.content.Context
import android.service.quicksettings.TileService
import android.util.Log
import androidx.annotation.VisibleForTesting
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateList
import com.thinnytt.pocket.app.widget.GlanceWidget
import com.thinnytt.pocket.core.DaemonClient
import com.thinnytt.pocket.core.DaemonError
import com.thinnytt.pocket.core.DaemonEvent
import com.thinnytt.pocket.core.DaemonLink
import com.thinnytt.pocket.core.Glance
import com.thinnytt.pocket.core.GlanceClient
import com.thinnytt.pocket.core.GlanceError
import com.thinnytt.pocket.core.GlanceLanguage
import com.thinnytt.pocket.core.LinkState
import com.thinnytt.pocket.core.PairedStore
import com.thinnytt.pocket.core.Pairing
import com.thinnytt.pocket.core.PairingError
import com.thinnytt.pocket.core.PairingLink
import com.thinnytt.pocket.core.PairingLinkParts
import com.thinnytt.pocket.core.PairingResult
import java.util.Locale
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/**
 * Runs a block that may fail: its failure is returned, while the cancellation of the
 * coroutine is never swallowed.
 */
private inline fun <T> guarded(block: () -> T): Result<T> {
  return runCatching(block).onFailure { error -> if (error is CancellationException) throw error }
}

/** What the application shows at the moment. */
sealed interface Screen {
  data object Loading : Screen
  data object Pairing : Screen
  data object Main : Screen
}

/** The tabs of the bottom bar, in the order they stand in. */
enum class PocketTab(val label: Int) {
  HOME(R.string.tab_home),
  SESSIONS(R.string.tab_sessions),
  TASKS(R.string.tab_tasks),
  ASSISTANT(R.string.tab_assistant),
}

/** A page that opens whole over the tabs. */
sealed interface Page {
  data class SessionPage(val id: String) : Page
  data object NewOrderPage : Page
  data class TaskPage(val id: String) : Page
  data object SettingsPage : Page
}

/** What a model needs from the application. */
interface DaemonAccess {

  /** The client of the daemon at work, or null when this device is not paired. */
  fun client(): DaemonClient?

  /** The daemon refused the token of the device: the application forgets it and returns to the pairing. */
  suspend fun revoked()
}

/** Why the widget has nothing to draw: the device was revoked, or the daemon is away. */
enum class WidgetFailure { REFUSED, UNREACHABLE }

/** What the widget draws, after one read of the glance. */
sealed interface WidgetGlance {
  data object NotPaired : WidgetGlance
  data class Content(val glance: Glance) : WidgetGlance
  data class Failed(val failure: WidgetFailure) : WidgetGlance
}

/** The language of the counts texts, from the language of the device. */
fun glanceLanguage(): GlanceLanguage {
  return if (Locale.getDefault().language == "fr") GlanceLanguage.FRENCH else GlanceLanguage.ENGLISH
}

/**
 * The state of the application, shared by the activity and by the widget: the store of the
 * device, the screen on display, the tabs and the pages over them, the link to the daemon,
 * the last glance read and the words of the last error. One instance per process, held by
 * [PocketApplication]; the tests install theirs with [install].
 */
class PocketState internal constructor(
  /** The context of the process, for the words: the tile reads it without a Context of its own. */
  internal val appContext: Context,
  val deps: PocketDeps,
) : DaemonAccess {

  companion object {

    @Volatile
    private var instance: PocketState? = null

    /** The one state of the process, built on the pieces of the device. */
    fun of(context: Context): PocketState {
      instance?.let { shared -> return shared }
      synchronized(this) {
        instance?.let { shared -> return shared }
        return PocketState(context.applicationContext, PocketDeps.device(context))
          .also { shared -> instance = shared }
      }
    }

    /** How long a read of the glance that failed keeps the tile from asking another one. */
    private const val GLANCE_RETRY_MS = 15_000L

    /**
     * For the tests of the application: puts a state built with fakes in the place of the
     * one of the process, and closes the one before.
     */
    @VisibleForTesting
    internal fun install(state: PocketState) {
      instance?.close()
      instance = state
    }
  }

  /**
   * The store of the device, or null when the secure store of this device cannot be opened
   * (a corrupted Android KeyStore): the application then opens on its pairing, says so in
   * [storeError], and writes nothing.
   */
  private val store: PairedStore? = deps.store

  /** The words of a store that cannot be opened, or null when it opened. */
  private val storeError: String? = deps.storeError

  /** Every write of the state happens in a coroutine of this scope. */
  val scope: CoroutineScope = CoroutineScope(SupervisorJob() + deps.dispatcher)

  val prefs: AppPrefs = AppPrefs.of(appContext)

  /**
   * The sessions of the Mac: the lists, the approvals that wait, the sessions read whole
   * with their stream. The events of the link are handed to it, the reads of [refresh]
   * carry its list, and a refusal or an unpairing forgets everything it holds. Its scope is
   * the one of the state: everything the model asks on its own dies with the state.
   */
  val sessions: SessionsModel = SessionsModel(this, deps.notifier, this::messageOf, scope)

  /**
   * The scheduled tasks of the Mac and their runs: the events of the link keep them fresh,
   * the reads of [refresh] carry their lists, and a refusal or an unpairing forgets
   * everything it holds.
   */
  val tasks: TasksModel = TasksModel(this, deps.notifier, this::messageOf)

  /**
   * The thread of the assistant, its reply as it streams, and the voice of the device
   * reading the replies of an order spoken.
   */
  val assistant: AssistantModel = AssistantModel(
    this,
    deps.speaker,
    { prefs.voiceReplies },
    this::voiceWords,
    this::messageOf,
  )

  /** The pages open over the tabs; the last is the page on display. */
  val stack: SnapshotStateList<Page> = mutableStateListOf()

  var screen: Screen by mutableStateOf(Screen.Loading)
    private set
  var tab: PocketTab by mutableStateOf(PocketTab.HOME)
    private set
  var linkState: LinkState by mutableStateOf(LinkState.OFF)
    private set

  /** True between onResume and onPause. */
  var resumed: Boolean by mutableStateOf(false)
    private set
  var pairedAddress: String? by mutableStateOf(null)
    private set
  var deviceName: String? by mutableStateOf(null)
    private set
  var pairingError: String? by mutableStateOf(null)
    private set

  /** The pairing form, as the screen of pairing shows it and the user edits it. */
  var pairingAddress: String by mutableStateOf("")
  var pairingCode: String by mutableStateOf("")
  var pairingName: String by mutableStateOf("")

  var glanceError: String? by mutableStateOf(null)
    private set
  var glance: Glance? by mutableStateOf(null)
    private set

  /** When the last read of the glance failed, in milliseconds; null when it succeeded or none ran. */
  @Volatile
  var glanceFailedAt: Long? = null
    private set
  var busy: Boolean by mutableStateOf(false)
    private set

  val top: Page? get() = stack.lastOrNull()

  /** The read in flight: a second ask while one runs gives no second read. */
  private var refreshJob: Job? = null

  /** The re-read asked by the events of the link, three seconds after the last event. */
  private var glanceJob: Job? = null

  /** The loop that reads again while the link is down. */
  private var pollingJob: Job? = null

  /**
   * The generation of the reads: [forgetInFlightReads] moves it, and a read that comes
   * back after the move writes nothing, even when the cancel could not stop it in time
   * (a blocking call that is already past its suspension).
   */
  @Volatile
  private var readGeneration = 0L

  /**
   * Cancels the reads that run beside the pairing: the read of the moment, the re-read
   * asked by the events of the link and the loop that reads while the link is down.
   * Nothing of them has a reason once the token is gone, and a re-read asked by events
   * must not fire over a new pairing. The generation moves as well, so a read already
   * back that the cancel cannot stop writes nothing (see [refresh]).
   */
  @Synchronized
  private fun forgetInFlightReads() {
    readGeneration += 1
    if (refreshJob?.isActive == true) {
      refreshJob?.cancel()
      // The read of the moment owned the flag: a stale read writes nothing, so the one
      // who forgot it clears the flag in its place.
      busy = false
    }
    refreshJob = null
    glanceJob?.cancel()
    glanceJob = null
    stopPolling()
  }

  /** The link to the daemon, when it runs. Volatile: the handler of a frame reads it from
   * the thread of the socket, the writes happen under [startLink] and [stopLink]. */
  @Volatile
  private var link: DaemonLink? = null

  init {
    scope.launch {
      val deviceStore = store
      if (deviceStore == null) {
        screen = Screen.Pairing
        pairingError = storeError
        return@launch
      }
      val base = guarded { deviceStore.readActiveBase() }.getOrNull()
      if (base.isNullOrEmpty() || guarded { deviceStore.read(base) }.getOrNull().isNullOrEmpty()) {
        screen = Screen.Pairing
        return@launch
      }
      pairedAddress = base
      deviceName = guarded { deviceStore.readName(base) }.getOrNull()
      screen = Screen.Main
      // The activity may already be on the screen (a start by the launcher): the entry
      // actions of the screen run the same way as onResume runs them. A start by the
      // widget alone reads nothing: the widget reads by its own way, as before.
      if (resumed) {
        refresh()
      }
      // A process restarted for the service of the watch alone (resumed false, the watch
      // on) opens its link again once the address and the token are back, with its loop of
      // polling: the notification of the service watches a link that is really up.
      if (resumed || prefs.keepLink) {
        startLink()
        startPolling()
      }
    }
  }

  /** The client of the daemon at work: a new client on the paired address, a new transport each time. */
  override fun client(): DaemonClient? {
    val base = pairedAddress ?: return null
    val deviceStore = store ?: return null
    return DaemonClient(base, deviceStore, deps.transport())
  }

  /**
   * Pairs from a link of pairing (`thinnytt://pair`): a good link pairs at once. A refused
   * one says why in words on the page of pairing, and never crashes: not a link, a bad
   * address, or a bad code.
   */
  fun pairingFromLink(text: String) {
    val parts = PairingLink.parse(text)
    if (parts == null) {
      pairingError = when (PairingLink.refusal) {
        PairingLink.Refusal.NOT_A_LINK -> appContext.getString(R.string.pairing_link_not_a_link)
        PairingLink.Refusal.BAD_ADDRESS -> appContext.getString(R.string.error_bad_address)
        PairingLink.Refusal.BAD_CODE -> appContext.getString(R.string.pairing_error_bad_code)
        null -> appContext.getString(R.string.pairing_link_not_a_link)
      }
      screen = Screen.Pairing
      return
    }
    pairWithLink(parts)
  }

  /** Pairs this device and opens the main screen when the daemon answers, with the link. */
  fun pair(address: String, code: String, name: String) {
    val base = address.trim()
    scope.launch {
      val deviceStore = store
      if (deviceStore == null) {
        pairingError = storeError
        return@launch
      }
      busy = true
      pairingError = null
      // The reason of a return to the pairing (a token revoked) is old once a new one starts.
      glanceError = null
      glanceFailedAt = null
      var paired = false
      try {
        val result = Pairing.pair(base, code.trim(), name, deps.transport())
        if (!keep(result, base, deviceStore)) {
          pairingError = appContext.getString(R.string.error_store_write)
          return@launch
        }
        paired = true
        pairedAddress = base
        deviceName = result.deviceName
        screen = Screen.Main
        refresh()
      } catch (error: PairingError) {
        pairingError = messageOf(error)
      } catch (error: CancellationException) {
        throw error
      } catch (error: Exception) {
        // A failure nobody named (a store that throws, a request the device refuses): said
        // in words, never a crash of the application.
        pairingError = appContext.getString(R.string.pairing_error_unexpected)
      } finally {
        busy = false
      }
      if (paired) {
        // On its own: a request the library drops is asked again later (see
        // [GlanceWidget.update]), and the pairing must not wait for it.
        scope.launch { requestWidgetUpdate() }
        startLink()
        startPolling()
      }
    }
  }

  /**
   * Fills the pairing form with the parts of a pairing link, then pairs: a pairing the
   * daemon refuses leaves a form the user can correct and send again.
   */
  fun pairWithLink(parts: PairingLinkParts) {
    pairingAddress = parts.base
    pairingCode = parts.code
    pairingName = parts.name ?: ""
    pair(parts.base, parts.code, parts.name ?: "")
  }

  /** Forgets the token, the link and the glance; the watch goes off; back to the pairing. */
  fun unpair() {
    scope.launch {
      stopLink()
      forgetInFlightReads()
      val deviceStore = store
      if (deviceStore != null) {
        guarded {
          deviceStore.readActiveBase()?.let { base -> deviceStore.erase(base) }
          deviceStore.eraseActiveBase()
        }
      }
      watch(false)
      pairedAddress = null
      deviceName = null
      glance = null
      glanceError = null
      glanceFailedAt = null
      pairingError = null
      sessions.clear()
      tasks.clear()
      assistant.clear()
      stack.clear()
      screen = Screen.Pairing
      requestWidgetUpdate()
    }
  }

  /** The daemon refused the token of the device: it is forgotten, the pairing is next. */
  override suspend fun revoked() {
    stopLink()
    forgetInFlightReads()
    val deviceStore = store
    if (deviceStore != null) {
      guarded {
        deviceStore.readActiveBase()?.let { base -> deviceStore.erase(base) }
        deviceStore.eraseActiveBase()
      }
    }
    pairedAddress = null
    deviceName = null
    glance = null
    sessions.clear()
    tasks.clear()
    assistant.clear()
    stack.clear()
    screen = Screen.Pairing
    glanceError = appContext.getString(R.string.glance_error_refused)
    // The widget of the home screen must stop drawing the counts of a refused token.
    requestWidgetUpdate()
  }

  /** Reads the glance again. A refusal forgets the token and returns to the pairing. */
  @Synchronized
  fun refresh() {
    if (refreshJob?.isActive == true) {
      return
    }
    refreshJob = scope.launch {
      if (store == null) {
        screen = Screen.Pairing
        return@launch
      }
      busy = true
      // The pairing may be forgotten while this read runs: the generation taken now says
      // whether the answer below still speaks for the pairing on screen.
      val generation = readGeneration
      var changed = false
      try {
        val reader = client()
        if (reader == null) {
          screen = Screen.Pairing
        } else {
          val read = reader.glance()
          if (generation == readGeneration) {
            glanceError = null
            glanceFailedAt = null
            glance = read
            changed = true
            // The lists of the sessions and of the tasks follow the glance: a refusal or a
            // failure of them is handled by the models themselves, each on its own line of
            // words.
            sessions.refresh()
            tasks.refresh()
          }
        }
      } catch (error: DaemonError.Refused) {
        // The owner revoked this device on the Mac: the token opens nothing any more. A
        // read whose pairing changed while it ran (see [forgetInFlightReads]) says nothing.
        if (generation == readGeneration) {
          revoked()
          changed = true
        }
      } catch (error: DaemonError) {
        if (generation == readGeneration) {
          glanceError = messageOf(error)
          glanceFailedAt = System.currentTimeMillis()
          changed = true
        }
      } catch (error: CancellationException) {
        throw error
      } catch (error: Exception) {
        // A failure of the store itself (a file that cannot be read): said in words, never
        // a crash.
        if (generation == readGeneration) {
          glanceError = appContext.getString(R.string.error_store_unavailable)
          glanceFailedAt = System.currentTimeMillis()
          changed = true
        }
      } finally {
        // A stale read touches nothing: the one who forgot it reset busy, and a newer
        // read owns the flag and the job now.
        if (generation == readGeneration) {
          busy = false
          // The read is over: an ask that comes while the widget is waited for below still reads.
          refreshJob = null
          // The widget of the home screen and the tile of the quick settings draw what
          // this read changed.
          if (changed) {
            requestWidgetUpdate()
            requestTileUpdate()
          }
        }
      }
    }
  }

  /**
   * Whether a read on demand (the tile of the quick settings) may run now. A read that failed
   * is not asked again at once: the failure draws the tile, which makes the system listen to
   * it again, and without this gate a daemon that is down would be read without end while the
   * panel is open. The gate opens again after [GLANCE_RETRY_MS], the period of the polling.
   */
  fun glanceReadWanted(): Boolean {
    val failedAt = glanceFailedAt ?: return true
    return System.currentTimeMillis() - failedAt >= GLANCE_RETRY_MS
  }

  /** Reads again when the activity comes back, and keeps the link while it shows. */
  fun onResume() {
    resumed = true
    if (screen == Screen.Main) {
      refresh()
      startLink()
      startPolling()
      // The watch re-aligns: a service the system stopped while the application was closed
      // is started again, from the foreground. A start on a service that runs is harmless,
      // and "watch on" always means "service there" once the application has been opened.
      if (prefs.keepLink) {
        PocketLinkService.start(appContext)
      }
    }
  }

  /** The activity went away: the polling stops, and the link too unless the watch keeps it. */
  fun onPause() {
    resumed = false
    stopPolling()
    if (!prefs.keepLink) {
      stopLink()
    }
  }

  /**
   * Turns the watch on or off: the preference, the service and the link move together. On,
   * the service of the watch is started (from the foreground of the application alone: a
   * switch of the settings, or the activity the tile opens) and the link opens at once. Off,
   * the service stops, and the link stops too unless the application is in front (it keeps
   * its link while it shows, and [onPause] stops it).
   */
  fun watch(on: Boolean) {
    // Nothing can be watched: no preference, no service, no link. The tile says "Not
    // paired" and opens the pairing.
    if (on && pairedAddress == null) {
      return
    }
    prefs.setKeepLink(on)
    if (on) {
      PocketLinkService.start(appContext)
      startLink()
    } else {
      PocketLinkService.stop(appContext)
      if (!resumed) {
        stopLink()
      }
    }
  }

  /**
   * Opens what the extras of an intent name: the tap of a notification, and, later, a
   * shortcut or the widget. An absent or unknown page opens nothing, and the call is safe
   * before the first read of the glance: it moves the tabs and the pages alone, and reads
   * nothing from the daemon.
   */
  fun openFromExtras(page: String?, id: String?) {
    when (page) {
      PAGE_SESSION -> {
        selectTab(PocketTab.SESSIONS)
        if (id != null) {
          open(Page.SessionPage(id))
        }
      }
      PAGE_NEW_ORDER -> open(Page.NewOrderPage)
      PAGE_SESSIONS -> selectTab(PocketTab.SESSIONS)
      PAGE_TASKS -> selectTab(PocketTab.TASKS)
      else -> Unit
    }
  }

  /**
   * Opens the link to the daemon. Nothing happens when no address is paired or a link
   * already runs. Guarded: it is entered from the main thread (onResume) and from the
   * coroutines of the scope (pair, init), and two entries must not open two links.
   */
  @Synchronized
  fun startLink() {
    if (link != null) {
      return
    }
    val base = pairedAddress ?: return
    val deviceStore = store ?: return
    val opened = DaemonLink(base, deviceStore, deps.linkFactory)
    opened.onStateChange = { state ->
      linkState = state
      if (state == LinkState.REFUSED) {
        scope.launch { revoked() }
      }
    }
    opened.onEvent = { event ->
      // Every event keeps the sessions, the tasks and the thread of the assistant fresh,
      // and any of them may change what the glance shows: the models and the words of the
      // consumer hop on the scope of the state, never on the thread of the socket. The
      // link at work is captured when the frame arrives: an event of a link that is no
      // longer the one at work when its coroutine runs (an unpairing, a refused token, a
      // new pairing) writes nothing.
      val mine = link
      scope.launch {
        if (link != mine) {
          return@launch
        }
        sessions.apply(event)
        tasks.apply(event)
        assistant.apply(event)
        glanceChanged()
      }
    }
    link = opened
    opened.start(scope)
  }

  /** Closes the link and the socket it holds. Guarded against [startLink] on another thread. */
  @Synchronized
  fun stopLink() {
    link?.stop()
    link = null
  }

  /**
   * Reads again every fifteen seconds while the link is down. Guarded: it is entered from
   * the main thread (onResume) and from the coroutines of the scope (pair, init), and two
   * entries must not start two loops.
   */
  @Synchronized
  private fun startPolling() {
    if (pollingJob?.isActive == true) {
      return
    }
    pollingJob = scope.launch {
      while (isActive) {
        delay(15_000)
        if (linkState != LinkState.CONNECTED) {
          refresh()
        }
      }
    }
  }

  /** Stops the loop that reads while the link is down. Guarded against [startPolling] on another thread. */
  @Synchronized
  private fun stopPolling() {
    pollingJob?.cancel()
    pollingJob = null
  }

  /** An event came from the link: the glance is read again, three seconds after the last event. */
  private fun glanceChanged() {
    glanceJob?.cancel()
    glanceJob = scope.launch {
      delay(3_000)
      refresh()
    }
  }

  /** Shows a tab: the pages open over it are closed. */
  fun selectTab(tab: PocketTab) {
    stack.clear()
    this.tab = tab
  }

  /** Opens a page whole over the tabs. */
  fun open(page: Page) {
    stack.add(page)
  }

  /** Comes back one page. False when no page was open: the activity then returns to the Home tab, or finishes. */
  fun back(): Boolean {
    if (stack.isEmpty()) {
      return false
    }
    stack.removeAt(stack.size - 1)
    return true
  }

  /**
   * One action of the sessions, run on the scope of the state: the screens stay out of
   * coroutines. A refusal or a failure of the daemon lands in the words of the model
   * ([SessionsModel.error]), which the screens show where they stand.
   */
  fun onSessions(action: suspend SessionsModel.() -> Unit) {
    scope.launch { sessions.action() }
  }

  /**
   * One action of the tasks, run on the scope of the state: the screens stay out of
   * coroutines. A refusal or a failure of the daemon lands in the words of the model
   * ([TasksModel.error]), which the screens show where they stand.
   */
  fun onTasks(action: suspend TasksModel.() -> Unit) {
    scope.launch { tasks.action() }
  }

  /**
   * One action of the assistant, run on the scope of the state: the same road as the
   * sessions and the tasks. A refusal or a failure of the daemon lands in the words of the
   * model ([AssistantModel.error]), which the screen shows where it stands.
   */
  fun onAssistant(action: suspend AssistantModel.() -> Unit) {
    scope.launch { assistant.action() }
  }

  /** The words of an error of the daemon, through DaemonWords. */
  fun messageOf(error: DaemonError): String {
    return when (error) {
      is DaemonError.Rejected -> appContext.getString(R.string.error_rejected, error.status, error.reason)
      is DaemonError.Failed -> appContext.getString(R.string.error_rejected, error.status, error.reason)
      else -> appContext.getString(wordOf(error))
    }
  }

  /** The words of a device that has no voice to read the replies. */
  private fun voiceWords(): String {
    return appContext.getString(R.string.voice_no_speaker)
  }

  /** The words of an error of the pairing. */
  private fun messageOf(error: PairingError): String {
    return when (error) {
      PairingError.BadCode -> appContext.getString(R.string.pairing_error_bad_code)
      PairingError.BadAddress -> appContext.getString(R.string.error_bad_address)
      PairingError.Refused -> appContext.getString(R.string.pairing_error_refused)
      PairingError.TooManyAttempts -> appContext.getString(R.string.pairing_error_too_many)
      is PairingError.Rejected -> appContext.getString(R.string.pairing_error_rejected, error.status)
      PairingError.NoNetwork -> appContext.getString(R.string.error_no_network)
      PairingError.UntrustedCertificate -> appContext.getString(R.string.error_untrusted_certificate)
      PairingError.Unreachable -> appContext.getString(R.string.error_unreachable)
      PairingError.Cancelled -> appContext.getString(R.string.error_unreachable)
      PairingError.Unreadable -> appContext.getString(R.string.error_unreadable)
    }
  }

  /**
   * One read of the glance for the widget: the content, the reason nothing can be drawn,
   * or nothing at all when no token is kept.
   */
  suspend fun widgetGlance(): WidgetGlance {
    val deviceStore = store ?: return WidgetGlance.NotPaired
    return try {
      val base = deviceStore.readActiveBase()
      if (base.isNullOrEmpty() || deviceStore.read(base).isNullOrEmpty()) {
        WidgetGlance.NotPaired
      } else {
        WidgetGlance.Content(GlanceClient(base, deviceStore).glance())
      }
    } catch (error: GlanceError.Refused) {
      // Forgotten here as the activity forgets it, so the next draw of the widget asks for
      // a pairing instead of the old counts.
      guarded { forget(deviceStore) }
      WidgetGlance.Failed(WidgetFailure.REFUSED)
    } catch (error: GlanceError) {
      WidgetGlance.Failed(WidgetFailure.UNREACHABLE)
    } catch (error: CancellationException) {
      throw error
    } catch (error: Exception) {
      WidgetGlance.Failed(WidgetFailure.UNREACHABLE)
    }
  }

  /** Cancels the scope: the tests and install() call it. */
  fun close() {
    stopLink()
    scope.cancel()
  }

  /**
   * Asks the launcher to draw the widget again. A widget that cannot be asked (none placed,
   * a launcher that refuses) is said in the log and never a crash: the widget is not why
   * the application runs.
   */
  private suspend fun requestWidgetUpdate() {
    runCatching { GlanceWidget.update(appContext) }.onFailure { error ->
      // Said in the log, never a crash: the widget is not why the application runs.
      Log.w("PocketState", "the widget could not be asked to update", error)
      if (error is CancellationException) throw error
    }
  }

  /**
   * Asks the system to listen to the tile of the quick settings again, so it draws what
   * this read brought. A request that cannot be asked is said in the log, never a crash:
   * like the widget, the tile is not why the application runs.
   */
  private suspend fun requestTileUpdate() {
    runCatching {
      TileService.requestListeningState(appContext, ComponentName(appContext, PocketTileService::class.java))
    }.onFailure { error ->
      // Said in the log, never a crash: the tile is not why the application runs.
      Log.w("PocketState", "the tile could not be asked to redraw", error)
      if (error is CancellationException) throw error
    }
  }

  /**
   * Keeps the answer of the pairing: the sealed token, the address at work, the name. A
   * write that fails leaves nothing of this attempt, and the pairing reads as not done (the
   * contract of the store); the pairing before, if there was one, is left as it was.
   */
  private suspend fun keep(result: PairingResult, base: String, deviceStore: PairedStore): Boolean {
    val previous = guarded { deviceStore.readActiveBase() }.getOrNull()
    val kept = guarded {
      deviceStore.write(result.deviceToken, base)
      deviceStore.writeActiveBase(base)
      result.deviceName?.let { deviceName -> deviceStore.writeName(base, deviceName) }
    }
    if (kept.isFailure) {
      guarded { deviceStore.erase(base) }
      return false
    }
    // One daemon at a time on a device: the token of the address paired before is forgotten.
    if (previous != null && previous != base) {
      guarded { deviceStore.erase(previous) }
    }
    return true
  }

  /** Forgets the token of the address at work, and the glance that came with it. */
  private suspend fun forget(deviceStore: PairedStore) {
    deviceStore.readActiveBase()?.let { base -> deviceStore.erase(base) }
    deviceStore.eraseActiveBase()
    glance = null
  }
}
