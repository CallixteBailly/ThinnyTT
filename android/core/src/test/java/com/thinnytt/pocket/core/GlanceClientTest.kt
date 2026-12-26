package com.thinnytt.pocket.core

import com.sun.net.httpserver.HttpServer
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.URL
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** One request captured by the loopback server of the tests. */
private class CapturedRequest(
  val method: String,
  val path: String,
  val query: String?,
  val headers: Map<String, List<String>>,
)

class GlanceClientTest {

  private var server: HttpServer? = null
  private val captured = ArrayList<CapturedRequest>()

  /** A token invented here at runtime for the tests: it opens nothing. */
  private val testToken = "tdv_" + "test_token_" + "123"

  @Before
  fun startServer() {
    captured.clear()
  }

  @After
  fun stopServer() {
    server?.stop(0)
    server = null
  }

  /** A JDK server on the loopback that answers every path with the same status and body. */
  private fun serve(status: Int, body: String) {
    val httpServer = HttpServer.create(InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0)
    httpServer.createContext("/") { exchange ->
      captured.add(
        CapturedRequest(
          method = exchange.requestMethod,
          path = exchange.requestURI.path,
          query = exchange.requestURI.rawQuery,
          headers = exchange.requestHeaders.toMap(),
        )
      )
      val bytes = body.toByteArray(Charsets.UTF_8)
      exchange.sendResponseHeaders(status, if (bytes.isEmpty()) -1L else bytes.size.toLong())
      exchange.responseBody.use { stream -> stream.write(bytes) }
    }
    httpServer.start()
    server = httpServer
  }

  /** A transport that answers from memory and keeps every call for the assertions. */
  private class FakeTransport(
    private val payload: HttpPayload? = null,
    private val failure: TransportFailure? = null,
  ) : HttpTransport {

    val calls = AtomicInteger(0)
    var lastUrl: URL? = null
    var lastHeaders: Map<String, String> = emptyMap()

    override fun execute(
      method: String,
      url: URL,
      headers: Map<String, String>,
      body: ByteArray?,
    ): HttpPayload {
      calls.incrementAndGet()
      lastUrl = url
      lastHeaders = headers
      val transportFailure = failure
      if (transportFailure != null) {
        throw TransportException(transportFailure)
      }
      return payload ?: error("the fake transport holds no payload")
    }
  }

  private fun storeWithToken(base: String): MemoryTokenStore {
    val store = MemoryTokenStore()
    runBlocking { store.write(testToken, base) }
    return store
  }

  @Test
  fun theReadIsAGETWithTheTokenInAuthorizationAndNoQuery() {
    serve(200, """{"generatedAt": "2026-12-25T10:30:00.000Z", "running": []}""")
    val base = "http://127.0.0.1:${server!!.address.port}"
    val store = storeWithToken(base)
    val glance = runBlocking {
      GlanceClient(base, store, HttpURLConnectionTransport()).glance()
    }
    assertEquals(0, glance.running.size)
    assertEquals(1, captured.size)
    val request = captured[0]
    assertEquals("GET", request.method)
    assertEquals("/api/glance", request.path)
    assertNull("no query on the path", request.query)
    assertEquals("Bearer $testToken", request.headers["Authorization"]?.single())
  }

  @Test
  fun aBaseWithATrailingSlashBuildsTheSamePath() {
    serve(200, "{}")
    val port = server!!.address.port
    val base = "http://127.0.0.1:$port/"
    val store = storeWithToken(base)
    runBlocking { GlanceClient(base, store).glance() }
    assertEquals("/api/glance", captured[0].path)
  }

  @Test
  fun theTimeoutOfTheTransportIsEightSeconds() {
    assertEquals(8000, GlanceClient.TIMEOUT_MILLIS)
    assertEquals(8000, HttpURLConnectionTransport().timeoutMillis)
  }

  @Test
  fun a401AndA403AreRefused() {
    val store = storeWithToken("https://home.example.net:47321")
    runBlocking {
      for (status in listOf(401, 403)) {
        val transport = FakeTransport(HttpPayload(status, ByteArray(0)))
        try {
          GlanceClient("https://home.example.net:47321", store, transport).glance()
          error("a $status should throw")
        } catch (expected: GlanceError.Refused) {
          // the right words for a refused device
        }
      }
    }
  }

