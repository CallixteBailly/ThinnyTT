package com.thinnytt.pocket.wear

import android.content.Context
import android.os.SystemClock
import android.util.Log
import androidx.annotation.VisibleForTesting
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateList
import androidx.wear.tiles.TileService
import com.thinnytt.pocket.core.Approval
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
import com.thinnytt.pocket.core.PairingResult
import com.thinnytt.pocket.core.SessionSummary
import com.thinnytt.pocket.core.model.DaemonAccess
import com.thinnytt.pocket.core.model.SessionListener
import com.thinnytt.pocket.core.model.SessionsModel
import com.thinnytt.pocket.wear.tile.GlanceTileService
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

/** What the application of the watch shows at the moment. */
sealed interface Screen {
  data object Loading : Screen
  data object Pairing : Screen
  data object Main : Screen
}

/**
 * What the tile and the complication read: one read of the glance, or the reason nothing
 * can be drawn. [Refused] means the token stopped working; the state has already erased it,
 * so the next read reads [NotPaired].
 */
sealed interface GlanceRead {
  data object NotPaired : GlanceRead
  data object Unreachable : GlanceRead
  data object Refused : GlanceRead
  data class Content(val glance: Glance) : GlanceRead
}

/** The language of the counts texts, from the language of the device. */
fun glanceLanguage(): GlanceLanguage {
  return if (Locale.getDefault().language == "fr") GlanceLanguage.FRENCH else GlanceLanguage.ENGLISH
}

/**
 * The listener of the model of the sessions on the watch: nothing. The watch notifies
 * nobody; its tile says the counts, and reads them on the glance alone.
 */
private val silentListener = object : SessionListener {
  override fun turnEnded(session: SessionSummary) {}
  override fun approvalWaiting(approval: Approval, sessionTitle: String) {}
  override fun approvalAnswered(approvalId: String) {}
}

/**
 * The state of the application of the watch: the store of the watch, the screen on
 * display, the pages open over the home, the link to the daemon, the model of the
 * sessions and the last glance read. One instance per process, held by [of]; the tests
 * install theirs with [install]. It pairs on its own, with its own six digit code and its
 * own token in its own store; the activity, the tile and the complication share one
 * instance.
 */
