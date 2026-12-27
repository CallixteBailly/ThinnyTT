package com.thinnytt.pocket.app

import com.thinnytt.pocket.core.Approval
import com.thinnytt.pocket.core.ApprovalDecision
import com.thinnytt.pocket.core.ChatMessage
import com.thinnytt.pocket.core.DaemonClient
import com.thinnytt.pocket.core.DaemonError
import com.thinnytt.pocket.core.DaemonEvent
import com.thinnytt.pocket.core.GlanceReader
import com.thinnytt.pocket.core.HttpPayload
import com.thinnytt.pocket.core.HttpTransport
import com.thinnytt.pocket.core.Json
import com.thinnytt.pocket.core.NewOrder
import com.thinnytt.pocket.core.Project
import com.thinnytt.pocket.core.SessionDetail
import com.thinnytt.pocket.core.SessionSummary
import com.thinnytt.pocket.core.model.DaemonAccess
import com.thinnytt.pocket.core.model.LiveText
import com.thinnytt.pocket.core.model.SessionsModel
import java.net.URL
import java.time.Instant
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The model of the sessions: the list it reads, the events that keep it fresh without a
 * read, the two buffers of the stream, the transcript that follows, the approvals that
 * wait and are answered, and the actions that each take their route. Every test steps the
 * clock of `runTest` on the eager dispatcher of [PhoneTest]; [PhoneTest.awaitCalls] keeps
 * the reads of the pool of the core inside the steps, the follow-up reads included.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class SessionsModelTest : PhoneTest() {

  private val notifier = RecordingNotifier()

  /**
   * The lane the models of this test run on: one lane on the pool of IO, the shape of the
   * state's own dispatcher on the device. One instance per test method, never cancelled:
   * a `limitedParallelism(1)` view holds no thread of its own.
   */
  private val modelScope = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1))

  /** The access of the test: the client built on the scripted transport, a refusal said by a flag. */
  private val access = object : DaemonAccess {
    var revoked = false
    override fun client(): DaemonClient = DaemonClient(BASE, store, transport)
    override suspend fun revoked() {
      revoked = true
      model.clear()
    }
  }

  private lateinit var model: SessionsModel

  /** The words of an error of the daemon, as this test writes them: the message itself. */
  private fun wordsOf(error: DaemonError): String = error.message ?: ""

  /** The model of the test, built on the access given: the store holds the throwaway token. */
  private fun theModelOver(over: DaemonAccess): SessionsModel {
    runBlocking { store.write(TOKEN, BASE) }
    model = SessionsModel(over, notifier, ::wordsOf, modelScope)
    return model
  }

  /** The model of the test, built on the scope given and the transport given. */
  private fun theModelOn(scope: CoroutineScope, transport: HttpTransport): SessionsModel {
    runBlocking { store.write(TOKEN, BASE) }
    val over = object : DaemonAccess {
      override fun client(): DaemonClient = DaemonClient(BASE, store, transport)
      override suspend fun revoked() {}
    }
    model = SessionsModel(over, notifier, ::wordsOf, scope)
    return model
  }

  /** The model of the test, built on the access over the scripted transport. */
  private fun theModel(): SessionsModel = theModelOver(access)

  @Test
  fun theListReadsTheMainSessions() = runTest(dispatcher) {
    transport.reply("GET", "/api/sessions", 200, Specimens.sessions())
    val model = theModel()
    model.refresh()
    awaitCalls("GET", "/api/sessions", 1)
    runCurrent()
    val expected = GlanceReader(Json.parse(Specimens.sessions()) as Map<String, Any?>)
      .list("sessions").map { SessionSummary.decode(it) }
    assertEquals(expected, model.sessions)
    assertEquals(2, model.sessions.size)
    assertTrue(model.sessions.none { it.isSubagent })
    assertEquals(1, transport.callsTo("GET", "/api/sessions").size)
  }

  @Test
  fun theClosedSessionsComeOnlyWhenAsked() = runTest(dispatcher) {
    transport.reply("GET", "/api/sessions", 200, Specimens.sessions())
    val model = theModel()
    model.refresh()
    awaitCalls("GET", "/api/sessions", 1)
    runCurrent()
    // By default the list asks for the active ones alone.
    assertTrue(transport.calls().last().url.endsWith("activeOnly=true"))
    model.showClosed = true
    model.refresh()
    awaitCalls("GET", "/api/sessions", 2)
    runCurrent()
    // The closed ones come when asked: the client writes no flag then, and the daemon reads
    // its absence as activeOnly=false.
    assertFalse(transport.calls().last().url.contains("activeOnly"))
    assertEquals(2, transport.callsTo("GET", "/api/sessions").size)
  }

  @Test
  fun aSessionIsReadWholeWhenOpened() = runTest(dispatcher) {
    transport.reply("GET", "/api/sessions/s-1", 200, Specimens.sessionDetail())
    val model = theModel()
    model.open("s-1")
    awaitCalls("GET", "/api/sessions/s-1", 1)
    runCurrent()
    val expected = SessionDetail.decode(Json.parse(Specimens.sessionDetail()) as Map<String, Any?>)
    assertEquals(expected, model.details["s-1"])
    val detail = model.details["s-1"]!!
    assertEquals(8, detail.messages.size)
    assertEquals(0, detail.usage.turns)
    assertEquals(0.0, detail.usage.costUsd, 0.0)
  }

  @Test
  fun theEventsUpsertAndRemoveWithoutARead() = runTest(dispatcher) {
    transport.reply("GET", "/api/sessions/s-1", 200, Specimens.sessionDetail())
    val model = theModel()
    // A session that was never seen joins the list; a second update of the same one
    // replaces its row, and the list never grows.
    model.apply(DaemonEvent.SessionUpdated(aSession("s-1", "running")))
    assertEquals(listOf("s-1"), model.sessions.map { it.id })
    model.apply(DaemonEvent.SessionUpdated(aSession("s-1", "waiting_approval")))
    assertEquals(1, model.sessions.size)
    assertTrue(model.sessions.single().isWaiting)
    model.apply(DaemonEvent.SessionUpdated(aSession("s-2", "running")))
    assertEquals(listOf("s-1", "s-2"), model.sessions.map { it.id })
    // A closed session leaves the list; a subagent never joins it.
    val closed = aSession("s-2", "completed").copy(closedAt = Instant.parse("2026-01-01T00:00:00Z"))
    model.apply(DaemonEvent.SessionUpdated(closed))
    assertEquals(listOf("s-1"), model.sessions.map { it.id })
    model.apply(DaemonEvent.SessionUpdated(aSession("s-3", "running").copy(parentSessionId = "s-1")))
    assertEquals(listOf("s-1"), model.sessions.map { it.id })
    // A detail read once is kept fresh by the events of its session.
    model.open("s-1")
    awaitCalls("GET", "/api/sessions/s-1", 1)
    runCurrent()
    assertNotNull(model.details["s-1"])
    val before = transport.calls().size
    model.apply(DaemonEvent.SessionDeleted("s-1"))
    assertTrue(model.sessions.isEmpty())
    assertNull(model.details["s-1"])
    // Not one call was made by the events: the daemon tells, the phone does not ask.
    assertEquals(before, transport.calls().size)
  }

  @Test
  fun theTranscriptFollowsTheStreamInTwoBuffers() = runTest(dispatcher) {
    transport.reply("GET", "/api/sessions/s-1", 200, Specimens.sessionDetail())
    val model = theModel()
    model.open("s-1")
    awaitCalls("GET", "/api/sessions/s-1", 1)
    runCurrent()
    model.apply(DaemonEvent.StreamDelta("s-1", "Hel", done = false, thinking = false, reset = true))
    model.apply(DaemonEvent.StreamDelta("s-1", "lo", done = false, thinking = false, reset = false))
    model.apply(DaemonEvent.StreamDelta("s-1", "je pense", done = false, thinking = true, reset = false))
    assertEquals(LiveText(text = "Hello", thinking = "je pense"), model.live["s-1"])
    // The turn is over: the buffers are emptied and the detail that was read is read again.
    model.apply(DaemonEvent.StreamDelta("s-1", "", done = true, thinking = false, reset = false))
    assertNull(model.live["s-1"])
    awaitCalls("GET", "/api/sessions/s-1", 2)
    runCurrent()
  }

  @Test
  fun aStoredMessageJoinsTheReadTranscriptOnce() = runTest(dispatcher) {
    transport.reply("GET", "/api/sessions/s-1", 200, Specimens.sessionDetail())
    val model = theModel()
    model.open("s-1")
    awaitCalls("GET", "/api/sessions/s-1", 1)
    runCurrent()
    val before = model.details["s-1"]!!.messages.size
    val message = ChatMessage(
      id = "m-9",
      sessionId = "s-1",
      role = "assistant",
      kind = "",
      content = "Releve fait : 12 cm.",
      toolName = "",
      toolInput = "",
      toolStatus = "",
      toolOutput = "",
      toolCallId = "",
      filePaths = emptyList(),
      durationMs = 0,
      createdAt = null,
    )
    model.live["s-1"] = LiveText(text = "Releve fait", thinking = "")
    model.apply(DaemonEvent.SessionMessage("s-1", message))
    model.apply(DaemonEvent.SessionMessage("s-1", message))
    assertEquals(before + 1, model.details["s-1"]!!.messages.size)
    assertEquals(message, model.details["s-1"]!!.messages.last())
    // The text that streamed is now stored: the buffer of the live text went.
    assertNull(model.live["s-1"])
  }

  @Test
  fun anApprovalThatComesIsListedAndTold() = runTest(dispatcher) {
    val model = theModel()
    // The approval of the specimen, made pending: the capture holds the two it decided.
    val payload = Json.parse(Specimens.snapshot()) as Map<String, Any?>
    val approval = GlanceReader(payload).list("approvals").map { Approval.decode(it) }
      .first().copy(status = "pending")
    model.apply(DaemonEvent.ApprovalCreated(approval))
    assertEquals(listOf(approval), model.approvals)
    assertEquals(listOf("approvalWaiting ${approval.id}"), notifier.told)
    // A snapshot alone says nothing: its approvals are the decided ones, none pending.
    model.apply(DaemonEvent.decode("""{"type":"snapshot","payload":${Specimens.snapshot()}}"""))
    runCurrent()
    assertTrue(model.approvals.isEmpty())
    assertEquals(1, notifier.told.size)
  }

  @Test
  fun aSnapshotReplacesTheListWithTheMainOpenSessions() = runTest(dispatcher) {
    val model = theModel()
    model.apply(DaemonEvent.SessionUpdated(aSession("s-1", "running")))
    val closed = aSession("s-9", "completed").copy(closedAt = Instant.parse("2026-01-01T00:00:00Z"))
    val subagent = aSession("s-8", "running").copy(parentSessionId = "s-1")
    model.apply(
      DaemonEvent.Snapshot(
        sessions = listOf(closed, subagent, aSession("s-2", "waiting_approval")),
        approvals = emptyList(),
        assistantMessages = emptyList(),
        projects = emptyList(),
        schedules = emptyList(),
      ),
    )
    // The list of the snapshot replaces the one before: the main open sessions alone.
    assertEquals(listOf("s-2"), model.sessions.map { it.id })
    assertTrue(model.sessions.single().isWaiting)
    // A snapshot alone says nothing to the owner.
    assertEquals(0, notifier.told.size)
  }

  @Test
  fun anApprovalThatIsResolvedReReadsAReadTranscriptOnly() = runTest(dispatcher) {
    transport.reply("GET", "/api/sessions/s-1", 200, Specimens.sessionDetail())
    val model = theModel()
    // No detail was read yet: the resolution removes the approval and asks for no read.
    model.apply(DaemonEvent.ApprovalCreated(anApproval("a-1", "s-1")))
    val before = transport.calls().size
    model.apply(DaemonEvent.ApprovalResolved(anApproval("a-1", "s-1").copy(status = "allowed")))
    Thread.sleep(200)
    runCurrent()
    assertTrue(model.approvals.isEmpty())
    assertEquals(before, transport.calls().size)
    // A transcript that was read is read again: the tool got its result.
    model.apply(DaemonEvent.ApprovalCreated(anApproval("a-2", "s-1")))
    model.open("s-1")
    awaitCalls("GET", "/api/sessions/s-1", 1)
    runCurrent()
    model.apply(DaemonEvent.ApprovalResolved(anApproval("a-2", "s-1").copy(status = "allowed")))
    awaitCalls("GET", "/api/sessions/s-1", 2)
    runCurrent()
    assertTrue(model.approvals.isEmpty())
  }

  @Test
  fun allowSendsTheDecisionAndTheNote() = runTest(dispatcher) {
    transport.reply(
      "POST",
      "/api/approvals",
      200,
      """{"approval":{"id":"a-1","sessionId":"s-1","agentType":"claude","toolName":"Bash","status":"allowed"}}""",
    )
    transport.reply("GET", "/api/sessions/s-1", 200, Specimens.sessionDetail())
    val model = theModel()
    model.apply(DaemonEvent.ApprovalCreated(anApproval("a-1", "s-1")))
    model.resolve("a-1", ApprovalDecision.ALLOW, "d accord")
    // The transcript of the session was read before resolve came back.
    assertNotNull(model.details["s-1"])
    awaitCalls("POST", "/api/approvals/a-1/resolve", 1)
    awaitCalls("GET", "/api/sessions/s-1", 1)
    runCurrent()
    val call = transport.callsTo("POST", "/api/approvals/a-1/resolve").single()
    assertTrue(call.body.contains("\"decision\":\"allow\""))
    assertTrue(call.body.contains("\"note\":\"d accord\""))
    assertEquals("Bearer $TOKEN", call.headers["Authorization"])
    assertTrue(model.approvals.isEmpty())
    assertFalse(model.busy.contains("a-1"))
  }

  @Test
  fun anOrderTypedIsPostedAndTheSessionReadAgain() = runTest(dispatcher) {
    transport.reply("POST", "/api/sessions/s-1/messages", 200, Specimens.sessionDetail())
    transport.reply("GET", "/api/sessions/s-1", 200, Specimens.sessionDetail())
    val model = theModel()
    model.open("s-1")
    awaitCalls("GET", "/api/sessions/s-1", 1)
    runCurrent()
    assertTrue(model.send("s-1", "Va jusqu au bout"))
    awaitCalls("POST", "/api/sessions/s-1/messages", 1)
    awaitCalls("GET", "/api/sessions/s-1", 2)
    runCurrent()
    assertEquals("""{"prompt":"Va jusqu au bout"}""", transport.callsTo("POST", "/api/sessions/s-1/messages").single().body)
    assertEquals(2, transport.callsTo("GET", "/api/sessions/s-1").size)
    assertFalse(model.busy.contains("s-1"))
  }

  @Test
  fun anOrderTheDaemonDidNotTakeSaysSo() = runTest(dispatcher) {
    transport.reply("POST", "/api/sessions/s-1/messages", 409, "{\"error\":\"the session runs\"}")
    val model = theModel()
    // The daemon refused the order: the sender is told, the words of the failure stand in
    // the line of the error, and the transcript was not read again.
    assertFalse(model.send("s-1", "Arrose le jardin"))
    awaitCalls("POST", "/api/sessions/s-1/messages", 1)
    runCurrent()
    assertNotNull(model.error)
    assertEquals(0, transport.callsTo("GET", "/api/sessions/s-1").size)
    assertFalse(model.busy.contains("s-1"))
  }

  @Test
  fun theProjectsAreReadThroughTheModel() = runTest(dispatcher) {
    transport.reply("GET", "/api/projects", 200, Specimens.projects())
    val model = theModel()
    model.readProjects()
    awaitCalls("GET", "/api/projects", 1)
    runCurrent()
    val expected = GlanceReader(Json.parse(Specimens.projects()) as Map<String, Any?>)
      .list("projects").map { Project.decode(it) }
    assertEquals(expected, model.projects)
    assertNull(model.error)
  }

  @Test
  fun aFailureOfTheProjectsIsSaidInWords() = runTest(dispatcher) {
    transport.reply("GET", "/api/projects", 500, "{\"error\":\"boom\"}")
    val model = theModel()
    model.readProjects()
    awaitCalls("GET", "/api/projects", 1)
    runCurrent()
    // A failure of the read stands in the line of the error, and nothing crashed.
    assertEquals("the daemon failed with 500", model.error)
    assertTrue(model.projects.isEmpty())
  }

  @Test
  fun aRefusalOfTheProjectsIsHandedToTheApplication() = runTest(dispatcher) {
    transport.reply("GET", "/api/projects", 401, "{\"error\":\"token revoked\"}")
    val model = theModel()
    model.readProjects()
    awaitCalls("GET", "/api/projects", 1)
    runCurrent()
    // The refusal goes to the application like the other reads: the pairing is forgotten,
    // and the line of the error says nothing.
    assertTrue(access.revoked)
    assertTrue(model.projects.isEmpty())
    assertNull(model.error)
  }

  @Test
  fun everyActionTakesItsRoute() = runTest(dispatcher) {
    transport.reply("GET", "/api/sessions/s-1", 200, Specimens.sessionDetail())
    transport.answerAll(200, """{"session":{"id":"s-1","title":"Veille du jardin","status":"completed"}}""")
    val model = theModel()
    model.open("s-1")
    awaitCalls("GET", "/api/sessions/s-1", 1)
    runCurrent()
    model.apply(DaemonEvent.SessionUpdated(aSession("s-1", "completed")))
    model.retry("s-1")
    awaitCalls("POST", "/api/sessions/s-1/retry", 1)
    runCurrent()
    model.cancel("s-1")
    awaitCalls("POST", "/api/sessions/s-1/cancel", 1)
    runCurrent()
    model.reopen("s-1")
    awaitCalls("POST", "/api/sessions/s-1/reopen", 1)
    runCurrent()
    model.archive("s-1")
    awaitCalls("POST", "/api/sessions/s-1/archive", 1)
    runCurrent()
    assertEquals(listOf("s-1"), model.sessions.map { it.id })
    model.delete("s-1")
    awaitCalls("DELETE", "/api/sessions/s-1", 1)
    runCurrent()
    // The deletion removes the row and the detail that was read.
    assertTrue(model.sessions.isEmpty())
    assertNull(model.details["s-1"])
  }

  @Test
  fun aTurnThatEndsIsToldOnce() = runTest(dispatcher) {
    val model = theModel()
    model.apply(DaemonEvent.SessionUpdated(aSession("s-1", "running")))
    model.apply(DaemonEvent.SessionUpdated(aSession("s-1", "completed")))
    model.apply(DaemonEvent.SessionUpdated(aSession("s-1", "completed")))
    assertEquals(listOf("turnEnded s-1"), notifier.told)
  }

  @Test
  fun aSessionTheOwnerClosesWhileItRunsIsNotToldItEnded() = runTest(dispatcher) {
    val model = theModel()
    model.apply(DaemonEvent.SessionUpdated(aSession("s-1", "running")))
    val archived = aSession("s-1", "completed").copy(closedAt = Instant.parse("2026-01-01T00:00:00Z"))
    model.apply(DaemonEvent.SessionUpdated(archived))
    // The row left the list: an action of the owner is not an end of turn to be told.
    assertTrue(model.sessions.isEmpty())
    assertTrue(notifier.told.isEmpty())
  }

  @Test
  fun aSessionTheOwnerStopsWhileItRunsIsNotToldItEnded() = runTest(dispatcher) {
    transport.answerAll(200, """{"session":{"id":"s-1","title":"Veille du jardin","status":"completed"}}""")
    val model = theModel()
    model.apply(DaemonEvent.SessionUpdated(aSession("s-1", "running")))
    model.cancel("s-1")
    awaitCalls("POST", "/api/sessions/s-1/cancel", 1)
    runCurrent()
    model.apply(DaemonEvent.SessionUpdated(aSession("s-1", "completed")))
    // The owner stopped the turn: neither the answer of the stop nor the event that follows
    // it is an end of turn to be told. Only the events and the reads in the background tell
    // the end of a turn the owner did not stop.
    assertTrue(notifier.told.isEmpty())
  }

  @Test
  fun aStopThatFailsLeavesTheEndANews() = runTest(dispatcher) {
    transport.reply("POST", "/api/sessions/s-1/cancel", 500, "{\"error\":\"boom\"}")
    val model = theModel()
    model.apply(DaemonEvent.SessionUpdated(aSession("s-1", "running")))
    model.cancel("s-1")
    awaitCalls("POST", "/api/sessions/s-1/cancel", 1)
    runCurrent()
    // The stop did not go: the daemon did not stop the turn, and its end is a news as any
    // other.
    model.apply(DaemonEvent.SessionUpdated(aSession("s-1", "completed")))
    assertEquals(listOf("turnEnded s-1"), notifier.told)
  }

  @Test
  fun createSendsWhatWasPicked() = runTest(dispatcher) {
    transport.reply(
      "POST",
      "/api/sessions",
      200,
      """{"session":{"id":"s-9","title":"Nouveautes du projet","agentType":"claude","status":"idle"}}""",
    )
    transport.reply("GET", "/api/sessions/s-9", 200, Specimens.sessionDetail())
    val model = theModel()
    val session = model.create(NewOrder("Releve les nouveautes", "p1", null, null))
    // The new session was read whole before create came back.
    assertNotNull(model.details["s-9"])
    awaitCalls("POST", "/api/sessions", 1)
    awaitCalls("GET", "/api/sessions/s-9", 1)
    runCurrent()
    assertEquals("s-9", session!!.id)
    assertEquals(
      """{"prompt":"Releve les nouveautes","projectId":"p1"}""",
      transport.callsTo("POST", "/api/sessions").single().body,
    )
    assertNotNull(model.details["s-9"])
  }

  @Test
  fun aRefusalIsHandedToTheApplication() = runTest(dispatcher) {
    transport.reply("GET", "/api/sessions", 401, "{\"error\":\"token revoked\"}")
    val model = theModel()
    model.refresh()
    awaitCalls("GET", "/api/sessions", 1)
    runCurrent()
    assertTrue(access.revoked)
    assertTrue(model.sessions.isEmpty())
    // The refusal goes to the application, not to the line of the error.
    assertNull(model.error)
  }

  @Test
  fun aFailureThatIsNotARefusalIsSaidInWords() = runTest(dispatcher) {
    transport.reply("GET", "/api/sessions", 500, "{\"error\":\"boom\"}")
    val model = theModel()
    model.refresh()
    awaitCalls("GET", "/api/sessions", 1)
    runCurrent()
    // A failure of the daemon stands in the line of the error, and nothing crashed.
    assertEquals("the daemon failed with 500", model.error)
    assertTrue(model.sessions.isEmpty())
  }

  @Test
  fun aBackgroundReadThatAnswersAfterAClearWritesNothing() = runTest(dispatcher) {
    transport.reply("GET", "/api/sessions/s-1", 200, Specimens.sessionDetail())
    // The re-read of the turn that ends holds behind the gate: the answer comes back late.
    val byCall = ByCallTransport(
      transport,
      listOf(
        ByCallTransport.Answer(200, Specimens.sessionDetail()),
        ByCallTransport.Answer(200, Specimens.sessionDetail(), held = true),
      ),
    )
    val model = theModelOver(
      object : DaemonAccess {
        override fun client(): DaemonClient = DaemonClient(BASE, store, byCall)
        override suspend fun revoked() {}
      },
    )
    model.open("s-1")
    awaitCalls("GET", "/api/sessions/s-1", 1)
    runCurrent()
    model.apply(DaemonEvent.StreamDelta("s-1", "", done = true, thinking = false, reset = false))
    // The re-read is in flight, held before its answer: everything is forgotten now.
    awaitCalls("GET", "/api/sessions/s-1", 2)
    runCurrent()
    model.clear()
    byCall.release()
    assertTrue(byCall.awaitAll())
    // One breath for the late answer to land where it may.
    Thread.sleep(200)
    runCurrent()
    // Nothing of the read that answered after the clear was written back.
    assertTrue(model.details.isEmpty())
    assertTrue(model.live.isEmpty())
    assertTrue(model.sessions.isEmpty())
    assertNull(model.error)
  }

  @Test
  fun anActionThatAnswersAfterAClearWritesNothing() = runTest(dispatcher) {
    transport.reply("GET", "/api/sessions/s-1", 200, Specimens.sessionDetail())
    // ByCallTransport records every call in the scripted transport behind it, which throws
    // on a call nobody planned: the route of the archive is planned for that record alone,
    // the answer comes from the by-call list, and the default answer of the wave takes any
    // call nothing planned.
    transport.reply("POST", "/api/sessions/s-1/archive", 200, "{}")
    transport.answerAll(200, """{"session":{"id":"s-1","title":"Veille du jardin","status":"completed"}}""")
    // The archive holds behind the gate: its answer comes back late, after the model was
    // cleared, and must not write a row back into the emptied list.
    val byCall = ByCallTransport(
      transport,
      listOf(
        ByCallTransport.Answer(200, Specimens.sessionDetail()),
        ByCallTransport.Answer(
          200,
          """{"session":{"id":"s-1","title":"Veille du jardin","status":"completed"}}""",
          held = true,
        ),
      ),
    )
    val model = theModelOver(
      object : DaemonAccess {
        override fun client(): DaemonClient = DaemonClient(BASE, store, byCall)
        override suspend fun revoked() {}
      },
    )
    // The list holds one row and its transcript was read: an archive that lands late
    // would write over both.
    model.apply(DaemonEvent.SessionUpdated(aSession("s-1", "running")))
    model.open("s-1")
    awaitCalls("GET", "/api/sessions/s-1", 1)
    runCurrent()
    // The action runs beside the test, on a one-lane dispatcher on the pool of IO, the
    // shape the screens get from the device.
    val action = launch(Dispatchers.IO.limitedParallelism(1)) { model.archive("s-1") }
    awaitCalls("POST", "/api/sessions/s-1/archive", 1)
    runCurrent()
    // Everything is forgotten while the archive is still held behind the gate.
    model.clear()
    byCall.release()
    assertTrue(byCall.awaitAll())
    // One breath for the late answer to land where it may.
    Thread.sleep(200)
    runCurrent()
    action.join()
    // Nothing of the action that answered after the clear was written back.
    assertTrue(model.sessions.isEmpty())
    assertTrue(model.details.isEmpty())
    assertTrue(model.busy.isEmpty())
    assertNull(model.error)
  }

  @Test
  fun aBackgroundReadThatFailsSaysNothing() = runTest(dispatcher) {
    transport.reply("GET", "/api/sessions/s-1", 200, Specimens.sessionDetail())
    val byCall = ByCallTransport(
      transport,
      listOf(
        ByCallTransport.Answer(200, Specimens.sessionDetail()),
        ByCallTransport.Answer(500, "{\"error\":\"boom\"}"),
      ),
    )
    val model = theModelOver(
      object : DaemonAccess {
        override fun client(): DaemonClient = DaemonClient(BASE, store, byCall)
        override suspend fun revoked() {}
      },
    )
    model.open("s-1")
    awaitCalls("GET", "/api/sessions/s-1", 1)
    runCurrent()
    // The re-read of the turn that ends fails: the line of the error is left as it was.
    model.apply(DaemonEvent.StreamDelta("s-1", "", done = true, thinking = false, reset = false))
    awaitCalls("GET", "/api/sessions/s-1", 2)
    assertTrue(byCall.awaitAll())
    Thread.sleep(200)
    runCurrent()
    assertNull(model.error)
    // The transcript that was read stands as it was.
    assertNotNull(model.details["s-1"])
  }

  @Test
  fun anActionOfTheSessionsDiesWithTheScopeOfTheState() {
    transport.reply("GET", "/api/sessions", 200, Specimens.sessions())
    // The read of the list is held: the scope dies while it runs, and the answer that
    // comes back after the release has nowhere to land.
    val held = HeldTransport(transport, 200, Specimens.sessions())
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1))
    try {
      val model = theModelOn(scope, held)
      val job = scope.launch { model.refresh() }
      assertTrue(held.entered.await(5, TimeUnit.SECONDS))
      scope.cancel()
      held.releaseHeld()
      assertTrue(held.finished.await(5, TimeUnit.SECONDS))
      // One breath for the cancelled continuation to die on the pool.
      Thread.sleep(100)
      assertTrue(model.sessions.isEmpty())
      assertTrue(model.details.isEmpty())
      assertTrue(notifier.told.isEmpty())
    } finally {
      scope.cancel()
    }
  }

  @Test
  fun aStreamThatEndsReadsOnlyAReadTranscriptAgain() = runTest(dispatcher) {
    transport.reply("GET", "/api/sessions", 200, Specimens.sessionDetail())
    val model = theModel()
    // A session that streams while its transcript was never read: the screen draws the live
    // text beside an empty transcript, and no read of it is asked.
    model.apply(DaemonEvent.StreamDelta("s-1", "Hel", done = false, thinking = false, reset = true))
    model.apply(DaemonEvent.StreamDelta("s-1", "", done = true, thinking = false, reset = false))
    runCurrent()
    Thread.sleep(200)
    assertTrue(model.live.isEmpty())
    assertEquals(0, transport.calls().size)
  }

  @Test
  fun theReadThatStartedLastWinsTheDetail() = runTest(dispatcher) {
    transport.reply("GET", "/api/sessions/s-1", 200, "{}")
    val byCall = ByCallTransport(
      transport,
      listOf(
        ByCallTransport.Answer(200, aDetailBody("Premier releve"), held = true),
        ByCallTransport.Answer(200, aDetailBody("Second releve")),
      ),
    )
    val model = theModelOver(
      object : DaemonAccess {
        override fun client(): DaemonClient = DaemonClient(BASE, store, byCall)
        override suspend fun revoked() {}
      },
    )
    // Two reads of the same session: the first is held, the second answers and finishes first.
    val first = launch { model.open("s-1") }
    assertTrue(byCall.awaitArrival())
    val second = launch { model.open("s-1") }
    second.join()
    byCall.release()
    first.join()
    // The read that started last is the one the detail keeps.
    assertEquals("Second releve", model.details["s-1"]!!.session.summary)
  }

  /** One transcript of the tests, with the last summary that tells its reads apart. */
  private fun aDetailBody(summary: String): String {
    return """{"session":{"id":"s-1","title":"Veille du jardin","agentType":"claude",""" +
      """"status":"completed","lastSummary":"$summary"},"messages":[],"usage":{}}"""
  }

  /** One session of the tests, at work on the garden of the examples. */
  private fun aSession(id: String, status: String): SessionSummary {
    return SessionSummary(
      id = id,
      title = "Veille du jardin",
      agent = "claude",
      projectId = "project-jardin",
      projectName = "Jardin",
      status = status,
      summary = "",
      progress = "",
      model = "",
      origin = "managed",
      parentSessionId = "",
      closedAt = null,
      lastActivityAt = null,
      statusSince = null,
      createdAt = null,
      costUsd = 0.0,
      lastTurnMs = 0,
    )
  }

  /** One approval that waits, of the tests. */
  private fun anApproval(id: String, sessionId: String): Approval {
    return Approval(
      id = id,
      sessionId = sessionId,
      agent = "claude",
      toolName = "Bash",
      description = "Lire le capteur du jardin",
      payloadJson = "{}",
      status = "pending",
      createdAt = null,
    )
  }
}