  @Test
  fun aStatusThatIsNeither200NorARefusalIsUnreadable() {
    val store = storeWithToken("https://home.example.net:47321")
    runBlocking {
      val transport = FakeTransport(HttpPayload(500, ByteArray(0)))
      try {
        GlanceClient("https://home.example.net:47321", store, transport).glance()
        error("a 500 should throw")
      } catch (expected: GlanceError.Unreadable) {
        // the right words for a broken exchange
      }
    }
  }

  @Test
  fun aBodyThatIsNotAGlanceIsUnreadable() {
    val store = storeWithToken("https://home.example.net:47321")
    runBlocking {
      val transport = FakeTransport(HttpPayload(200, "not json".toByteArray(Charsets.UTF_8)))
      try {
        GlanceClient("https://home.example.net:47321", store, transport).glance()
        error("a body that is not a glance should throw")
      } catch (expected: GlanceError.Unreadable) {
        // the right words for an unreadable answer
      }
    }
  }

  @Test
  fun theTransportFailuresAreToldApart() {
    val store = storeWithToken("https://home.example.net:47321")
    val cases = listOf(
      TransportFailure.NO_NETWORK to GlanceError.NoNetwork::class,
      TransportFailure.UNTRUSTED_CERTIFICATE to GlanceError.UntrustedCertificate::class,
      TransportFailure.UNREACHABLE to GlanceError.Unreachable::class,
      TransportFailure.CANCELLED to GlanceError.Cancelled::class,
    )
    runBlocking {
      for ((failure, expected) in cases) {
        val transport = FakeTransport(failure = failure)
        try {
          GlanceClient("https://home.example.net:47321", store, transport).glance()
          error("$failure should throw")
        } catch (thrown: GlanceError) {
          // Compared through the Java classes: without kotlin-reflect, two KClass wrappers
          // of one class are not the same object.
          assertEquals("a $failure reads as the right error", expected.java, thrown.javaClass)
        }
      }
    }
  }

  @Test
  fun aRedirectIsNotFollowed() {
    // A redirection could carry the token of the device to another address: the client
    // reads it as an answer that cannot be, and sends nothing after it.
    val httpServer = HttpServer.create(InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0), 0)
    httpServer.createContext("/") { exchange ->
      captured.add(CapturedRequest(exchange.requestMethod, exchange.requestURI.path, null, emptyMap()))
      exchange.responseHeaders.add("Location", "/another-place")
      exchange.sendResponseHeaders(302, -1L)
      exchange.close()
    }
    httpServer.start()
    server = httpServer
    val base = "http://127.0.0.1:${httpServer.address.port}"
    val store = storeWithToken(base)
    runBlocking {
      try {
        GlanceClient(base, store, HttpURLConnectionTransport()).glance()
        error("a redirect should not read as a glance")
      } catch (thrown: GlanceError) {
        assertEquals(GlanceError.Unreadable::class.java, thrown.javaClass)
      }
    }
    assertEquals("one request alone", 1, captured.size)
  }

  @Test
  fun anAddressOutsideTheLoopbackInHTTPIsRefusedBeforeAnyRequest() {
    val base = "http://192.168.1.20:47321"
    val store = storeWithToken(base)
    val transport = FakeTransport(HttpPayload(200, "{}".toByteArray(Charsets.UTF_8)))
    runBlocking {
      try {
        GlanceClient(base, store, transport).glance()
        error("an http address outside the loopback should throw")
      } catch (expected: GlanceError.BadAddress) {
        // the real validation of the address, before any connection
      }
    }
    assertEquals("a refused address sends no request", 0, transport.calls.get())
  }

  @Test
  fun aDeviceWithoutATokenIsRefusedBeforeAnyRequest() {
    val transport = FakeTransport(HttpPayload(200, "{}".toByteArray(Charsets.UTF_8)))
    runBlocking {
      try {
        GlanceClient("https://home.example.net:47321", MemoryTokenStore(), transport).glance()
        error("a device without a token should throw")
      } catch (expected: GlanceError.Refused) {
        // no token, no request
      }
    }
    assertEquals(0, transport.calls.get())
  }

  @Test
  fun theTokenNeverRidesTheURL() {
    val store = storeWithToken("https://home.example.net:47321")
    runBlocking {
      val transport = FakeTransport(HttpPayload(200, "{}".toByteArray(Charsets.UTF_8)))
      GlanceClient("https://home.example.net:47321", store, transport).glance()
      val url = checkNotNull(transport.lastUrl) { "the fake transport keeps the URL" }
      assertNull("the token is never a query parameter", url.query)
      assertEquals("Bearer $testToken", transport.lastHeaders["Authorization"])
    }
  }
}