class WearState internal constructor(
  private val appContext: Context,
  val deps: WearDeps,
) : DaemonAccess {

  companion object {

    @Volatile
    private var instance: WearState? = null

    /** How long the tile and the complication give the last glance again instead of reading. */
    private const val SURFACE_CACHE_MILLIS = 60_000L

    /** The one state of the process, built on the pieces of the watch. */
    fun of(context: Context): WearState {
      instance?.let { shared -> return shared }
      synchronized(this) {
        instance?.let { shared -> return shared }
        return WearState(context.applicationContext, WearDeps.device(context))
          .also { shared -> instance = shared }
      }
    }

    /**
     * For the tests of the watch: puts a state built with fakes in the place of the one
     * of the process, and closes the one before.
     */
    @VisibleForTesting
    internal fun install(state: WearState) {
      instance?.close()
      instance = state
    }
  }

  /**
   * The store of the watch, or null when the secure store of this watch cannot be opened
   * (a corrupted Android KeyStore): the watch then opens on its pairing, says so in
   * [storeError], and writes nothing.
   */
  private val store: PairedStore? = deps.store

  /** The words of a store that cannot be opened, or null when it opened. */
  private val storeError: String? = deps.storeError

  /** Every write of the state happens in a coroutine of this scope. */
  val scope: CoroutineScope = CoroutineScope(SupervisorJob() + deps.dispatcher)

  /**
   * The sessions of the Mac, as the model of the core holds them: the lists, the
   * approvals that wait, the sessions read whole with their stream. The events of the
   * link are handed to it, and its scope is the one of the state: everything the model
   * asks on its own dies with the state.
   */
  val sessions: SessionsModel = SessionsModel(this, silentListener, this::messageOf, scope)

  /** The pages open over the home; the last is the page on display. */
  val stack: SnapshotStateList<WearPage> = mutableStateListOf()

  var screen: Screen by mutableStateOf(Screen.Loading)
    private set
  var linkState: LinkState by mutableStateOf(LinkState.OFF)
    private set

  /** True between onResume and onPause. */
  var resumed: Boolean by mutableStateOf(false)
    private set
  var pairedAddress: String? by mutableStateOf(null)
    private set
  var pairingError: String? by mutableStateOf(null)
    private set
  var glanceError: String? by mutableStateOf(null)
    private set
  var glance: Glance? by mutableStateOf(null)
    private set
  var busy: Boolean by mutableStateOf(false)
    private set

  val top: WearPage? get() = stack.lastOrNull()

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

  /** The last glance read and when it came, given again to the tile and the complication. */
  @Volatile
  private var lastContent: Pair<Glance, Long>? = null

  /**
   * The page a launcher or a tile asked for, and not answered yet. Volatile: written on
   * the main thread when the activity is created, read on the lane of the state.
   */
  @Volatile
  private var askedPage: String? = null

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
      screen = Screen.Main
      // The activity may already be on the screen (a start by the launcher): the entry
      // actions of the screen run the same way as onResume runs them. A start by a tile
      // or a complication alone reads nothing: the surfaces read by their own way, as
      // before.
      if (resumed) {
        refresh()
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

  /** Pairs this watch and opens the home when the daemon answers, with the link. */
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
      var paired = false
      try {
        val result = Pairing.pair(base, code.trim(), name, deps.transport())
        if (!keep(result, base, deviceStore)) {
          pairingError = appContext.getString(R.string.error_store_write)
          return@launch
        }
        paired = true
        pairedAddress = base
        screen = Screen.Main
        refresh()
      } catch (error: PairingError) {
        pairingError = messageOf(error)
      } catch (error: CancellationException) {
        throw error
      } catch (error: Exception) {
        // A failure nobody named (a store that throws, a request the watch refuses): said
        // in words, never a crash of the application.
        pairingError = appContext.getString(R.string.pairing_error_unexpected)
      } finally {
        busy = false
      }
      if (paired) {
        // On its own: a request the system drops is asked again later (see
        // [requestTileUpdate]), and the pairing must not wait for it.
        scope.launch { requestTileUpdate() }
        startLink()
        startPolling()
      }
    }
  }

  /**
   * The daemon refused the token of the watch: it is forgotten, the pairing is next. The
   * whole is not atomic: an onResume landing between the stop of the link and the erasing
   * of the address can open a link on the token being erased, and its REFUSED state then
   * revokes again. The shape of the telephone, narrow and self-correcting: the second
   * revoke erases the same token and returns to the pairing.
   */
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
    glance = null
    lastContent = null
    sessions.clear()
    stack.clear()
    screen = Screen.Pairing
    glanceError = appContext.getString(R.string.glance_error_refused)
    // The tile and the complication must stop drawing the counts of a refused token.
    requestTileUpdate()
  }

  /** Reads the glance again, then the sessions. A refusal forgets the token and returns to the pairing. */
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
            glance = read
            lastContent = read to SystemClock.elapsedRealtime()
            changed = true
            // The list of the sessions follows the glance: a refusal or a failure of it is
            // handled by the model itself, on its own line of words.
            sessions.refresh()
            // The page a tile or a launcher asked for is honored once, at the end of the
            // first read that succeeds once the application is in front: the model then
            // knows what waits.
            if (resumed) {
              honorAskedPage()
            }
          }
        }
      } catch (error: DaemonError.Refused) {
        // The owner revoked this watch on the Mac: the token opens nothing any more. A
        // read whose pairing changed while it ran (see [forgetInFlightReads]) says nothing.
        if (generation == readGeneration) {
          revoked()
          changed = true
        }
      } catch (error: DaemonError) {
        if (generation == readGeneration) {
          glanceError = messageOf(error)
          changed = true
        }
      } catch (error: CancellationException) {
        throw error
      } catch (error: Exception) {
        // A failure of the store itself (a file that cannot be read): said in words, never
        // a crash.
        if (generation == readGeneration) {
          glanceError = appContext.getString(R.string.error_store_unavailable)
          changed = true
        }
      } finally {
        // A stale read touches nothing: the one who forgot it reset busy, and a newer
        // read owns the flag and the job now.
        if (generation == readGeneration) {
          busy = false
          // The read is over: an ask that comes while the tile is waited for below still reads.
          refreshJob = null
          // The tile and the complication draw what this read changed.
          if (changed) {
            requestTileUpdate()
          }
        }
      }
    }
  }

  /** Reads again when the activity comes back, and keeps the link while it shows. */
  fun onResume() {
    resumed = true
    if (screen == Screen.Main) {
      refresh()
      startLink()
      startPolling()
    }
  }

  /**
   * The activity went away: the polling stops, and the link too. The watch has no
   * continuous watch: nothing of it lives behind its screen.
   */
  fun onPause() {
    resumed = false
    stopPolling()
    stopLink()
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
      // Every event keeps the sessions fresh, and any of them may change what the tile
      // shows: the model and the re-read of the glance hop on the scope of the state,
      // never on the thread of the socket. The link at work is captured when the frame
      // arrives: an event of a link that is no longer the one at work when its coroutine
      // runs (a refusal, a new pairing, a stop) writes nothing.
      val mine = link
      scope.launch {
        if (link != mine) {
          return@launch
        }
        sessions.apply(event)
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

  /** Opens a page whole over the home. */
  fun open(page: WearPage) {
    stack.add(page)
  }

  /** Comes back one page. False when no page was open: the activity then finishes. */
  fun back(): Boolean {
    if (stack.isEmpty()) {
      return false
    }
    stack.removeAt(stack.size - 1)
    return true
  }

  /**
   * Holds the page a launcher or a tile asked for. The model learns the approvals from
   * the events of the link and from the reads, and both stop while the application is
   * paused: at the creation of the activity it usually knows nothing yet, so the request
   * is honored once, at the end of the first read that succeeds once the application is
   * in front (see [refresh]). A read that ends with no approval waiting consumes the
   * request: an approval that arrives later opens no page the owner did not ask for,
   * and a page the owner closed is never reopened.
   */
  fun openFromExtras(page: String?) {
    askedPage = page
  }

  /**
   * Opens the page asked by [openFromExtras], once: the word of the approvals opens the
   * first approval that waits, anything else opens nothing.
   */
  private fun honorAskedPage() {
    val asked = askedPage ?: return
    askedPage = null
    if (asked != MainActivity.PAGE_APPROVALS) {
      return
    }
    val approval = sessions.approvals.firstOrNull() ?: return
    open(WearPage.ApprovalPage(approval.id))
  }

  /**
   * One read of the glance for the tile and the complication. A glance read less than a
   * minute ago is given again: the application asks the tile right after its own read, and
   * each read is a request. A refusal erases the token: the surfaces then read
   * [GlanceRead.NotPaired] and ask for a pairing in words.
   */
  suspend fun readForSurfaces(): GlanceRead {
    lastContent?.let { (recent, at) ->
      if (SystemClock.elapsedRealtime() - at < SURFACE_CACHE_MILLIS) {
        return GlanceRead.Content(recent)
      }
    }
    val deviceStore = store ?: return GlanceRead.NotPaired
    return try {
      val base = deviceStore.readActiveBase()
      if (base.isNullOrEmpty() || deviceStore.read(base).isNullOrEmpty()) {
        GlanceRead.NotPaired
      } else {
        val read = GlanceClient(base, deviceStore).glance()
        lastContent = read to SystemClock.elapsedRealtime()
        GlanceRead.Content(read)
      }
    } catch (error: GlanceError.Refused) {
      guarded { forget(deviceStore) }
      GlanceRead.Refused
    } catch (error: GlanceError) {
      GlanceRead.Unreachable
    } catch (error: CancellationException) {
      throw error
    } catch (error: Exception) {
      GlanceRead.Unreachable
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
    // One daemon at a time on a watch: the token of the address paired before is forgotten.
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
    lastContent = null
  }

  /**
   * Asks the system to draw the tile again, since what it shows changed. Never called from
   * the tile itself, which would ask for ever. A system that refuses is said in the log
   * and never a crash.
   */
  private fun requestTileUpdate() {
    guarded {
      TileService.getUpdater(appContext).requestUpdate(GlanceTileService::class.java)
    }.onFailure { error ->
      Log.w("WearState", "the tile could not be asked to update", error)
    }
  }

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

  private fun messageOf(error: GlanceError): String {
    return when (error) {
      GlanceError.NoNetwork -> appContext.getString(R.string.error_no_network)
      GlanceError.UntrustedCertificate -> appContext.getString(R.string.error_untrusted_certificate)
      GlanceError.BadAddress -> appContext.getString(R.string.error_bad_address)
      GlanceError.Unreachable -> appContext.getString(R.string.error_unreachable)
      GlanceError.Cancelled -> appContext.getString(R.string.error_unreachable)
      GlanceError.Unreadable -> appContext.getString(R.string.error_unreadable)
      GlanceError.Refused -> appContext.getString(R.string.glance_error_refused)
    }
  }

  /** The words of an error of the daemon, through the words of the watch. */
  private fun messageOf(error: DaemonError): String {
    return when (error) {
      is DaemonError.Rejected -> appContext.getString(R.string.error_rejected, error.status, error.reason)
      is DaemonError.Failed -> appContext.getString(R.string.error_rejected, error.status, error.reason)
      else -> appContext.getString(wordOf(error))
    }
  }

  /** The words of an error of the daemon, as the resource the screens draw. */
  private fun wordOf(error: DaemonError): Int {
    return when (error) {
      DaemonError.NoNetwork -> R.string.error_no_network
      DaemonError.UntrustedCertificate -> R.string.error_untrusted_certificate
      DaemonError.Refused -> R.string.glance_error_refused
      DaemonError.BadAddress -> R.string.error_bad_address
      DaemonError.Unreachable -> R.string.error_unreachable
      DaemonError.Cancelled -> R.string.error_unreachable
      DaemonError.Unreadable -> R.string.error_unreadable
      // Rejected and Failed carry a status and a reason: messageOf formats them with both
      // into error_rejected and must stay their only caller, or a direct wordOf would
      // render the pattern of the string raw.
      is DaemonError.Rejected -> R.string.error_rejected
      is DaemonError.Failed -> R.string.error_rejected
    }
  }

  /** Cancels the scope: the tests and install() call it. */
  fun close() {
    stopLink()
    scope.cancel()
  }
}
