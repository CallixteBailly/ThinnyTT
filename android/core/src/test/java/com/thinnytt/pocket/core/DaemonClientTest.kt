package com.thinnytt.pocket.core

import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** A token built at runtime: the prefix of the daemon, then 43 characters of base64 url. */
private val TEST_TOKEN = "tdv_" + "t".repeat(43)

class DaemonClientTest {

  private lateinit var daemon: FakeDaemon
  private lateinit var store: MemoryTokenStore

  @Before
  fun setUp() {
    daemon = FakeDaemon().start()
    store = MemoryTokenStore()
  }

  @After
  fun tearDown() {
    daemon.stop()
  }

  /** A paired device: a token kept for the base of the daemon of test. */
  private fun paired(): DaemonClient {
    runBlocking { store.write(TEST_TOKEN, daemon.base) }
    return DaemonClient(daemon.base, store)
  }

  @Test
  fun theTokenTravelsInTheHeaderAlone() = runBlocking {
    daemon.answer = { method, path, _ -> 200 to """{"echo":"$method $path"}""" }
    val answer = paired().call("POST", "/api/sessions/s-1/messages", mapOf("prompt" to "Releve les niveaux"))
    assertEquals(200, answer.status)
    val call = daemon.calls().single()
    assertEquals("POST", call.method)
    assertEquals("/api/sessions/s-1/messages", call.path)
    assertEquals("Bearer $TEST_TOKEN", call.authorization)
    assertFalse(call.path.contains("tdv_"))
    assertEquals("""{"prompt":"Releve les niveaux"}""", call.body)
    assertEquals("application/json; charset=utf-8", call.headers["Content-type"]?.first())
    assertEquals(setOf("echo"), (answer.body as Map<*, *>).keys)
  }

  @Test
  fun aBadAddressIsRefusedBeforeAnyConnection() = runBlocking {
    store.write(TEST_TOKEN, "http://10.0.2.2:47322")
    val failure = runCatching { DaemonClient("http://10.0.2.2:47322", store).call("GET", "/api/glance") }.exceptionOrNull()
    assertTrue(failure is DaemonError.BadAddress)
    assertEquals(0, daemon.calls().size)
  }

  @Test
  fun noTokenMeansRefusedWithoutARequest() = runBlocking {
    val failure = runCatching { DaemonClient(daemon.base, store).call("GET", "/api/glance") }.exceptionOrNull()
    assertTrue(failure is DaemonError.Refused)
    assertEquals(0, daemon.calls().size)
  }

  @Test
  fun eachStatusIsToldApart() = runBlocking {
    val client = paired()
    daemon.answer = { _, path, _ ->
      when (path) {
        "/a" -> 401 to """{"error":"Unauthorized"}"""
        "/b" -> 403 to """{"error":"Forbidden from a phone"}"""
        "/c" -> 409 to """{"error":"A turn is already running"}"""
        "/d" -> 404 to """{"error":"Unknown session"}"""
        "/e" -> 500 to """{"error":"boom"}"""
        else -> 204 to ""
      }
    }
    // The status mapping reads through `ok`, the door that throws: `call` returns every
    // answer as it came, a 401 included.
    val failures = listOf("/a", "/b", "/c", "/d", "/e").map { path ->
      runCatching { client.ok("POST", path, emptyMap<String, String>()) }.exceptionOrNull()
    }
    assertTrue(failures[0] is DaemonError.Refused)
    assertTrue(failures[1] is DaemonError.Refused)
    assertEquals(DaemonError.Rejected(409, "A turn is already running"), failures[2])
    assertEquals(DaemonError.Rejected(404, "Unknown session"), failures[3])
    assertEquals(DaemonError.Failed(500, "boom"), failures[4])
  }

  @Test
  fun anAnswerWithoutABodyReadsAsNoJson() = runBlocking {
    daemon.answer = { _, _, _ -> 204 to "" }
    val answer = paired().call("DELETE", "/api/sessions/s-1")
    assertEquals(204, answer.status)
    assertNull(answer.body)
    assertNull(answer.values)
  }

