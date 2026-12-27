package com.thinnytt.pocket.app

/**
 * The speaker of the tests: it keeps, in the order they came, the texts it was asked to read.
 * A test reads [said] to say what the voice of the device read aloud.
 */
class RecordingSpeaker(override var available: Boolean = true) : Speaker {

  /** The texts the voice was asked to read so far. */
  val said = ArrayList<String>()

  override fun speak(text: String) {
    said.add(text)
  }

  override fun stop() {}
}
