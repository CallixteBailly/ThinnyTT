package com.thinnytt.pocket.wear

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.thinnytt.pocket.core.DeviceTokenStore
import com.thinnytt.pocket.core.Glance
import com.thinnytt.pocket.core.GlanceClient
import com.thinnytt.pocket.core.GlanceError
import com.thinnytt.pocket.core.GlanceLanguage
import com.thinnytt.pocket.core.HttpURLConnectionTransport
import com.thinnytt.pocket.core.KeystoreTokenKey
import com.thinnytt.pocket.core.Pairing
import com.thinnytt.pocket.core.PairingError
import java.util.Locale
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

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

    /** The one state of the process, built on the application context. */
    fun of(context: Context): WearState {
      instance?.let { shared -> return shared }
      synchronized(this) {
        instance?.let { shared -> return shared }
        return WearState(context.applicationContext).also { shared -> instance = shared }
      }
    }
  }

  val store = DeviceTokenStore(appContext, KeystoreTokenKey.getOrCreate())

  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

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
      val base = store.readActiveBase()
      val token = base?.let { pairedBase -> store.read(pairedBase) }
      if (!base.isNullOrEmpty() && !token.isNullOrEmpty()) {
        screen = Screen.Glance
        refresh()
      } else {
        screen = Screen.Pairing
      }
    }
  }

  /** Pairs this watch and moves to the glance when the daemon answers. */
  fun pair(address: String, code: String, name: String) {
    val base = address.trim()
    scope.launch {
      busy = true
      pairingError = null
      try {
        val result = Pairing.pair(base, code.trim(), name, HttpURLConnectionTransport())
        store.write(result.deviceToken, base)
        store.writeActiveBase(base)
        result.deviceName?.let { deviceName -> store.writeName(base, deviceName) }
        screen = Screen.Glance
        refresh()
      } catch (error: PairingError) {
        pairingError = messageOf(error)
      } finally {
        busy = false
      }
    }
  }

  /** Reads the glance again. A refusal forgets the token and returns to the pairing. */
  fun refresh() {
    scope.launch {
      busy = true
      try {
        val base = store.readActiveBase()
        if (base.isNullOrEmpty()) {
          screen = Screen.Pairing
          return@launch
        }
        glanceError = null
        glance = GlanceClient(base, store).glance()
      } catch (error: GlanceError.Refused) {
        forgetToken()
        screen = Screen.Pairing
        glanceError = appContext.getString(R.string.glance_error_refused)
      } catch (error: GlanceError) {
        glanceError = messageOf(error)
      } finally {
        busy = false
      }
    }
  }

  /**
   * One read of the glance for the tile and the complication. A refusal erases the token:
   * the surfaces then read [GlanceRead.NotPaired] and ask for a pairing in words.
   */
  suspend fun readForSurfaces(): GlanceRead {
    val base = store.readActiveBase()
    if (base.isNullOrEmpty() || store.read(base).isNullOrEmpty()) {
      return GlanceRead.NotPaired
    }
    return try {
      GlanceRead.Content(GlanceClient(base, store).glance())
    } catch (error: GlanceError.Refused) {
      forgetToken()
      GlanceRead.Refused
    } catch (error: GlanceError) {
      GlanceRead.Unreachable
    }
  }

  private suspend fun forgetToken() {
    store.readActiveBase()?.let { base -> store.erase(base) }
    store.eraseActiveBase()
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
      PairingError.Unreachable -> appContext.getString(R.string.error_unreachable)
      PairingError.Cancelled -> appContext.getString(R.string.error_unreachable)
      PairingError.Unreadable -> appContext.getString(R.string.error_unreadable)
    }
  }

  private fun messageOf(error: GlanceError): String {
    return when (error) {
      GlanceError.NoNetwork -> appContext.getString(R.string.error_no_network)
      GlanceError.BadAddress -> appContext.getString(R.string.error_bad_address)
      GlanceError.Unreachable -> appContext.getString(R.string.error_unreachable)
      GlanceError.Cancelled -> appContext.getString(R.string.error_unreachable)
      GlanceError.Unreadable -> appContext.getString(R.string.error_unreadable)
      GlanceError.Refused -> appContext.getString(R.string.glance_error_refused)
    }
  }
}
