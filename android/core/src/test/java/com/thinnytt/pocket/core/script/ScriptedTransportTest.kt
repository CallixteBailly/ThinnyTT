package com.thinnytt.pocket.core.script

import java.net.URL
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private const val BASE = "https://home.example.net:47321"

class ScriptedTransportTest {

  // MARK: The answer a call takes

  @Test
  fun aCallTakesTheAnswerOfItsMethodAndPath() {
    val transport = ScriptedTransport()
      .reply("GET", "/api/sessions", 200, """{"read":"sessions"}""")
      .reply("POST", "/api/sessions", 201, """{"written":"session"}""")
    // The method and the path prefix decide, the query never does.
    val read = transport.execute("GET", URL("$BASE/api/sessions?activeOnly=true"), emptyMap(), null)
    assertEquals(200, read.status)
    assertEquals("""{"read":"sessions"}""", read.body.decodeToString())
    // The prefix reaches the calls under the path, with the body handed back as sent.
    val written = transport.execute(
      "POST",
      URL("$BASE/api/sessions/s-1/retry"),
      emptyMap(),
      "order".toByteArray(Charsets.UTF_8),
    )
    assertEquals(201, written.status)
    assertEquals("""{"written":"session"}""", written.body.decodeToString())
    // When nothing is planned, the default answer speaks, whatever the call.
    val fallback = ScriptedTransport().answerAll(500, """{"error":"later"}""")
    val answered = fallback.execute("GET", URL("$BASE/api/glance"), emptyMap(), null)
    assertEquals(500, answered.status)
    assertEquals("""{"error":"later"}""", answered.body.decodeToString())
  }

  @Test
  fun aCallNobodyPlannedThrows() {
    val transport = ScriptedTransport().reply("GET", "/api/glance", 200, "{}")
    val thrown = runCatching {
      transport.execute("DELETE", URL("$BASE/api/sessions/s-1"), emptyMap(), null)
    }.exceptionOrNull()
    assertTrue("a call nobody planned is a failed test", thrown is IllegalStateException)
    assertTrue("the message names the method", thrown?.message?.contains("DELETE") == true)
    assertTrue("the message names the path", thrown?.message?.contains("/api/sessions/s-1") == true)
  }

  @Test
  fun aReplyPlannedOnTheDecodedPathTakesAnEncodedCall() {
    val transport = ScriptedTransport()
      .reply("GET", "/api/sessions/<id-5>", 200, """{"read":"detail"}""")
      .reply("GET", "/api/sessions", 200, """{"read":"sessions"}""")
    // The client sends the identifier percent-encoded; the reply planned as a test takes
    // the call all the same, and `callsTo` reads the path decoded, so a test can never
    // wait for a call that was received.
    val read = transport.execute("GET", URL("$BASE/api/sessions/%3Cid-5%3E"), emptyMap(), null)
    assertEquals(200, read.status)
    assertEquals("""{"read":"detail"}""", read.body.decodeToString())
    assertEquals(1, transport.callsTo("GET", "/api/sessions/<id-5>").size)
    // And the route of the list beside it still takes its own calls.
    val list = transport.execute("GET", URL("$BASE/api/sessions?activeOnly=true"), emptyMap(), null)
    assertEquals("""{"read":"sessions"}""", list.body.decodeToString())
  }

  @Test
  fun aReplyPlannedFirstTakesTheCallBeforeTheOnesPlannedAfterIt() {
    // A shared setup plans a route; a test that fails the same route on purpose says it in
    // front, and the first call takes the answer planned first.
    val transport = ScriptedTransport()
      .reply("GET", "/api/projects", 200, """{"read":"projects"}""")
      .replyFirst("GET", "/api/projects", 500, """{"error":"boom"}""")
    val failed = transport.execute("GET", URL("$BASE/api/projects"), emptyMap(), null)
    assertEquals(500, failed.status)
    assertEquals("""{"error":"boom"}""", failed.body.decodeToString())
    // The routes planned after still take their own calls, and the one placed first keeps
    // its place for the calls that follow.
    val other = ScriptedTransport()
      .reply("GET", "/api/glance", 200, """{"read":"glance"}""")
      .replyFirst("GET", "/api/projects", 500, """{"error":"boom"}""")
      .reply("GET", "/api/projects", 200, """{"read":"projects"}""")
    val glance = other.execute("GET", URL("$BASE/api/glance"), emptyMap(), null)
    assertEquals(200, glance.status)
    val again = other.execute("GET", URL("$BASE/api/projects"), emptyMap(), null)
    assertEquals(500, again.status)
  }

  // MARK: What a call keeps of what was sent

  @Test
  fun whatWasSentStaysReadable() {
    val transport = ScriptedTransport()
      .reply("POST", "/api/sessions", 201, "{}")
      .reply("GET", "/api/sessions", 200, """{"read":"sessions"}""")
    transport.execute(
      "POST",
      URL("$BASE/api/sessions"),
      mapOf("Authorization" to "Bearer token-of-a-test", "Content-Type" to "application/json"),
      """{"prompt":"Releve les niveaux"}""".toByteArray(Charsets.UTF_8),
    )
    transport.execute("GET", URL("$BASE/api/sessions?activeOnly=true"), emptyMap(), null)
    val posted = transport.callsTo("POST", "/api/sessions").single()
    assertEquals("POST", posted.method)
    assertEquals("$BASE/api/sessions", posted.url)
    assertEquals("Bearer token-of-a-test", posted.headers["Authorization"])
    assertEquals("""{"prompt":"Releve les niveaux"}""", posted.body)
    // The query is not part of the path a call is read by.
    val gotten = transport.callsTo("GET", "/api/sessions").single()
    assertEquals("$BASE/api/sessions?activeOnly=true", gotten.url)
    assertEquals("", gotten.body)
    assertEquals(2, transport.calls().size)
    transport.clear()
    assertTrue("clear leaves no call behind", transport.calls().isEmpty())
  }
}
