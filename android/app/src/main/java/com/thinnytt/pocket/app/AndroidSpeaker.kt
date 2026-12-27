package com.thinnytt.pocket.app

import android.content.Context
import android.speech.tts.TextToSpeech
import java.util.Locale
import java.util.concurrent.atomic.AtomicLong

/**
 * The voice of Android that reads a reply aloud: one `TextToSpeech` for the life of the
 * process, built on the main thread (the application builds the pieces of the device in its
 * start). Available once the engine says its init succeeded and the language of the device
 * (or English, when the device language cannot be read) is available. A reading ends by
 * itself; `stop` interrupts it.
 */
class AndroidSpeaker(context: Context) : Speaker {

  override var available: Boolean = false
    private set

  /** The engine of the voice, held as long as the process lives: the state holds it too. */
  private val engine: TextToSpeech

  /** The identifiers of the utterances, one per read, for the engine to tell them apart. */
  private val utterances = AtomicLong(0L)

  init {
    // The init of the engine answers later, on the handler it chooses: the language of the
    // device is asked then, and the voice opens when it can be read.
    engine = TextToSpeech(context.applicationContext) { status ->
      if (status == TextToSpeech.SUCCESS) {
        available = when (engine.setLanguage(Locale.getDefault())) {
          TextToSpeech.LANG_AVAILABLE, TextToSpeech.LANG_COUNTRY_AVAILABLE -> true
          else -> {
            val english = engine.setLanguage(Locale.ENGLISH)
            english == TextToSpeech.LANG_AVAILABLE || english == TextToSpeech.LANG_COUNTRY_AVAILABLE
          }
        }
      }
    }
  }

  /** Queues the text after what the voice may already read. */
  override fun speak(text: String) {
    engine.speak(text, TextToSpeech.QUEUE_ADD, null, "thinnytt-reply-${utterances.incrementAndGet()}")
  }

  /** Interrupts the reading. */
  override fun stop() {
    engine.stop()
  }
}
