package com.thinnytt.pocket.app

import com.thinnytt.pocket.core.Approval
import com.thinnytt.pocket.core.ApprovalDecision
import com.thinnytt.pocket.core.ChatMessage
import com.thinnytt.pocket.core.DaemonClient
import com.thinnytt.pocket.core.DaemonError
import com.thinnytt.pocket.core.DaemonEvent
import com.thinnytt.pocket.core.GlanceReader
import com.thinnytt.pocket.core.Json
import com.thinnytt.pocket.core.NewOrder
import com.thinnytt.pocket.core.SessionDetail
import com.thinnytt.pocket.core.SessionSummary
import java.time.Instant
import kotlinx.coroutines.ExperimentalCoroutinesApi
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

  /** The words of an error of the daemon, as this test writes them: one line, deterministic. */
  private fun wordsOf(error: DaemonError): String = "the daemon failed: ${error.message}"

  /** The model of the test: the store holds the throwaway token, the notifier records. */
  private fun theModel(): SessionsModel {
    runBlocking { store.write(TOKEN, BASE) }
    model = SessionsModel(access, notifier, ::wordsOf)
    return model
  }

  @Test
  @Suppress("UNCHECKED_CAST")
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
  @Suppress("UNCHECKED_CAST")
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
    // The turn is over: the buffers are emptied and the detail is read again, once.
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
  @Suppress("UNCHECKED_CAST")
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
    awaitCalls("POST", "/api/approvals/a-1/resolve", 1)
    awaitCalls("GET", "/api/sessions/s-1", 1)
    runCurrent()
    val call = transport.callsTo("POST", "/api/approvals/a-1/resolve").single()
    assertTrue(call.body.contains("\"decision\":\"allow\""))
    assertTrue(call.body.contains("\"note\":\"d accord\""))
    assertEquals("Bearer $TOKEN", call.headers["Authorization"])
    assertTrue(model.approvals.isEmpty())
    assertNotNull(model.details["s-1"])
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
    model.send("s-1", "Va jusqu au bout")
    awaitCalls("POST", "/api/sessions/s-1/messages", 1)
    awaitCalls("GET", "/api/sessions/s-1", 2)
    runCurrent()
    assertEquals("""{"prompt":"Va jusqu au bout"}""", transport.callsTo("POST", "/api/sessions/s-1/messages").single().body)
    assertEquals(2, transport.callsTo("GET", "/api/sessions/s-1").size)
    assertFalse(model.busy.contains("s-1"))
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
