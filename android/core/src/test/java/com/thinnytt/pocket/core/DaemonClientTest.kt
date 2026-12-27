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
}
