package com.thinnytt.pocket.app

import android.content.Context
import com.thinnytt.pocket.core.DeviceTokenStore
import com.thinnytt.pocket.core.HttpTransport
import com.thinnytt.pocket.core.HttpURLConnectionTransport
import com.thinnytt.pocket.core.LinkFactory
import com.thinnytt.pocket.core.OkHttpLinkFactory
import com.thinnytt.pocket.core.PairedStore
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi

/** The pieces the state takes from outside. The device gives the real ones, a test gives fakes. */
class PocketDeps(
  /** Null when the secure store of the device cannot be opened: the words are then in [storeError]. */
  val store: PairedStore?,
  val storeError: String?,
  /** A new transport for each client of the daemon, as the exchanges are one by one. */
  val transport: () -> HttpTransport,
  val linkFactory: LinkFactory,
  val dispatcher: CoroutineDispatcher,
  val notifier: Notifier,
  /** The voice that reads the replies aloud. Its [Speaker.available] is false on a device without one. */
  val speaker: Speaker,
  /** The voice that hears an order. Its [Listener.available] is false on a device without one. */
  val listener: Listener,
) {
  companion object {

    /**
     * The pieces of this device: the secure store, the JDK transport, the OkHttp link. The
     * dispatcher is one lane on the pool of IO: the events of the link and the actions of
     * the models are read-modify-write on plain fields, and the daemon hands its frames one
     * at a time, in order, so a single lane is what keeps that order (and the mutations)
     * whole. A test gives the dispatcher its base holds.
     */
    @OptIn(ExperimentalCoroutinesApi::class)
    fun device(context: Context): PocketDeps {
      val appContext = context.applicationContext
      val opened = DeviceTokenStore.open(appContext)
      return PocketDeps(
        store = opened.getOrNull(),
        storeError = opened.exceptionOrNull()?.let { appContext.getString(R.string.error_store_unavailable) },
        transport = { HttpURLConnectionTransport() },
        linkFactory = OkHttpLinkFactory(),
        dispatcher = Dispatchers.IO.limitedParallelism(1),
        notifier = AndroidNotifier(appContext, AppPrefs.of(appContext)) { PocketState.of(appContext).resumed },
        speaker = AndroidSpeaker(appContext),
        listener = AndroidListener(appContext),
      )
    }
  }
}
