package com.thinnytt.pocket.core

import com.sun.net.httpserver.HttpServer
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.URL
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** One request captured by the loopback server of the pairing tests. */
private class CapturedPairingRequest(
  val method: String,
  val path: String,
  val contentType: String?,
  val body: ByteArray,
)

class PairingTest {

  private var server: HttpServer? = null
  private val captured = ArrayList<CapturedPairingRequest>()

  @Before
  fun startServer() {
    captured.clear()
  }

  @After
  fun stopServer() {
    server?.stop(0)
    server = null
  }

  /** A JDK server on the loopback that answers POST /pair and keeps what it received. */
  private fun serve(status: Int, body: String) {
    val httpServer = HttpServer.create(InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0)
    httpServer.createContext("/") { exchange ->
      captured.add(
        CapturedPairingRequest(
          method = exchange.requestMethod,
          path = exchange.requestURI.path,
          contentType = exchange.requestHeaders.getFirst("Content-Type"),
          body = exchange.requestBody.use { stream -> stream.readBytes() },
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
    var lastBody: ByteArray? = null

    override fun execute(
      method: String,
      url: URL,
      headers: Map<String, String>,
      body: ByteArray?,
    ): HttpPayload {
      calls.incrementAndGet()
      lastUrl = url
      lastBody = body
      val transportFailure = failure
      if (transportFailure != null) {
        throw TransportException(transportFailure)
      }
      return payload ?: error("the fake transport holds no payload")
    }
  }

  // MARK: The six digits

  @Test
  fun aCodeIsExactlySixDigits() {
    assertTrue(Pairing.isValidCode("482913"))
    assertFalse(Pairing.isValidCode("48291"))
    assertFalse(Pairing.isValidCode("4829131"))
    assertFalse(Pairing.isValidCode("482a13"))
    assertFalse(Pairing.isValidCode(""))
  }

  // MARK: The address rule, the same cases as Pairing.isAllowedBase of the Swift core

  @Test
  fun theAddressRuleReadsTheSameWordsAsTheSwiftCore() {
    assertTrue(Pairing.isAllowedBase("https://home.example.net:47321"))
    assertTrue(Pairing.isAllowedBase("https://thinny.example.org"))
    assertTrue(Pairing.isAllowedBase("http://127.0.0.1:47321"))
    assertTrue(Pairing.isAllowedBase("http://localhost:47321"))
    assertTrue(Pairing.isAllowedBase("http://[::1]:47321"))
    assertFalse(Pairing.isAllowedBase("http://192.168.1.20:47321"))
    assertFalse(Pairing.isAllowedBase("http://home.example.net:47321"))
    assertFalse(Pairing.isAllowedBase("ftp://home.example.net"))
    assertFalse(Pairing.isAllowedBase(""))
    assertFalse(Pairing.isAllowedBase("home.example.net"))
  }

  @Test
  fun anAddressWithoutAHostIsRefused() {
    // The JDK reads an empty host where the Swift core reads none: both refuse it.
    assertFalse(Pairing.isAllowedBase("https://"))
    assertFalse(Pairing.isAllowedBase("http://"))
    assertFalse(Pairing.isAllowedBase("https:///pair"))
  }

  @Test
  fun anAddressIsABaseAndNothingElse() {
    // A port no socket could take, a user, a query, a fragment: refused before any request.
    assertFalse(Pairing.isAllowedBase("https://home.example.net:473211"))
    assertFalse(Pairing.isAllowedBase("https://home.example.net:70000"))
    assertFalse(Pairing.isAllowedBase("https://user:secret@home.example.net"))
    assertFalse(Pairing.isAllowedBase("https://home.example.net/?code=482913"))
    assertFalse(Pairing.isAllowedBase("https://home.example.net/#pair"))
  }

  // MARK: The name is bounded before it is sent

  @Test
  fun theNameIsFoldedTrimmedAndCut() {
    assertEquals(60, Pairing.DEVICE_NAME_LIMIT)
    assertEquals("iPhone de test", Pairing.boundedName("  iPhone   de  test  "))
    assertEquals("a".repeat(60), Pairing.boundedName("a".repeat(80)))
    assertEquals("", Pairing.boundedName("   "))
    assertEquals("Pixel 8", Pairing.boundedName("Pixel\n\t8"))
  }

  // MARK: A good code gives the token of the answer

  @Test
  fun aGoodPairingPostsTheCodeAndTheBoundedNameAndKeepsTheAnswer() {
    serve(
      200,
      """{"deviceToken": "tdv_paired_1", "device": {"id": "dev_1", "name": "Pixel de test"}}""",
    )
    val base = "http://127.0.0.1:${server!!.address.port}"
    val result = runBlocking { Pairing.pair(base, "482913", "Pixel", HttpURLConnectionTransport()) }
    assertEquals("tdv_paired_1", result.deviceToken)
    assertEquals("Pixel de test", result.deviceName)
    assertEquals(1, captured.size)
    val request = captured[0]
    assertEquals("POST", request.method)
    assertEquals("/pair", request.path)
    assertEquals("application/json", request.contentType)
    val sent = Json.parse(request.body.decodeToString()) as Map<*, *>
    assertEquals("482913", sent["code"])
    assertEquals("Pixel", sent["name"])
  }

  @Test
  fun theBodyCarriesTheBoundedNameOfALongName() {
    serve(200, """{"deviceToken": "tdv_paired_1"}""")
    val base = "http://127.0.0.1:${server!!.address.port}"
    runBlocking { Pairing.pair(base, "482913", "a".repeat(80), HttpURLConnectionTransport()) }
    val sent = Json.parse(captured[0].body.decodeToString()) as Map<*, *>
    assertEquals(60, (sent["name"] as String).length)
  }

  // MARK: A wrong code and the other refusals

  @Test
  fun aWrongCodeIsRefused() {
    serve(401, """{"error": "Unknown or expired code"}""")
    val base = "http://127.0.0.1:${server!!.address.port}"
    try {
      runBlocking { Pairing.pair(base, "111111", "Pixel", HttpURLConnectionTransport()) }
      error("a wrong code should throw")
    } catch (expected: PairingError.Refused) {
      // the words of the view
    }
  }

  @Test
  fun a429IsTooManyAttemptsAndAnyOther4xxKeepsItsStatus() {
    val base = "https://home.example.net:47321"
    runBlocking {
      val tooMany = FakeTransport(HttpPayload(429, ByteArray(0)))
      try {
        Pairing.pair(base, "482913", "Pixel", tooMany)
        error("a 429 should throw")
      } catch (expected: PairingError.TooManyAttempts) {
        // ask the owner for a new code
      }
      val rejected = FakeTransport(HttpPayload(413, ByteArray(0)))
      try {
        Pairing.pair(base, "482913", "Pixel", rejected)
        error("a 413 should throw")
      } catch (expected: PairingError.Rejected) {
        assertEquals(413, expected.status)
      }
    }
  }

  @Test
  fun anAnswerWithoutATokenOrWithoutTheDaemonPrefixIsUnreadable() {
    val base = "https://home.example.net:47321"
    runBlocking {
      val withoutToken = FakeTransport(HttpPayload(200, """{"device": {"id": "dev_1"}}""".toByteArray()))
      try {
        Pairing.pair(base, "482913", "Pixel", withoutToken)
        error("an answer without a token should throw")
      } catch (expected: PairingError.Unreadable) {
        // no token in the answer
      }
      val wrongPrefix = FakeTransport(
        HttpPayload(200, """{"deviceToken": "not the daemon prefix"}""".toByteArray())
      )
      try {
        Pairing.pair(base, "482913", "Pixel", wrongPrefix)
        error("a token without the tdv_ start should throw")
      } catch (expected: PairingError.Unreadable) {
        // the daemon always hands out a tdv_ token
      }
      val notAWord = FakeTransport(HttpPayload(200, """{"deviceToken": "tdv_not a word"}""".toByteArray()))
      try {
        Pairing.pair(base, "482913", "Pixel", notAWord)
        error("a token with a space should throw")
      } catch (expected: PairingError.Unreadable) {
        // a token travels in a header: it is a plain word
      }
      val notAnObject = FakeTransport(HttpPayload(200, "[1, 2]".toByteArray()))
      try {
        Pairing.pair(base, "482913", "Pixel", notAnObject)
        error("an answer that is not an object should throw")
      } catch (expected: PairingError.Unreadable) {
        // the answer of the daemon is an object
      }
    }
  }

  // MARK: A bad code or a bad address throws before any request

  @Test
  fun aBadCodeOrABadAddressSendsNoRequest() {
    val transport = FakeTransport(HttpPayload(200, "{}".toByteArray(Charsets.UTF_8)))
    runBlocking {
      try {
        Pairing.pair("https://home.example.net:47321", "48291", "Pixel", transport)
        error("a code of five digits should throw")
      } catch (expected: PairingError.BadCode) {
        // refused before the request
      }
      try {
        Pairing.pair("http://192.168.1.20:47321", "482913", "Pixel", transport)
        error("an http address outside the loopback should throw")
      } catch (expected: PairingError.BadAddress) {
        // refused before the request
      }
    }
    assertEquals("neither a bad code nor a bad address sends a request", 0, transport.calls.get())
  }

  // MARK: The transport failures

  @Test
  fun theTransportFailuresAreToldApart() {
    val base = "https://home.example.net:47321"
    runBlocking {
      val noNetwork = FakeTransport(failure = TransportFailure.NO_NETWORK)
      try {
        Pairing.pair(base, "482913", "Pixel", noNetwork)
        error("no network should throw")
      } catch (expected: PairingError.NoNetwork) {
        // the machine has no network at all
      }
      val unreachable = FakeTransport(failure = TransportFailure.UNREACHABLE)
      try {
        Pairing.pair(base, "482913", "Pixel", unreachable)
        error("an unreachable daemon should throw")
      } catch (expected: PairingError.Unreachable) {
        // unknown host, refused connection, timeout
      }
      val untrusted = FakeTransport(failure = TransportFailure.UNTRUSTED_CERTIFICATE)
      try {
        Pairing.pair(base, "482913", "Pixel", untrusted)
        error("a certificate not trusted should throw")
      } catch (expected: PairingError.UntrustedCertificate) {
        // the device does not trust the certificate of the daemon
      }
      val cancelled = FakeTransport(failure = TransportFailure.CANCELLED)
      try {
        Pairing.pair(base, "482913", "Pixel", cancelled)
        error("a cancelled pairing should throw")
      } catch (expected: PairingError.Cancelled) {
        // not a failure of the daemon
      }
    }
  }

  // MARK: The address of the answer keeps the name when the daemon gives none

  @Test
  fun aNameMissingInTheAnswerReadsNull() {
    val answer = FakeTransport(HttpPayload(200, """{"deviceToken": "tdv_paired_1"}""".toByteArray()))
    val result = runBlocking {
      Pairing.pair("https://home.example.net:47321", "482913", "Pixel", answer)
    }
    assertNull(result.deviceName)
  }
}
