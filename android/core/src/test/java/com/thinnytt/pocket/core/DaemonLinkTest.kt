package com.thinnytt.pocket.core

import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

private val LINK_TOKEN = "tdv_" + "l".repeat(43)
private const val SNAPSHOT = """{"type":"snapshot","payload":{"sessions":[],"approvals":[],"assistantMessages":[],"projects":[],"schedules":[]}}"""

class DaemonLinkTest {

  private lateinit var server: MockWebServer
  private lateinit var scope: CoroutineScope
  private val store = MemoryTokenStore()
  private val events = ArrayList<DaemonEvent>()
  private val states = ArrayList<LinkState>()
  private val waits = ArrayList<Long>()

  /** A socket of the server: it sends its frames once the client is up, and counts that moment. */
  private class Script(private val frames: List<String>, private val opened: CountDownLatch) : WebSocketListener() {
    override fun onOpen(webSocket: WebSocket, response: Response) {
      opened.countDown()
      frames.forEach { webSocket.send(it) }
    }

    // The client closes on stop(): the socket answers, or the server never lets its queue go.
    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
      webSocket.close(code, reason)
    }
  }

  /** A socket that closes at once: the link must reopen. */
  private class Drop : WebSocketListener() {
    override fun onOpen(webSocket: WebSocket, response: Response) {
      webSocket.close(1001, "going away")
    }
  }

  @Before
  fun setUp() {
    server = MockWebServer()
    server.start()
    scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
  }

  @After
  fun tearDown() {
    scope.cancel()
    server.shutdown()
  }

  private fun link(base: String = server.url("/").toString().trimEnd('/')): DaemonLink {
    runBlocking { store.write(LINK_TOKEN, base) }
    return DaemonLink(base, store, OkHttpLinkFactory(), firstDelayMs = 1_000L, maxDelayMs = 8_000L, sleeper = { waits.add(it) }).also {
      it.onEvent = { event -> synchronized(events) { events.add(event) } }
      it.onStateChange = { state -> synchronized(states) { states.add(state) } }
    }
  }

  private fun seen(state: LinkState): Boolean = synchronized(states) { states.contains(state) }

  /** Waits for a condition of another thread; the condition is last, so the calls read as a trailing lambda. */
  private fun await(what: String, limitMs: Long = 4_000, condition: () -> Boolean) {
    val start = System.nanoTime()
    while (!condition()) {
      if (System.nanoTime() - start > limitMs * 1_000_000) throw AssertionError("never came: $what")
      Thread.sleep(10)
    }
  }

  /** Checks that a condition of another thread never comes true within the wait: the opposite of [await]. */
  private fun awaitNone(what: String, limitMs: Long = 1_000, condition: () -> Boolean) {
    val start = System.nanoTime()
    while (System.nanoTime() - start < limitMs * 1_000_000) {
      if (condition()) throw AssertionError("came anyway: $what")
      Thread.sleep(10)
    }
  }

  @Test
  fun theLinkOpensWithItsTokenInTheHeaderAndReadsTheFramesInOrder() {
    val opened = CountDownLatch(1)
    server.enqueue(
      MockResponse().withWebSocketUpgrade(
        Script(
          listOf(
            SNAPSHOT,
            """{"type":"session.updated","payload":{"id":"s-1","title":"Veille du jardin","status":"running"}}""",
            """{"type":"session.message","payload":{"id":"m-1","sessionId":"s-1","role":"assistant","content":"Je releve."}}""",
            """{"type":"approval.created","payload":{"id":"a-1","sessionId":"s-1","toolName":"Bash","status":"pending"}}""",
            """{"type":"schedule.run_recorded","payload":{"id":"r-1","scheduleId":"t-1","status":"failed","error":"dossier absent"}}""",
            """{"type":"notify","payload":{"title":"ThinnyTT","body":"Message d'essai","at":"2026-01-01T00:00:00.000Z"}}""",
            """{"type":"a.type.nobody.knows","payload":null}""",
          ),
          opened,
        ),
      ),
    )
    val link = link()
    link.start(scope)
    await("the socket") { opened.await(0, TimeUnit.SECONDS) }
    await("connected") { seen(LinkState.CONNECTED) }
    await("the seven frames") { synchronized(events) { events.size >= 7 } }
    val request = server.takeRequest()
    assertEquals("/ws", request.path)
    assertEquals("Bearer $LINK_TOKEN", request.getHeader("Authorization"))
    val types = synchronized(events) { events.toList() }
    assertTrue(types[0] is DaemonEvent.Snapshot)
    assertEquals("Veille du jardin", (types[1] as DaemonEvent.SessionUpdated).session.title)
    assertEquals("Je releve.", (types[2] as DaemonEvent.SessionMessage).message.content)
    assertTrue((types[3] as DaemonEvent.ApprovalCreated).approval.isPending)
    assertEquals("dossier absent", (types[4] as DaemonEvent.ScheduleRunRecorded).run.error)
    assertEquals("Message d'essai", (types[5] as DaemonEvent.Notify).body)
    assertEquals("a.type.nobody.knows", (types[6] as DaemonEvent.Other).type)
    link.stop()
  }

  @Test
  fun aLinkThatDropsReopensByItselfWaitingLongerEachTime() {
    server.enqueue(MockResponse().withWebSocketUpgrade(Drop()))
    server.enqueue(MockResponse().withWebSocketUpgrade(Drop()))
    val last = CountDownLatch(1)
    server.enqueue(MockResponse().withWebSocketUpgrade(Script(listOf(SNAPSHOT), last)))
    val link = link()
    link.start(scope)
    await("the third socket") { last.await(0, TimeUnit.SECONDS) }
    await("two waits") { synchronized(waits) { waits.size == 2 } }
    link.stop()
    assertEquals(listOf(1_000L, 1_600L), synchronized(waits) { waits.toList() })
    assertEquals(3, server.requestCount)
  }

  @Test
  fun theWaitGrowsToEightSecondsAtMost() {
    server.enqueue(MockResponse().withWebSocketUpgrade(Drop()))
    server.enqueue(MockResponse().withWebSocketUpgrade(Drop()))
    server.enqueue(MockResponse().withWebSocketUpgrade(Drop()))
    server.enqueue(MockResponse().withWebSocketUpgrade(Drop()))
    server.enqueue(MockResponse().withWebSocketUpgrade(Drop()))
    server.enqueue(MockResponse().withWebSocketUpgrade(Drop()))
    server.enqueue(MockResponse().withWebSocketUpgrade(Drop()))
    server.enqueue(MockResponse().withWebSocketUpgrade(Drop()))
    server.enqueue(MockResponse().withWebSocketUpgrade(Drop()))
    server.enqueue(MockResponse().withWebSocketUpgrade(Drop()))
    server.enqueue(MockResponse().withWebSocketUpgrade(Drop()))
    val link = link()
    link.start(scope)
    await("seven waits") { synchronized(waits) { waits.size >= 7 } }
    link.stop()
    assertEquals(listOf(1_000L, 1_600L, 2_560L, 4_096L, 6_553L, 8_000L, 8_000L), synchronized(waits) { waits.take(7) })
  }

  @Test
  fun aHealthyHoldResetsTheBackoffAndAShortDropKeepsItGrowing() {
    server.enqueue(MockResponse().withWebSocketUpgrade(Drop()))
    server.enqueue(MockResponse().withWebSocketUpgrade(Drop()))
    val held = CountDownLatch(1)
    val hold = AtomicReference<WebSocket>()
    server.enqueue(
      MockResponse().withWebSocketUpgrade(
        object : WebSocketListener() {
          override fun onOpen(webSocket: WebSocket, response: Response) {
            hold.set(webSocket)
            held.countDown()
          }

          override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(code, reason)
          }
        },
      ),
    )
    server.enqueue(MockResponse().withWebSocketUpgrade(Drop()))
    val resting = CountDownLatch(1)
    server.enqueue(
      MockResponse().withWebSocketUpgrade(
        object : WebSocketListener() {
          override fun onOpen(webSocket: WebSocket, response: Response) = resting.countDown()

          override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(code, reason)
          }
        },
      ),
    )
    val base = server.url("/").toString().trimEnd('/')
    runBlocking { store.write(LINK_TOKEN, base) }
    val link = DaemonLink(
      base,
      store,
      OkHttpLinkFactory(),
      firstDelayMs = 1_000L,
      maxDelayMs = 8_000L,
      resetAfterMs = 200L,
      sleeper = { waits.add(it) },
    ).also {
      it.onEvent = { event -> synchronized(events) { events.add(event) } }
      it.onStateChange = { state -> synchronized(states) { states.add(state) } }
    }
    link.start(scope)
    await("two waits") { synchronized(waits) { waits.size >= 2 } }
    await("the held socket") { held.await(0, TimeUnit.SECONDS) }
    await("connected") { seen(LinkState.CONNECTED) }
    // The hold past the threshold of the link (200 ms): the line was healthy, so the next
    // drop is a fresh outage and the first retry comes after the first step again.
    val sinceOpen = System.nanoTime()
    await("the hold past the threshold") { System.nanoTime() - sinceOpen >= 260L * 1_000_000 }
    hold.get().close(1001, "away")
    await("the resting socket") { resting.await(0, TimeUnit.SECONDS) }
    link.stop()
    // Two short drops grew the backoff; the healthy hold started it over at the first step,
    // and the short drop that followed grew it again from there.
    assertEquals(listOf(1_000L, 1_600L, 1_000L, 1_600L), synchronized(waits) { waits.toList() })
  }

  @Test
  fun aConsumerThatThrowsKeepsTheSocketAndTheNextFrames() {
    val opened = CountDownLatch(1)
    server.enqueue(MockResponse().withWebSocketUpgrade(Script(listOf(SNAPSHOT, SNAPSHOT), opened)))
    // A refusal is never consumed by the kept socket: it only serves the retries of a link
    // that would fail, so this test ends in REFUSED instead of a storm of reopens.
    server.enqueue(MockResponse().setResponseCode(401))
    server.enqueue(MockResponse().setResponseCode(401))
    val thrown = ArrayList<Throwable>()
    val kept = ArrayList<DaemonEvent>()
    var poisoned = true
    val base = server.url("/").toString().trimEnd('/')
    runBlocking { store.write(LINK_TOKEN, base) }
    val link = DaemonLink(base, store, OkHttpLinkFactory(), sleeper = { waits.add(it) }).also {
      // The first frame kills the consumer: the link must carry the loss to the hook and keep
      // the second frame coming on the same socket.
      it.onEvent = { event ->
        if (poisoned) {
          poisoned = false
          throw IllegalStateException("the view crashed")
        }
        synchronized(kept) { kept.add(event) }
      }
      it.onConsumerFailure = { failure -> synchronized(thrown) { thrown.add(failure) } }
      it.onStateChange = { state -> synchronized(states) { states.add(state) } }
    }
    link.start(scope)
    await("the socket") { opened.await(0, TimeUnit.SECONDS) }
    await("connected") { seen(LinkState.CONNECTED) }
    await("the second frame kept") { synchronized(kept) { kept.isNotEmpty() } }
    assertEquals(LinkState.CONNECTED, link.state.value)
    link.stop()
    assertEquals(1, synchronized(thrown) { thrown.size })
    assertEquals(1, server.requestCount)
    assertEquals(0, synchronized(waits) { waits.size })
  }

  @Test
  fun aRefusedTokenStopsTheLinkForGood() {
    server.enqueue(MockResponse().setResponseCode(401))
    val link = link()
    link.start(scope)
    await("refused") { seen(LinkState.REFUSED) }
    link.stop()
    assertEquals(0, synchronized(waits) { waits.size })
    assertEquals(1, server.requestCount)
  }

  @Test
  fun noTokenMeansRefusedWithoutARequest() {
    val link = DaemonLink(server.url("/").toString().trimEnd('/'), store, OkHttpLinkFactory(), sleeper = { waits.add(it) }).also {
      it.onStateChange = { state -> synchronized(states) { states.add(state) } }
    }
    link.start(scope)
    await("refused") { seen(LinkState.REFUSED) }
    assertEquals(0, server.requestCount)
  }

  @Test
  fun aBadAddressIsRefusedBeforeAnySocket() {
    val link = DaemonLink("http://10.0.2.2:47322", store, OkHttpLinkFactory(), sleeper = { waits.add(it) }).also {
      it.onStateChange = { state -> synchronized(states) { states.add(state) } }
    }
    link.start(scope)
    await("refused") { seen(LinkState.REFUSED) }
    assertEquals(0, server.requestCount)
  }

  @Test
  fun stopClosesTheSocketAndNothingReopens() {
    val opened = CountDownLatch(1)
    val seenByTheServer = CountDownLatch(1)
    server.enqueue(
      MockResponse().withWebSocketUpgrade(
        object : WebSocketListener() {
          override fun onOpen(webSocket: WebSocket, response: Response) = opened.countDown()

          // The close of OkHttp answers a boolean, the override wants a Unit: a block body.
          override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            seenByTheServer.countDown()
            webSocket.close(code, reason)
          }
        },
      ),
    )
    val link = link()
    link.start(scope)
    await("the socket") { opened.await(0, TimeUnit.SECONDS) }
    await("connected") { seen(LinkState.CONNECTED) }
    link.stop()
    await("the server saw the close") { seenByTheServer.await(0, TimeUnit.SECONDS) }
    // Nothing reopens: no second request ever comes within the wait of a reconnect.
    awaitNone("a second request") { server.requestCount > 1 }
    assertEquals(1, server.requestCount)
    assertEquals(0, synchronized(waits) { waits.size })
  }

  @Test
  fun theAddressOfTheSocketFollowsTheSchemeOfTheBase() {
    assertEquals("wss://mac.example.net:47322/ws", link("https://mac.example.net:47322").wsUrl.toString())
    assertEquals("ws://127.0.0.1:47322/ws", link("http://127.0.0.1:47322").wsUrl.toString())
    assertEquals(null, link("http://10.0.2.2:47322").wsUrl)
  }

  @Test
  fun theStreamDeltaSaysWhichBufferAndWhetherItEnds() {
    val text = DaemonEvent.decode("""{"type":"session.stream_delta","payload":{"sessionId":"s-1","delta":"Rele","done":false}}""") as DaemonEvent.StreamDelta
    assertEquals("s-1", text.sessionId)
    assertEquals("Rele", text.delta)
    assertEquals(false, text.done)
    assertEquals(false, text.thinking)
    val thinking = DaemonEvent.decode("""{"type":"session.stream_delta","payload":{"sessionId":"s-1","delta":"","done":true,"kind":"thinking","reset":true}}""") as DaemonEvent.StreamDelta
    assertTrue(thinking.done)
    assertTrue(thinking.thinking)
    assertTrue(thinking.reset)
  }

  @Test
  fun aFrameThatIsNotJsonReadsAsOtherAndNeverFails() {
    assertEquals("unreadable", (DaemonEvent.decode("not json") as DaemonEvent.Other).type)
    assertEquals("unreadable", (DaemonEvent.decode("""{"type":123}""") as DaemonEvent.Other).type)
    assertEquals("snapshot", (DaemonEvent.decode("""{"type":"snapshot","payload":"a string"}""") as DaemonEvent.Other).type)
  }
}
