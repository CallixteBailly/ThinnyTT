package com.thinnytt.pocket.app

import android.content.Context
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.thinnytt.pocket.app.widget.GlanceWidget
import com.thinnytt.pocket.core.DeviceTokenStore
import com.thinnytt.pocket.core.Glance
import com.thinnytt.pocket.core.GlanceClient
import com.thinnytt.pocket.core.GlanceError
import com.thinnytt.pocket.core.GlanceLanguage
import com.thinnytt.pocket.core.HttpURLConnectionTransport
import com.thinnytt.pocket.core.Pairing
import com.thinnytt.pocket.core.PairingError
import com.thinnytt.pocket.core.PairingResult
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

/** What the application shows at the moment. */
sealed interface Screen {
  data object Loading : Screen
  data object Pairing : Screen
  data object Glance : Screen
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
 * device, the screen on display, the last glance read and the words of the last error. One
 * instance per process, held by [PocketApplication].
 */
class PocketState private constructor(private val appContext: Context) {

  companion object {

    @Volatile
    private var instance: PocketState? = null

    /** The one state of the process, built on the application context. */
    fun of(context: Context): PocketState {
      instance?.let { shared -> return shared }
      synchronized(this) {
        instance?.let { shared -> return shared }
        return PocketState(context.applicationContext).also { shared -> instance = shared }
      }
    }
  }

  /**
   * The store of the device, or null when the secure store of this device cannot be opened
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
      // process by the widget alone reads nothing from here.
      if (paired) {
        screen = Screen.Glance
      } else {
        screen = Screen.Pairing
      }
    }
  }

  /** Pairs this device and moves to the glance when the daemon answers. */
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
        val result = Pairing.pair(base, code.trim(), name, HttpURLConnectionTransport())
        if (!keep(result, base, deviceStore)) {
          pairingError = appContext.getString(R.string.error_store_write)
          return@launch
        }
        paired = true
        screen = Screen.Glance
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
          glance = GlanceClient(base, deviceStore).glance()
          changed = true
        }
      } catch (error: GlanceError.Refused) {
        // The owner revoked this device on the Mac: the token opens nothing any more.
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
      // The read is over: an ask that comes while the widget is waited for below still reads.
      refreshJob = null
      // The widget of the home screen draws what this read changed.
      if (changed) {
        requestWidgetUpdate()
      }
    }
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

  /** Reads again when the activity comes back: a paired device shows the state of now. */
  fun onResume() {
    if (screen == Screen.Glance) {
      refresh()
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
    // One daemon at a time on a device: the token of the address paired before is forgotten.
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
