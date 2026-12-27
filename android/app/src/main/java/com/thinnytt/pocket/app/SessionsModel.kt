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
import com.thinnytt.pocket.core.Project
import com.thinnytt.pocket.core.SessionDetail
import com.thinnytt.pocket.core.SessionSummary
import java.time.Instant
import java.util.concurrent.atomic.AtomicLong
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** The text and the reasoning a session at work streams, until done or reset. */
data class LiveText(val text: String = "", val thinking: String = "")

/**
 * The sessions of the Mac: the lists, the approvals that wait, the sessions read whole with
 * their stream. The events of the link keep everything fresh without a read; the screens
 * read the lists and the actions here, and nothing is written on disk. The scope is the one
 * of the state, taken from outside: the reads the model asks on its own live and die with
 * the state, they do not survive it on a pool of their own.
 */
class SessionsModel(
  private val access: DaemonAccess,
  private val notifier: Notifier,
  /** The words of an error of the daemon, as the state writes them. */
  private val words: (DaemonError) -> String,
  /** The scope of the state: the lane every event, read and action of this model runs on. */
  private val scope: CoroutineScope,
) {

  /** The main sessions, without their subagents, in the order of the daemon. */
  var sessions: List<SessionSummary> by mutableStateOf(emptyList())
    private set

  /** The approvals that wait for the owner, the oldest first. */
  var approvals: List<Approval> by mutableStateOf(emptyList())
    private set

  /** The projects of the Mac, as the page of a new order reads them. */
  var projects: List<Project> by mutableStateOf(emptyList())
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
   * The generation of the model: [clear] bumps it, and a read that started in a generation
   * that is over writes nothing back, neither the state nor the words of an error. Without
   * it, a read of a dead pairing that answers after the unpairing would fill the lists of
   * the pairing that followed.
   */
  private val generation = AtomicLong(0L)

  /** The order of the reads of a transcript, one number for each read that starts. */
  private val reads = AtomicLong(0L)

  /** The read that wrote each transcript last, by identifier (see [reads]). */
  private val detailWrites = HashMap<String, Long>()

  /**
   * The sessions the owner stopped: the end of a turn he stopped is his doing, not a news
   * to be told. Neither the answer of the stop nor the event that follows it tells it; the
   * mark goes when the end was seen or the session left the list, so a turn opened again
   * after a stop ends its own life.
   */
  private val stopped = mutableSetOf<String>()

  /**
   * The reads the events ask for on their own (a turn that ends reads its transcript again,
   * a tool result too) run on [scope], the lane of the state: one at a time, off the caller
   * of [apply], like the reads of the transport itself, and cancelled when the state dies.
   * Each one is quiet: it says nothing in [error], which the user may be reading while it
   * runs.
   */

  /** Reads the list again: the closed sessions come only when the screen asks for them. */
  suspend fun refresh() {
    val stamp = generation.get()
    asked(stamp) { reader -> reader.sessions(activeOnly = !showClosed) }?.let { list ->
      if (current(stamp)) {
        sessions = list
      }
    }
  }

  /** Reads one session whole, with its transcript, into [details]. */
  suspend fun open(id: String) {
    readDetail(id, generation.get(), quiet = false)
  }

  /**
   * Reads the projects of the daemon, for the page of a new order: the read is stamped
   * like the others, and the words of a failure land in [error], never a crash of the
   * screen that asked for them.
   */
  suspend fun readProjects() {
    val stamp = generation.get()
    asked(stamp) { reader -> reader.projects() }?.let { list ->
      if (current(stamp)) {
        projects = list
      }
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
   * transcript that was read and must be read again is asked on [scope]. */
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
        // The approval does not outlive its answer: whatever surface answered it, its
        // notification leaves the tray.
        notifier.approvalAnswered(event.approval.id)
        // The tool got its result: a transcript that was read holds it now.
        if (details.containsKey(event.approval.sessionId)) {
          readAgain(event.approval.sessionId)
        }
      }
      else -> Unit
    }
  }

  /**
   * Sends an order to a session at rest, then reads its transcript again. True when the
   * daemon took the order: the composer of the screen empties its field only then, and a
   * failure (a daemon away, a refusal, a session that runs) leaves the text under the
   * words of the error, ready to be sent again.
   */
  suspend fun send(id: String, prompt: String): Boolean {
    val stamp = generation.get()
    var taken = false
    acted(stamp, id) { reader ->
      reader.sendMessage(id, prompt)
      taken = true
    }
    if (taken && current(stamp)) {
      open(id)
    }
    return taken
  }

  /** Runs the last order again. */
  suspend fun retry(id: String) {
    val stamp = generation.get()
    acted(stamp, id) { reader -> reader.retry(id) }?.let { session ->
      if (current(stamp)) {
        upsert(session)
      }
    }
  }

  /** Stops the turn that runs. Its end is the doing of the owner: it is not told. */
  suspend fun cancel(id: String) {
    val stamp = generation.get()
    // The mark goes on before the call: an event that ends the session while the stop runs
    // is the end of a turn the owner stopped all the same.
    stopped.add(id)
    val session = acted(stamp, id) { reader -> reader.cancel(id) }
    if (session == null) {
      // The stop did not go: the daemon did not stop the turn, its end stays a news.
      stopped.remove(id)
    } else if (current(stamp)) {
      upsert(session)
    }
  }

  /** Opens again a session the owner closed. */
  suspend fun reopen(id: String) {
    val stamp = generation.get()
    acted(stamp, id) { reader -> reader.reopen(id) }?.let { session ->
      if (current(stamp)) {
        upsert(session)
      }
    }
  }

  /**
   * Closes a session. True when the daemon took the call: the page of the session comes
   * back to the list only then, and a failure leaves the page on its words of error.
   */
  suspend fun archive(id: String): Boolean {
    val stamp = generation.get()
    val session = acted(stamp, id) { reader -> reader.archive(id) }
    if (session != null && current(stamp)) {
      upsert(session)
    }
    return session != null
  }

  /**
   * Deletes a session: its row and its detail go. True when the daemon took the call: the
   * page of the session comes back to the list only then, and a failure leaves the page on
   * its words of error.
   */
  suspend fun delete(id: String): Boolean {
    val stamp = generation.get()
    val taken = acted(stamp, id) { reader -> reader.deleteSession(id) } != null
    if (taken && current(stamp)) {
      leave(id)
    }
    return taken
  }

  /** Answers an approval, then reads the transcript of its session again. */
  suspend fun resolve(approvalId: String, decision: ApprovalDecision, note: String? = null) {
    val target = approvals.firstOrNull { it.id == approvalId } ?: return
    val stamp = generation.get()
    acted(stamp, approvalId) { reader -> reader.resolveApproval(approvalId, decision, note) }?.let { _ ->
      if (current(stamp)) {
        approvals = approvals.filterNot { it.id == approvalId }
        open(target.sessionId)
      }
      // The answer went: the notification does not outlive it, whatever road answered.
      notifier.approvalAnswered(approvalId)
    }
  }

  /** Starts a session with a first order, then reads it whole. Null when the daemon refused. */
  suspend fun create(order: NewOrder): SessionSummary? {
    val session = asked { reader -> reader.createSession(order) } ?: return null
    open(session.id)
    return session
  }

  /** Everything forgotten: an unpairing, or a token the daemon refused. The reads of the
   * generation that ends are left behind: their answers will write nothing. */
  fun clear() {
    generation.incrementAndGet()
    sessions = emptyList()
    approvals = emptyList()
    projects = emptyList()
    synchronized(detailWrites) { detailWrites.clear() }
    details.clear()
    live.clear()
    busy.clear()
    stopped.clear()
    error = null
    showClosed = false
  }

  /** True while the generation this read started in is still the one at work: its writes may land. */
  private fun current(stamp: Long): Boolean {
    return stamp == generation.get()
  }

  /**
   * One call to the daemon: a refusal hands the device back to the application, any other
   * failure of the daemon is said in words, and the cancellation of the coroutine is never
   * swallowed. A read that the generation left behind writes nothing, and a quiet one (the
   * reads of the events) never touches [error] at all.
   */
  private suspend fun <T> asked(
    stamp: Long = generation.get(),
    quiet: Boolean = false,
    block: suspend (DaemonClient) -> T,
  ): T? {
    val reader = access.client() ?: return null
    if (!quiet && current(stamp)) {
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
      if (!quiet && current(stamp)) {
        error = words(failure)
      }
      null
    }
  }

  /**
   * One action on a session or an approval: [busy] holds its identifier while it runs, so
   * a second tap on the same one does nothing. The action carries the stamp of the
   * generation it started in, and the caller writes nothing back when that generation is
   * over: an answer of an archive or of a retry that lands after a [clear] (an unpairing,
   * a token the daemon refused) stays behind, like the answer of a read.
   */
  private suspend fun <T> acted(stamp: Long, id: String, block: suspend (DaemonClient) -> T): T? {
    if (!busy.add(id)) {
      return null
    }
    try {
      return asked(stamp) { reader -> block(reader) }
    } finally {
      busy.remove(id)
    }
  }

  /**
   * One session upserted from an event or from an answer: a main open session takes or
   * replaces its row, a closed one or a subagent leaves the list, and a detail that was
   * read keeps its messages under the new summary. A turn that ends on its own tells the
   * notifier once; a row the owner closed or archived is an action of the owner, not an
   * end of turn, and is not told.
   */
  private fun upsert(session: SessionSummary) {
    val previous = sessions.firstOrNull { it.id == session.id }
    val leaves = !session.isOpen || session.isSubagent
    sessions = when {
      leaves -> sessions.filterNot { it.id == session.id }
      previous != null -> sessions.map { row -> if (row.id == session.id) session else row }
      else -> sessions + session
    }
    details[session.id]?.let { detail ->
      details[session.id] = detail.copy(session = session)
    }
    if (leaves) {
      // A session that left has had its end accounted, whatever the owner did to it.
      stopped.remove(session.id)
    } else if (previous != null && (previous.isRunning || previous.isWaiting) && (session.isDone || session.isFailed)) {
      // The end of a turn the owner stopped is his doing, not a news to be told: the mark
      // is consumed there. Any other end is told once.
      if (!stopped.remove(session.id)) {
        notifier.turnEnded(session)
      }
    }
  }

  /** A session that left: its row and its detail go. */
  private fun leave(id: String) {
    sessions = sessions.filterNot { it.id == id }
    details.remove(id)
    stopped.remove(id)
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

  /** A piece of the live text of a session at work: reset starts the two buffers over, done
   * empties them and reads the transcript again, once, when it was read and the message is
   * on the Mac by then. */
  private fun streamed(event: DaemonEvent.StreamDelta) {
    val current = if (event.reset) LiveText() else live[event.sessionId] ?: LiveText()
    if (event.done) {
      live.remove(event.sessionId)
      if (details.containsKey(event.sessionId)) {
        readAgain(event.sessionId)
      }
      return
    }
    live[event.sessionId] = if (event.thinking) {
      LiveText(text = current.text, thinking = current.thinking + event.delta)
    } else {
      LiveText(text = current.text + event.delta, thinking = current.thinking)
    }
  }

  /**
   * One more read of a transcript, on its own: the caller of [apply] does not wait for it.
   * The read is stamped by the generation of this moment, so a [clear] that follows leaves
   * its answer behind, and it is quiet: it says nothing in [error].
   */
  private fun readAgain(id: String) {
    val stamp = generation.get()
    scope.launch { readDetail(id, stamp, quiet = true) }
  }

  /**
   * One read of a transcript, stamped by the generation it belongs to and by its order
   * among the reads of the same identifier: the one that started last is the one the
   * transcript keeps, whatever thread finishes first.
   */
  private suspend fun readDetail(id: String, stamp: Long, quiet: Boolean) {
    val order = reads.incrementAndGet()
    asked(stamp, quiet) { reader -> reader.session(id) }?.let { detail ->
      synchronized(detailWrites) {
        if (current(stamp) && order >= (detailWrites[id] ?: 0L)) {
          detailWrites[id] = order
          details[id] = detail
        }
      }
    }
  }

  /** The approvals, the oldest first; one that carries no date stands last. */
  private fun List<Approval>.oldestFirst(): List<Approval> {
    return sortedBy { it.createdAt ?: Instant.MAX }
  }
}
