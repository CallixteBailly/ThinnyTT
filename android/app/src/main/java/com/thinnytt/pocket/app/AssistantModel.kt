package com.thinnytt.pocket.app

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.thinnytt.pocket.core.AssistantMessage
import com.thinnytt.pocket.core.DaemonClient
import com.thinnytt.pocket.core.DaemonError
import com.thinnytt.pocket.core.DaemonEvent
import com.thinnytt.pocket.core.model.DaemonAccess
import java.util.concurrent.atomic.AtomicLong
import kotlin.coroutines.cancellation.CancellationException

/**
 * The thread of the assistant, as the link brings it, and the reply as it streams. The
 * events of the link keep the thread fresh without a read; the voice of the device reads
 * the replies of an order spoken, each one once.
 */
class AssistantModel(
  private val access: DaemonAccess,
  private val speaker: Speaker,
  /** Whether the replies are read aloud: the preference of the application. */
  private val readAloud: () -> Boolean,
  /** The words of a device that has no voice to read, as the state writes them. */
  private val noVoice: () -> String,
  /** The words of an error of the daemon, as the state writes them. */
  private val words: (DaemonError) -> String,
) {

  companion object {

    /** The speak identifiers kept as the ones read: past this bound, the oldest leave. */
    private const val SPOKEN_MAX = 64
  }

  /** The thread, in the order the daemon keeps it. */
  var messages: List<AssistantMessage> by mutableStateOf(emptyList())
    private set

  /** The reply as it streams, or null when none streams. */
  var draft: String? by mutableStateOf(null)
    private set

  var error: String? by mutableStateOf(null)
    private set

  /** True while an order is on its way to the daemon. */
  var sending: Boolean by mutableStateOf(false)
    private set

  /** True while the voice of the device hears an order. The screens and the voices set it. */
  var hearing: Boolean by mutableStateOf(false)

  /**
   * True while the voice of the device reads a reply aloud. The model sets it when it hands
   * the text to the voice; the engine says nothing when a reading ends, so the next order
   * that leaves, or a forgotten pairing, clears it.
   */
  var speaking: Boolean by mutableStateOf(false)

  /**
   * The generation of the model: [clear] bumps it, and a read that started in a generation
   * that is over writes nothing back, neither the state nor the words of an error (see
   * [SessionsModel]).
   */
  private val generation = AtomicLong(0L)

  /** Whether the last order was spoken: the replies that follow may then be read aloud.
   * [send] writes it on the scope of the state and [apply] reads it on the thread of the
   * events, so the flag is volatile. */
  @Volatile
  private var lastSpoken = false

  /** The speak identifiers already read, in the order they were read (see [SPOKEN_MAX]). */
  private val spoken = LinkedHashSet<String>()

  /** Sends an order to the assistant as text, whatever the device heard: the Mac never
   * reads an order of the phone aloud, the phone reads the reply with its own voice. */
  suspend fun send(text: String, spoken: Boolean) {
    if (sending) {
      return
    }
    lastSpoken = spoken
    speaking = false
    val stamp = generation.get()
    sending = true
    try {
      asked(stamp) { reader -> reader.sendAssistantMessage(text) }?.let { reply ->
        if (current(stamp)) {
          reply.message?.let { message -> upsert(message) }
          if (spoken && readAloud()) {
            // The order went with source "text": the Mac did not read the reply, the
            // device reads it at once, and its speakId counts as read.
            speak(reply.speakId, reply.speechText)
          }
        }
      }
    } finally {
      sending = false
    }
  }

  /**
   * The rules of the link, one event at a time. Nothing here calls the daemon, and the
   * speak events read aloud only the replies of an order spoken, when the preference says so.
   */
  fun apply(event: DaemonEvent) {
    when (event) {
      is DaemonEvent.Snapshot -> {
        messages = event.assistantMessages
        // A snapshot is the thread as it stands: the reply of a stream the old link left
        // unfinished has no reason to stay on screen.
        draft = null
      }
      is DaemonEvent.AssistantMessageArrived -> upsert(event.message)
      is DaemonEvent.AssistantReplyDelta -> draft = if (event.reset) event.delta else (draft ?: "") + event.delta
      is DaemonEvent.AssistantSpeak -> {
        if (lastSpoken && readAloud()) {
          speak(event.speakId, event.speechText)
        }
      }
      else -> Unit
    }
  }

  /** Everything forgotten: an unpairing, or a token the daemon refused. The reads of the
   * generation that ends are left behind: their answers will write nothing. */
  fun clear() {
    generation.incrementAndGet()
    messages = emptyList()
    draft = null
    error = null
    sending = false
    hearing = false
    speaking = false
    lastSpoken = false
    synchronized(spoken) { spoken.clear() }
  }

  /** True while the generation this read started in is still the one at work: its writes may land. */
  private fun current(stamp: Long): Boolean {
    return stamp == generation.get()
  }

  /**
   * One call to the daemon: a refusal hands the device back to the application, any other
   * failure of the daemon is said in words, and the cancellation of the coroutine is never
   * swallowed. A read that the generation left behind writes nothing.
   */
  private suspend fun <T> asked(stamp: Long, block: suspend (DaemonClient) -> T): T? {
    val reader = access.client() ?: return null
    if (current(stamp)) {
      error = null
    }
    return try {
      block(reader)
    } catch (failure: DaemonError.Refused) {
      if (current(stamp)) {
        access.revoked()
      }
      null
    } catch (failure: CancellationException) {
      throw failure
    } catch (failure: DaemonError) {
      if (current(stamp)) {
        error = words(failure)
      }
      null
    }
  }

  /**
   * One message upserted by its identifier: a row the thread held is replaced, one it never
   * held joins at the end. A message that is not from the user is the reply whole: the draft
   * that streamed goes.
   */
  private fun upsert(message: AssistantMessage) {
    val known = messages.any { it.id == message.id }
    messages = if (known) {
      messages.map { row -> if (row.id == message.id) message else row }
    } else {
      messages + message
    }
    if (!message.isUser) {
      draft = null
    }
  }

  /**
   * Reads the text aloud, once per speak identifier: the ones read are kept, bounded. A
   * device without a voice says so in [error] instead, and never crashes. The mark is
   * taken under the lock before the text goes through: the send on the scope of the state
   * and the speak event on the thread of the events both land here, and the two roads must
   * end in one read. An engine that throws gives the mark back, so a broken engine never
   * burns its slot, and is said the same way a missing voice is.
   */
  private fun speak(speakId: String, speechText: String) {
    if (speechText.isEmpty()) {
      return
    }
    if (!speaker.available) {
      error = noVoice()
      return
    }
    synchronized(spoken) {
      if (speakId in spoken) {
        return
      }
      spoken.add(speakId)
      while (spoken.size > SPOKEN_MAX) {
        spoken.remove(spoken.first())
      }
    }
    // The state of reading shows before the text goes through: the completion of an engine
    // that answers at once would otherwise be overwritten by it. The end of the reading
    // clears it straight away: the flag is a snapshot state, a write from the thread the
    // completion answers on is immediate and visible, and an engine that throws never
    // leaves the state standing.
    speaking = true
    try {
      speaker.speak(speechText) {
        speaking = false
      }
    } catch (failure: Exception) {
      speaking = false
      synchronized(spoken) { spoken.remove(speakId) }
      error = noVoice()
    }
  }
}