  @Test
  fun theReasonIsCutToALine() = runBlocking {
    daemon.answer = { _, _, _ -> 400 to """{"error":"${"x".repeat(500)}"}""" }
    val failure = runCatching { paired().ok("POST", "/api/sessions", emptyMap<String, String>()) }.exceptionOrNull()
    assertEquals(200, (failure as DaemonError.Rejected).reason.length)
  }

  @Test
  fun theGlanceReadsThroughTheClient() = runBlocking {
    daemon.answer = { _, _, _ -> 200 to """{"generatedAt":"2026-01-01T00:00:00.000Z","running":[],"waiting":1,"failed":0,"last":null,"nextRun":null}""" }
    assertEquals(1, paired().glance().waiting)
  }

  @Test
  fun theGlanceErrorsAreThoseOfTheGlanceClient() = runBlocking {
    store.write(TEST_TOKEN, daemon.base)
    daemon.answer = { _, _, _ -> 401 to """{"error":"Unauthorized"}""" }
    val failure = runCatching { GlanceClient(daemon.base, store).glance() }.exceptionOrNull()
    assertTrue(failure is GlanceError.Refused)
    daemon.answer = { _, _, _ -> 409 to """{"error":"nope"}""" }
    val other = runCatching { GlanceClient(daemon.base, store).glance() }.exceptionOrNull()
    assertTrue(other is GlanceError.Unreadable)
  }

  @Test
  fun anAddressThatBuildsNoUrlIsABadAddress() = runBlocking {
    // The JDK trims the spaces when it reads the rule of the address, and keeps them when it
    // builds the call: the URL refuses, which is a defect of the address, not of an answer.
    val base = "http://127.0.0.1:47322  "
    assertTrue(Pairing.isAllowedBase(base))
    store.write(TEST_TOKEN, base)
    val failure = runCatching { DaemonClient(base, store).call("GET", "/api/glance") }.exceptionOrNull()
    assertTrue(failure is DaemonError.BadAddress)
    assertEquals(0, daemon.calls().size)
  }

  @Test
  fun thePathOfACallKeepsItsQuery() = runBlocking {
    daemon.answer = { _, _, _ -> 200 to "{}" }
    paired().call("GET", "/api/glance?x=1")
    assertEquals("/api/glance?x=1", daemon.calls().single().path)
  }

