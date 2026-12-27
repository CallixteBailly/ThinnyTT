package com.thinnytt.pocket.app

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicLong

/**
 * The voice of Android that reads a reply aloud: one `TextToSpeech` for the life of the
 * process, built on the main thread (the application builds the pieces of the device in its
 * start). Available once the engine says its init succeeded and the language of the device
 * (or English, when the device language cannot be read) is available. A reading ends by
 * itself and its end comes back through the completion of [speak]; `stop` interrupts it.
 */
class AndroidSpeaker(context: Context) : Speaker {

  /** Written from the answer of the init (the main thread), read from the lane of the
   * state: volatile, or a lane read may stay stale at false forever. */
  @Volatile
  override var available: Boolean = false
    private set

  /** The engine of the voice, held as long as the process lives: the state holds it too. */
  private val engine: TextToSpeech

  /** The identifiers of the utterances, one per read, for the engine to tell them apart. */
  private val utterances = AtomicLong(0L)

  /** The words of the end of each read, per utterance: the engine answers one by one. */
  private val endings = ConcurrentHashMap<String, () -> Unit>()

  /** The answers of the engine arrive on the thread it chose: their completions are posted
   * on the main thread, the thread the engine lives on. */
  private val mainHandler = Handler(Looper.getMainLooper())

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
    // One listener for the life of the engine: each utterance carries its identifier, and
    // its completion is answered whether the reading ended or failed.
    engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
      override fun onStart(utteranceId: String?) {}

      override fun onDone(utteranceId: String?) {
        answer(utteranceId)
      }

      @Deprecated("Deprecated in Java")
      override fun onError(utteranceId: String?) {
        answer(utteranceId)
      }
    })
  }

  /** Queues the text after what the voice may already read. A voice that never opened
   * reads nothing: the completion answers at once instead of never. */
  override fun speak(text: String, onDone: (() -> Unit)?) {
    if (!available) {
      onDone?.invoke()
      return
    }
    val id = "thinnytt-reply-${utterances.incrementAndGet()}"
    if (onDone != null) {
      endings[id] = onDone
    }
    engine.speak(text, TextToSpeech.QUEUE_ADD, null, id)
  }

  /** Interrupts the reading. */
  override fun stop() {
    engine.stop()
  }

  /** The engine answered the end of one utterance, read or failed: its words are posted on
   * the main thread. */
  private fun answer(utteranceId: String?) {
    val ending = utteranceId?.let { endings.remove(it) } ?: return
    mainHandler.post { ending() }
  }
}
