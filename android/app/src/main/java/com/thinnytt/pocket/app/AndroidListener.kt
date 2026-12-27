package com.thinnytt.pocket.app

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import java.util.Locale

/**
 * The voice of Android that hears an order: one recognition at a time, started on the main
 * thread (the screens call it from their taps), with the free form model of the language of
 * the device. The recognition ends by itself: the engine is let go once it answered, in the
 * words heard or in its code of error.
 */
class AndroidListener(private val context: Context) : Listener {

  override val available: Boolean
    get() = SpeechRecognizer.isRecognitionAvailable(context)

  /** The recognition in flight, if there is one: [stop] lets it go. Only the main thread
   * touches it (the screens call [listen] and [stop] from their taps). */
  private var current: SpeechRecognizer? = null

  /** Starts one recognition: the best text heard comes back in [onResult], the code of the
   * engine in [onError]. One recognition at a time: the engine still held is destroyed
   * before a new one takes its place, or a second tap would leak the first engine. */
  override fun listen(onResult: (String) -> Unit, onError: (Int) -> Unit) {
    current?.destroy()
    current = null
    val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
      putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
      putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault().toString())
    }
    val recognizer = SpeechRecognizer.createSpeechRecognizer(context.applicationContext)
    current = recognizer
    recognizer.setRecognitionListener(object : RecognitionListener {
      override fun onReadyForSpeech(params: Bundle?) {}
      override fun onBeginningOfSpeech() {}
      override fun onRmsChanged(rmsdB: Float) {}
      override fun onBufferReceived(buffer: ByteArray?) {}
      override fun onEndOfSpeech() {}
      override fun onPartialResults(partialResults: Bundle?) {}
      override fun onEvent(eventType: Int, params: Bundle?) {}

      override fun onError(error: Int) {
        letGo(recognizer)
        onError(error)
      }

      override fun onResults(results: Bundle?) {
        letGo(recognizer)
        val heard = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
        if (heard == null) {
          onError(SpeechRecognizer.ERROR_NO_MATCH)
        } else {
          onResult(heard)
        }
      }
    })
    recognizer.startListening(intent)
  }

  /** Interrupts the recognition in flight, if there is one. */
  override fun stop() {
    current?.let { recognizer ->
      recognizer.stopListening()
      letGo(recognizer)
    }
  }

  /** Lets the engine go: the recognition ended, by itself or by [stop]. */
  private fun letGo(recognizer: SpeechRecognizer) {
    if (current === recognizer) {
      current = null
    }
    recognizer.destroy()
  }
}
