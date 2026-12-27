package com.thinnytt.pocket.wear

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

/** The pieces the state takes from outside. The watch gives the real ones, a test gives fakes. */
class WearDeps(
  /** Null when the secure store of the watch cannot be opened: the words are then in [storeError]. */
  val store: PairedStore?,
  val storeError: String?,
  /** A new transport for each client of the daemon, as the exchanges are one by one. */
  val transport: () -> HttpTransport,
  val linkFactory: LinkFactory,
  val dispatcher: CoroutineDispatcher,
) {
  companion object {

    /**
     * The pieces of this watch: the secure store, the JDK transport, the OkHttp link. The
     * dispatcher is one lane on the pool of IO: the events of the link and the actions of
     * the models are read-modify-write on plain fields, and the daemon hands its frames one
     * at a time, in order, so a single lane is what keeps that order (and the mutations)
     * whole. A test gives the dispatcher its base holds.
     */
    @OptIn(ExperimentalCoroutinesApi::class)
    fun device(context: Context): WearDeps {
      val appContext = context.applicationContext
      val opened = DeviceTokenStore.open(appContext)
      return WearDeps(
        store = opened.getOrNull(),
        storeError = opened.exceptionOrNull()?.let { appContext.getString(R.string.error_store_unavailable) },
        transport = { HttpURLConnectionTransport() },
        linkFactory = OkHttpLinkFactory(),
        dispatcher = Dispatchers.IO.limitedParallelism(1),
      )
    }
  }
}
