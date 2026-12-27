package com.thinnytt.pocket.core.model

import com.thinnytt.pocket.core.DaemonClient

/** The text and the reasoning a session at work streams, until done or reset. */
data class LiveText(val text: String = "", val thinking: String = "")

/** What a model needs from the application. */
interface DaemonAccess {

  /** The client of the daemon at work, or null when this device is not paired. */
  fun client(): DaemonClient?

  /** The daemon refused the token of the device: the application forgets it and returns to the pairing. */
  suspend fun revoked()
}
