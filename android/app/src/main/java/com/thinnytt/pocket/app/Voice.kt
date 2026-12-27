package com.thinnytt.pocket.app

/**
 * The voices of the device, behind their interfaces so the models and the screens never
 * touch the engines of Android directly. The device gives the real ones in [PocketDeps]; a
 * device without an engine gives [Speaker.NONE] or [Listener.NONE], and nothing crashes.
 */

/** The body of [Speaker.NONE]: the voice of a device without one. Never available, it
 * reads nothing and answers its completion at once. */
private class NoVoice : Speaker {
  override val available: Boolean = false
  override fun speak(text: String, onDone: (() -> Unit)?) {
    onDone?.invoke()
  }
  override fun stop() {}
}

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

  companion object {

    /** The voice of a device without one: never available, it reads nothing. */
    val NONE: Speaker = NoVoice()
  }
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
