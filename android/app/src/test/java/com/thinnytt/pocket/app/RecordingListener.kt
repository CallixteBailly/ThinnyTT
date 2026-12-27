package com.thinnytt.pocket.app

/**
 * The listener of the tests: it holds the answers of the moment, and the test decides what
 * the recognizer heard ([result]) or which error code it said ([fail]).
 */
class RecordingListener(override var available: Boolean = true) : Listener {

  /** True while the recognizer is open. */
  var listening = false

  private var onResult: ((String) -> Unit)? = null
  private var onError: ((Int) -> Unit)? = null

  override fun listen(onResult: (String) -> Unit, onError: (Int) -> Unit) {
    listening = true
    this.onResult = onResult
    this.onError = onError
  }

  override fun stop() {
    listening = false
  }

  /** The test answers: this is the best text heard. */
  fun result(text: String) {
    onResult?.invoke(text)
  }

  /** The test answers: the recognizer said this error code. */
  fun fail(code: Int) {
    onError?.invoke(code)
  }
}
