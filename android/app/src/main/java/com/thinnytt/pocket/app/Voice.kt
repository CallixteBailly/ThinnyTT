package com.thinnytt.pocket.app

/**
 * The voices of the device, behind their interfaces so the models and the screens never
 * touch the engines of Android directly. The device gives the real ones in [PocketDeps]; a
 * device without an engine gives [Speaker.NONE] or [Listener.NONE], and nothing crashes.
 */

/** The voice that reads a reply aloud. */
interface Speaker {

  /** False when the device has no voice to read, or none for its language. */
  val available: Boolean

  /** Reads the text aloud. */
  fun speak(text: String)

  /** Stops what the voice is reading. */
  fun stop()

  companion object {

    /** The voice of a device without one: never available, it reads nothing. */
    val NONE: Speaker = object : Speaker {
      override val available: Boolean = false
      override fun speak(text: String) {}
      override fun stop() {}
    }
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

  companion object {

    /** The listener of a device without one: never available, it hears nothing. */
    val NONE: Listener = object : Listener {
      override val available: Boolean = false
      override fun listen(onResult: (String) -> Unit, onError: (Int) -> Unit) {}
      override fun stop() {}
    }
  }
}
