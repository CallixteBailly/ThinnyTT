package com.thinnytt.pocket.app

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.mutableStateSetOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateMap
import androidx.compose.runtime.snapshots.SnapshotStateSet
import com.thinnytt.pocket.core.Approval
import com.thinnytt.pocket.core.ApprovalDecision
import com.thinnytt.pocket.core.ChatMessage
import com.thinnytt.pocket.core.DaemonClient
import com.thinnytt.pocket.core.DaemonError
import com.thinnytt.pocket.core.DaemonEvent
import com.thinnytt.pocket.core.NewOrder
import com.thinnytt.pocket.core.SessionDetail
import com.thinnytt.pocket.core.SessionSummary
import java.time.Instant
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/** The text and the reasoning a session at work streams, until done or reset. */
data class LiveText(val text: String = "", val thinking: String = "")

/**
 * The sessions of the Mac: the lists, the approvals that wait, the sessions read whole with
 * their stream. The events of the link keep everything fresh without a read; the screens
 * read the lists and the actions here, and nothing is written on disk.
 */
class SessionsModel(
  private val access: DaemonAccess,
  private val notifier: Notifier,
  /** The words of an error of the daemon, as the state writes them. */
  private val words: (DaemonError) -> String,
) {

  /** The main sessions, without their subagents, in the order of the daemon. */
  var sessions: List<SessionSummary> by mutableStateOf(emptyList())
    private set

  /** The approvals that wait for the owner, the oldest first. */
  var approvals: List<Approval> by mutableStateOf(emptyList())
    private set

  /** What was read whole, by identifier. Nothing is written on disk. */
  val details: SnapshotStateMap<String, SessionDetail> = mutableStateMapOf()

  /** The stream of the sessions at work, by identifier. */
  val live: SnapshotStateMap<String, LiveText> = mutableStateMapOf()

  /** The identifiers whose action is in flight: a second tap does nothing. */
  val busy: SnapshotStateSet<String> = mutableStateSetOf()

  var error: String? by mutableStateOf(null)
    private set

  var showClosed: Boolean by mutableStateOf(false)

  /**
   * The reads the events ask for on their own (a turn that ends reads its transcript again,
   * a tool result too): one at a time, off the caller of [apply], like the reads of the
   * transport itself.
   */
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

  /** Reads the list again: the closed sessions come only when the screen asks for them. */
  suspend fun refresh() {
    asked { reader ->
      sessions = reader.sessions(activeOnly = !showClosed)
    }
  }

  /** Reads one session whole, with its transcript, into [details]. */
  suspend fun open(id: String) {
    asked { reader ->
      details[id] = reader.session(id)
    }
  }

  /** A session of the list, or the one its detail holds when the list no longer carries it. */
  fun session(id: String): SessionSummary? {
    return sessions.firstOrNull { it.id == id } ?: details[id]?.session
  }

  /** The approvals that wait, for this session. */
  fun approvalsOf(sessionId: String): List<Approval> {
    return approvals.filter { it.sessionId == sessionId }
  }

  /** The rules of the link, one event at a time. Nothing here calls the daemon, but a
   * transcript that must be read again is asked on [scope]. */
  fun apply(event: DaemonEvent) {
    when (event) {
      is DaemonEvent.Snapshot -> {
        sessions = event.sessions.filter { session -> session.isOpen && !session.isSubagent }
        approvals = event.approvals.filter { it.isPending }.oldestFirst()
      }
      is DaemonEvent.SessionUpdated -> upsert(event.session)
      is DaemonEvent.SessionDeleted -> leave(event.id)
      is DaemonEvent.SessionMessage -> stored(event.sessionId, event.message)
      is DaemonEvent.StreamDelta -> streamed(event)
      is DaemonEvent.ApprovalCreated -> {
        val approval = event.approval
        if (approval.isPending && approvals.none { it.id == approval.id }) {
          approvals = (approvals + approval).oldestFirst()
          notifier.approvalWaiting(approval, session(approval.sessionId)?.title ?: "")
        }
      }
      is DaemonEvent.ApprovalResolved -> {
        approvals = approvals.filterNot { it.id == event.approval.id }
        // The tool got its result: a transcript that was read holds it now.
        if (details.containsKey(event.approval.sessionId)) {
          readAgain(event.approval.sessionId)
        }
      }
      else -> Unit
    }
  }

  /** Sends an order to a session at rest, then reads its transcript again. */
  suspend fun send(id: String, prompt: String) {
    acted(id) { reader ->
      reader.sendMessage(id, prompt)
      readAgain(id)
    }
  }

  /** Runs the last order again. */
  suspend fun retry(id: String) {
    acted(id) { reader -> upsert(reader.retry(id)) }
  }

  /** Stops the turn that runs. */
  suspend fun cancel(id: String) {
    acted(id) { reader -> upsert(reader.cancel(id)) }
  }

  /** Opens again a session the owner closed. */
  suspend fun reopen(id: String) {
    acted(id) { reader -> upsert(reader.reopen(id)) }
  }

  /** Closes a session. */
  suspend fun archive(id: String) {
    acted(id) { reader -> upsert(reader.archive(id)) }
  }

  /** Deletes a session: its row and its detail go. */
  suspend fun delete(id: String) {
    acted(id) { reader ->
      reader.deleteSession(id)
      leave(id)
    }
  }

  /** Answers an approval, then reads the transcript of its session again. */
  suspend fun resolve(approvalId: String, decision: ApprovalDecision, note: String? = null) {
    val target = approvals.firstOrNull { it.id == approvalId } ?: return
    acted(approvalId) { reader ->
      reader.resolveApproval(approvalId, decision, note)
      approvals = approvals.filterNot { it.id == approvalId }
      readAgain(target.sessionId)
    }
  }

  /** Starts a session with a first order, then reads it whole. Null when the daemon refused. */
  suspend fun create(order: NewOrder): SessionSummary? {
    val session = asked { reader -> reader.createSession(order) } ?: return null
    readAgain(session.id)
    return session
  }

  /** Everything forgotten: an unpairing, or a token the daemon refused. */
  fun clear() {
    sessions = emptyList()
    approvals = emptyList()
    details.clear()
    live.clear()
    busy.clear()
    error = null
    showClosed = false
  }

  /**
   * One call to the daemon: a refusal hands the device back to the application, any other
   * failure of the daemon is said in words, and the cancellation of the coroutine is never
   * swallowed. Null when nothing was read.
   */
  private suspend fun <T> asked(block: suspend (DaemonClient) -> T): T? {
    val reader = access.client() ?: return null
    error = null
    return try {
      block(reader)
    } catch (failure: DaemonError.Refused) {
      access.revoked()
      null
    } catch (failure: CancellationException) {
      throw failure
    } catch (failure: DaemonError) {
      error = words(failure)
      null
    }
  }

  /**
   * One action on a session or an approval: [busy] holds its identifier while it runs, so a
   * second tap on the same one does nothing.
   */
  private suspend fun acted(id: String, block: suspend (DaemonClient) -> Unit) {
    if (!busy.add(id)) {
      return
    }
    try {
      asked(block)
    } finally {
      busy.remove(id)
    }
  }

  /**
   * One session upserted from an event or from an answer: a main open session takes or
   * replaces its row, a closed one or a subagent leaves the list, and a detail that was
   * read keeps its messages under the new summary. A session that ran or waited and is now
   * done or failed tells the notifier once.
   */
  private fun upsert(session: SessionSummary) {
    val previous = sessions.firstOrNull { it.id == session.id }
    sessions = when {
      !session.isOpen || session.isSubagent -> sessions.filterNot { it.id == session.id }
      previous != null -> sessions.map { row -> if (row.id == session.id) session else row }
      else -> sessions + session
    }
    details[session.id]?.let { detail ->
      details[session.id] = detail.copy(session = session)
    }
    if (previous != null && (previous.isRunning || previous.isWaiting) && (session.isDone || session.isFailed)) {
      notifier.turnEnded(session)
    }
  }

  /** A session that left: its row and its detail go. */
  private fun leave(id: String) {
    sessions = sessions.filterNot { it.id == id }
    details.remove(id)
  }

  /** A message the daemon stored: it joins a transcript that was read, once, and the live
   * text it came from goes. */
  private fun stored(sessionId: String, message: ChatMessage) {
    details[sessionId]?.let { detail ->
      if (detail.messages.none { it.id == message.id }) {
        details[sessionId] = detail.copy(messages = detail.messages + message)
      }
    }
    live.remove(sessionId)
  }

  /** A piece of the live text of a session at work: reset starts the two buffers over,
   * done empties them and reads the transcript again, once, the message being on the Mac. */
  private fun streamed(event: DaemonEvent.StreamDelta) {
    val current = if (event.reset) LiveText() else live[event.sessionId] ?: LiveText()
    if (event.done) {
      live.remove(event.sessionId)
      readAgain(event.sessionId)
      return
    }
    live[event.sessionId] = if (event.thinking) {
      LiveText(text = current.text, thinking = current.thinking + event.delta)
    } else {
      LiveText(text = current.text + event.delta, thinking = current.thinking)
    }
  }

  /** One more read of a transcript, on its own: the caller of [apply] does not wait for it. */
  private fun readAgain(id: String) {
    scope.launch { open(id) }
  }

  /** The approvals, the oldest first; one that carries no date stands last. */
  private fun List<Approval>.oldestFirst(): List<Approval> {
    return sortedBy { it.createdAt ?: Instant.MAX }
  }
}
