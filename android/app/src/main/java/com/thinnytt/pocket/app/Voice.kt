package com.thinnytt.pocket.app

/**
 * The voices of the device, behind their interfaces so the models and the screens never
 * touch the engines of Android directly. The device gives the real ones in [PocketDeps]; a
 * device without an engine says so in [Speaker.available] and [Listener.available], and
 * nothing crashes.
 */

/** The voice that reads a reply aloud. */
interface Speaker {

  /** False when the device has no voice to read, or none for its language. */
  val available: Boolean

  /**
   * Reads the text aloud, and answers [onDone] when the reading ended, however it ended
   * (a voice that cannot read answers at once, the engine answers when it is done or it
   * failed). Null when the caller does not care about the end of the reading.
   */
  fun speak(text: String, onDone: (() -> Unit)?)

  /** Stops what the voice is reading. */
  fun stop()
}

/** The voice that hears an order. */
interface Listener {

  /** False when the device has no speech recognizer. */
  val available: Boolean

  /**
   * Starts one listening. The answer is the best text heard; an error is the code of the
   * recognizer, for the words of the application to name.
   */
  fun listen(onResult: (String) -> Unit, onError: (Int) -> Unit)

  /** Stops the listening that runs. */
  fun stop()
}