  @Test
  fun theTypedCallsTakeTheRoutesOfAppendixA() = runBlocking {
    daemon.answer = { method, path, _ ->
      val json = when {
        path.startsWith("/api/sessions/s-1") && method == "GET" -> """{"session":{"id":"s-1","title":"Veille du jardin"},"messages":[],"usage":{"turns":1,"inputTokens":10,"outputTokens":2,"costUsd":0.5}}"""
        path.startsWith("/api/sessions") && method == "GET" -> """{"sessions":[{"id":"s-1","title":"Veille du jardin","agentType":"claude"}]}"""
        path.startsWith("/api/approvals/") -> """{"approval":{"id":"a-1","sessionId":"s-1","toolName":"Bash","status":"denied"}}"""
        path.startsWith("/api/schedules/t-1/runs") -> """{"runs":[{"id":"r-1","scheduleId":"t-1","status":"completed","error":null,"createdAt":"2026-01-01T00:00:00.000Z"}]}"""
        path.startsWith("/api/schedules/t-1/run") -> """{"run":{"id":"r-1","scheduleId":"t-1","status":"completed","error":null,"createdAt":"2026-01-01T00:00:00.000Z"}}"""
        path.startsWith("/api/schedules/t-1/enabled") -> """{"schedule":{"id":"t-1","title":"Veille du matin","enabled":false}}"""
        path.startsWith("/api/schedules") -> """{"schedules":[{"id":"t-1","title":"Veille du matin","prompt":"p","agentType":"claude","timing":{"kind":"daily","time":"08:00"},"enabled":true,"runCount":1}],"schedule":{"id":"t-1","title":"Veille du matin","enabled":false}}"""
        path.startsWith("/api/projects") -> """{"projects":[{"id":"p-1","name":"Jardin","defaultAgent":"claude"}]}"""
        path.startsWith("/api/assistant/message") -> """{"speakId":"speak-1","messageId":"m-1","replyText":"Bien recu","speechText":"Bien recu","language":"fr"}"""
        else -> """{"session":{"id":"s-1","title":"Veille du jardin","agentType":"claude"}}"""
      }
      200 to json
    }
    val client = paired()
    assertEquals(1, client.sessions().size)
    assertEquals(0.5, client.session("s-1").usage.costUsd, 0.0)
    assertEquals("Veille du jardin", client.createSession(NewOrder("Releve", "p-1", "claude", "Titre")).title)
    client.sendMessage("s-1", "Encore")
    client.retry("s-1")
    client.cancel("s-1")
    client.reopen("s-1")
    client.archive("s-1")
    client.deleteSession("s-1")
    assertEquals("denied", client.resolveApproval("a-1", ApprovalDecision.DENY, "depuis le telephone").status)
    assertEquals("Veille du matin", client.schedules().single().title)
    assertFalse(client.setScheduleEnabled("t-1", false).enabled)
    assertEquals("completed", client.runSchedule("t-1").status)
    assertEquals("completed", client.scheduleRuns("t-1").single().status)
    assertEquals("Jardin", client.projects().single().name)
    assertEquals("Bien recu", client.sendAssistantMessage("Bonjour").replyText)
    val calls = daemon.calls()
    assertEquals(
      listOf(
        "GET /api/sessions", "GET /api/sessions/s-1", "POST /api/sessions", "POST /api/sessions/s-1/messages", "POST /api/sessions/s-1/retry",
        "POST /api/sessions/s-1/cancel", "POST /api/sessions/s-1/reopen", "POST /api/sessions/s-1/archive", "DELETE /api/sessions/s-1",
        "POST /api/approvals/a-1/resolve", "GET /api/schedules", "POST /api/schedules/t-1/enabled", "POST /api/schedules/t-1/run",
        "GET /api/schedules/t-1/runs", "GET /api/projects", "POST /api/assistant/message",
      ),
      calls.map { "${it.method} ${it.path}" },
    )
    assertEquals("""{"prompt":"Releve","projectId":"p-1","agentType":"claude","title":"Titre"}""", calls[2].body)
    assertEquals("""{"prompt":"Encore"}""", calls[3].body)
    assertEquals("""{"decision":"deny","note":"depuis le telephone"}""", calls[9].body)
    assertEquals("""{"enabled":false}""", calls[11].body)
    assertEquals("""{"text":"Bonjour","source":"text"}""", calls[15].body)
    assertTrue(calls.all { it.authorization == "Bearer $TEST_TOKEN" })
  }

  @Test
  fun anIdentifierWithASlashOrASpaceStaysOneSegment() = runBlocking {
    daemon.answer = { _, _, _ -> 200 to """{"schedule":{"id":"a/b c","title":"Deux pieces","enabled":true}}""" }
    val client = paired()
    assertTrue(client.setScheduleEnabled("a/b c", true).enabled)
    val call = daemon.calls().single()
    // The identifier travels percent-encoded in one segment: the fake never sees a second
    // slash, and the route keeps its `/enabled` tail whole.
    assertEquals("POST", call.method)
    assertEquals("/api/schedules/a%2Fb%20c/enabled", call.path)
    assertEquals("""{"enabled":true}""", call.body)
    assertEquals("Bearer $TEST_TOKEN", call.authorization)
  }

  @Test
  fun theSubagentsStayOutOfTheLists() = runBlocking {
    daemon.answer = { _, _, _ -> 200 to """{"sessions":[{"id":"s-1","title":"Mere"},{"id":"s-2","title":"Enfant","parentSessionId":"s-1"}]}""" }
    val client = paired()
    assertEquals(listOf("s-1"), client.sessions().map { it.id })
    client.sessions(activeOnly = true)
    // A call is recorded with its method and its path apart, as every test of the fake reads them.
    val last = daemon.calls().last()
    assertEquals("GET", last.method)
    assertEquals("/api/sessions?activeOnly=true", last.path)
  }
}
