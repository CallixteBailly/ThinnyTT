package com.thinnytt.pocket.wear

import android.content.Context
import android.os.SystemClock
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.wear.tiles.TileService
import com.thinnytt.pocket.core.DeviceTokenStore
import com.thinnytt.pocket.core.Glance
import com.thinnytt.pocket.core.GlanceClient
import com.thinnytt.pocket.core.GlanceError
import com.thinnytt.pocket.core.GlanceLanguage
import com.thinnytt.pocket.core.HttpURLConnectionTransport
import com.thinnytt.pocket.core.Pairing
import com.thinnytt.pocket.core.PairingError
import com.thinnytt.pocket.core.PairingResult
import com.thinnytt.pocket.wear.tile.GlanceTileService
import java.util.Locale
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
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
  data object Glance : Screen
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
 * The state of the application of the watch. It pairs on its own, with its own six digit
 * code and its own token in its own store; the activity, the tile and the complication
 * share one instance.
 */
class WearState private constructor(private val appContext: Context) {

  companion object {

    @Volatile
    private var instance: WearState? = null

    /** How long the tile and the complication give the last glance again instead of reading. */
    private const val SURFACE_CACHE_MILLIS = 60_000L

    /** The one state of the process, built on the application context. */
    fun of(context: Context): WearState {
      instance?.let { shared -> return shared }
      synchronized(this) {
        instance?.let { shared -> return shared }
        return WearState(context.applicationContext).also { shared -> instance = shared }
      }
    }
  }

  /**
   * The store of the watch, or null when the secure store of this watch cannot be opened
   * (a corrupted Android KeyStore): the application then opens on its pairing, says so in
   * [storeError], and writes nothing.
   */
  private val store: DeviceTokenStore? = DeviceTokenStore.open(appContext).getOrNull()

  /** The words of a store that cannot be opened, or null when it opened. */
  private val storeError: String? =
    if (store == null) appContext.getString(R.string.error_store_unavailable) else null

  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

  /** The read in flight: a second ask while one runs gives no second read. */
  private var refreshJob: Job? = null

  /** The last glance read and when it came, given again to the tile and the complication. */
  @Volatile
  private var lastContent: Pair<Glance, Long>? = null

  var screen: Screen by mutableStateOf(Screen.Loading)
    private set
  var pairingError: String? by mutableStateOf(null)
    private set
  var glanceError: String? by mutableStateOf(null)
    private set
  var glance: Glance? by mutableStateOf(null)
    private set
  var busy: Boolean by mutableStateOf(false)
    private set

  init {
    scope.launch {
      val deviceStore = store
      if (deviceStore == null) {
        screen = Screen.Pairing
        pairingError = storeError
        return@launch
      }
      val paired = guarded {
        val base = deviceStore.readActiveBase()
        !base.isNullOrEmpty() && !deviceStore.read(base).isNullOrEmpty()
      }.getOrDefault(false)
      // The first read is left to the screen of the glance, when it is drawn: a start of the
      // process by a tile or a complication reads nothing from here.
      if (paired) {
        screen = Screen.Glance
      } else {
        screen = Screen.Pairing
      }
    }
  }

  /** Pairs this watch and moves to the glance when the daemon answers. */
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
      try {
        val result = Pairing.pair(base, code.trim(), name, HttpURLConnectionTransport())
        if (!keep(result, base, deviceStore)) {
          pairingError = appContext.getString(R.string.error_store_write)
          return@launch
        }
        screen = Screen.Glance
        refresh()
        requestTileUpdate()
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
    }
  }

  /** Reads the glance again. A refusal forgets the token and returns to the pairing. */
  fun refresh() {
    if (refreshJob?.isActive == true) {
      return
    }
    refreshJob = scope.launch {
      val deviceStore = store
      if (deviceStore == null) {
        screen = Screen.Pairing
        return@launch
      }
      busy = true
      var changed = false
      try {
        val base = deviceStore.readActiveBase()
        if (base.isNullOrEmpty()) {
          screen = Screen.Pairing
        } else {
          glanceError = null
          val read = GlanceClient(base, deviceStore).glance()
          glance = read
          lastContent = read to SystemClock.elapsedRealtime()
          changed = true
        }
      } catch (error: GlanceError.Refused) {
        // The owner revoked this watch on the Mac: the token opens nothing any more.
        guarded { forget(deviceStore) }
        screen = Screen.Pairing
        glanceError = appContext.getString(R.string.glance_error_refused)
        changed = true
      } catch (error: GlanceError) {
        glanceError = messageOf(error)
        changed = true
      } catch (error: CancellationException) {
        throw error
      } catch (error: Exception) {
        // A failure of the store itself (a file that cannot be read): said in words, never
        // a crash.
        glanceError = appContext.getString(R.string.error_store_unavailable)
      } finally {
        busy = false
      }
      // The read is over: an ask that comes from now on reads.
      refreshJob = null
      // The tile draws what this read changed.
      if (changed) {
        requestTileUpdate()
      }
    }
  }

  /** Reads again when the activity comes back: a paired watch shows the state of now. */
  fun onResume() {
    if (screen == Screen.Glance) {
      refresh()
    }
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
  private suspend fun keep(result: PairingResult, base: String, deviceStore: DeviceTokenStore): Boolean {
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
  private suspend fun forget(deviceStore: DeviceTokenStore) {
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
}