/**
 * The answers of one test, by the order of the calls: one call can be held behind a gate
 * until the test lets it go, so reads finish in an order the test chose. The calls are
 * recorded by the scripted transport behind, as every test of the phone reads them.
 */
private class ByCallTransport(
  private val behind: HttpTransport,
  private val answers: List<Answer>,
) : HttpTransport {

  /** One answer: its status, its body, and whether the call waits behind the gate. */
  class Answer(val status: Int, val body: String, val held: Boolean = false)

  private val seen = AtomicInteger(0)
  private val arrived = CountDownLatch(1)
  private val gate = CountDownLatch(1)
  private val back = CountDownLatch(answers.size)

  /** Lets the held call come back with its answer. */
  fun release() {
    gate.countDown()
  }

  /** Waits until the held call reached the gate. */
  fun awaitArrival(): Boolean {
    return arrived.await(5, TimeUnit.SECONDS)
  }

  /** Waits until every call came back, the held one included. */
  fun awaitAll(): Boolean {
    return back.await(5, TimeUnit.SECONDS)
  }

  override fun execute(method: String, url: URL, headers: Map<String, String>, body: ByteArray?): HttpPayload {
    val index = minOf(seen.getAndIncrement(), answers.size - 1)
    val answer = answers[index]
    val payload = behind.execute(method, url, headers, body)
    if (answer.held) {
      arrived.countDown()
      gate.await(5, TimeUnit.SECONDS)
    }
    back.countDown()
    return HttpPayload(answer.status, answer.body.toByteArray(Charsets.UTF_8))
  }
}
