package com.thinnytt.pocket.core

import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener

/** The state of the link between the phone and the daemon. */
enum class LinkState {
  /** Closed on purpose, or not started. */
  OFF,
  CONNECTING,
  CONNECTED,
  /** The daemon refused the token: the link stops and the application forgets the token. */
  REFUSED,
}

/** What the link needs from a socket. */
interface LinkSocket {
  fun send(text: String)
  fun close(code: Int, reason: String?)
}

/** What a socket tells its link, on the thread of the library. */
interface LinkListener {
  fun onOpen()
  fun onText(text: String)
  fun onClosed()

  /** The socket could not open, or was lost. `status` is the code of a refused handshake (401, 403). */
  fun onLost(status: Int?)
}

/**
 * Opens the sockets of the link. The tests give a fake; the device gives OkHttp. The address is
 * the text of the socket ("ws://...", "wss://...") because `java.net.URL` reads no ws scheme.
 */
interface LinkFactory {
  fun open(url: String, headers: Map<String, String>, listener: LinkListener): LinkSocket
}

/** The sockets of the device: one OkHttp client, a ping every twenty seconds, no read timeout. */
class OkHttpLinkFactory(client: OkHttpClient = OkHttpClient()) : LinkFactory {
  private val client: OkHttpClient = client
    .newBuilder()
    .connectTimeout(8, TimeUnit.SECONDS)
    .readTimeout(0, TimeUnit.MILLISECONDS)
    .pingInterval(20, TimeUnit.SECONDS)
    .build()

  override fun open(url: String, headers: Map<String, String>, listener: LinkListener): LinkSocket {
    val builder = Request.Builder().url(url)
    for ((name, value) in headers) {
      builder.header(name, value)
    }
    val socket = OkHttpSocket()
    socket.real = client.newWebSocket(
      builder.build(),
      object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) = listener.onOpen()
        override fun onMessage(webSocket: WebSocket, text: String) = listener.onText(text)
        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = listener.onClosed()
        // The close of OkHttp answers a boolean, the override wants a Unit: a block body.
        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
          webSocket.close(code, reason)
        }
        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = listener.onLost(response?.code)
      },
    )
    return socket
  }

  private class OkHttpSocket : LinkSocket {
    var real: WebSocket? = null

    override fun send(text: String) {
      real?.send(text)
    }

    override fun close(code: Int, reason: String?) {
      real?.close(code, reason)
    }
  }
}

/**
 * The link between the phone and the daemon: the WebSocket `/ws`, held open and reopened by
 * itself. The first frame of the daemon is a snapshot of everything; then one frame per change.
 *
 * The token travels in the `Authorization` header and nowhere else. A refused token (401 or 403
 * at the upgrade) means the device was revoked: the link says [LinkState.REFUSED] and stops. A
 * socket that drops reopens after a wait that grows: one second, times 1.6 at each drop, eight
 * seconds at most, as the console does.
 */
class DaemonLink(
  /** The address of the daemon, with or without a trailing slash. */
  val base: String,
  private val tokenStore: TokenStore,
  private val factory: LinkFactory = OkHttpLinkFactory(),
  private val firstDelayMs: Long = 1_000L,
  private val maxDelayMs: Long = 8_000L,
  /**
   * The hold after which a socket counts as healthy: a socket that stayed open this long resets
   * the backoff, so a link that ran for hours and drops once waits the first step again, while
   * a socket that flaps keeps the growth.
   */
  private val resetAfterMs: Long = 30_000L,
  /** The wait between two tries: the delay of the coroutines on the device, recorded at once by the tests. */
  private val sleeper: suspend (Long) -> Unit = { delay(it) },
) {
  private val mutableState = MutableStateFlow(LinkState.OFF)
  private var job: Job? = null
  private var socket: LinkSocket? = null

  /** Counts every start and stop: a coroutine or a socket of an earlier generation does nothing more. */
  @Volatile
  private var generation = 0L

  /**
   * Set before [start]. Called on the thread of the socket, one frame at a time, in order. A
   * consumer that throws keeps the link whole: the failure goes to [onConsumerFailure].
   */
  var onEvent: ((DaemonEvent) -> Unit)? = null

  /**
   * Set before [start]. Called each time the state changes, on the thread that moved it. A
   * consumer that throws keeps the link whole: the failure goes to [onConsumerFailure].
   */
  var onStateChange: ((LinkState) -> Unit)? = null

  /**
   * Set before [start], null by default. The failure of a consumer of [onEvent] or
   * [onStateChange], on the thread where it threw.
   */
  var onConsumerFailure: ((Throwable) -> Unit)? = null

  val state: StateFlow<LinkState> get() = mutableState

  /**
   * The address of the socket: `ws:` for an http base, `wss:` for an https one. Null for a base
   * the rule refuses. Text, not a `java.net.URL`: the JDK reads no ws scheme, OkHttp does.
   */
  val wsUrl: String?
    get() {
      if (!Pairing.isAllowedBase(base)) return null
      val trimmed = base.trim().trimEnd('/')
      val switched = when {
        trimmed.startsWith("https:", ignoreCase = true) -> "wss:" + trimmed.drop("https:".length)
        trimmed.startsWith("http:", ignoreCase = true) -> "ws:" + trimmed.drop("http:".length)
        else -> return null
      }
      return "$switched/ws"
    }

  /** Opens the link and keeps it open until [stop]. */
  fun start(scope: CoroutineScope) {
    if (job?.isActive == true) return
    val mine = generation + 1
    generation = mine
    job = scope.launch {
      var attempt = 0
      while (generation == mine) {
        val url = wsUrl
        val token = tokenStore.read(base)
        if (url == null || token.isNullOrEmpty()) {
          set(LinkState.REFUSED)
          return@launch
        }
        set(LinkState.CONNECTING)
        // The token goes in the Authorization header and nowhere else.
        val (refused, openNanos) = openAndWait(url, mapOf("Authorization" to "Bearer $token"), mine)
        if (generation != mine) return@launch
        if (refused) {
          // The daemon refused the token at the upgrade: nothing to retry.
          set(LinkState.REFUSED)
          return@launch
        }
        set(LinkState.OFF)
        // A socket that held long enough says the line is healthy again: the next drop is a
        // fresh outage and the first retry waits the first step again. A socket that opened
        // and dropped before the threshold kept the backoff growing.
        if (openNanos >= resetAfterMs * 1_000_000L) attempt = 0
        val wait = minOf(maxDelayMs, (firstDelayMs * Math.pow(1.6, attempt.toDouble())).toLong())
        attempt += 1
        sleeper(wait)
      }
    }
  }

  /** Closes the socket and lets nothing reopen. */
  fun stop() {
    generation += 1
    job?.cancel()
    job = null
    socket?.close(1000, "bye")
    socket = null
    set(LinkState.OFF)
  }

  private fun set(state: LinkState) {
    mutableState.value = state
    tell { onStateChange?.invoke(state) }
  }

  /**
   * Hands one frame or one state to the consumer of the link, on the thread that carries it. A
   * consumer that throws loses nothing of the link: the socket stays open, the state stands,
   * and the failure goes to [onConsumerFailure] when the consumer gave one. The hook itself is
   * guarded the same way, so nothing a consumer does or throws closes the link.
   */
  private fun tell(block: () -> Unit) {
    try {
      block()
    } catch (failure: Throwable) {
      try {
        onConsumerFailure?.invoke(failure)
      } catch (reported: Throwable) {
        // The hook of the hook: nothing is left to report to, and the link stays whole.
      }
    }
  }

  /**
   * Opens one socket and hands its frames to [onEvent]. True when the daemon refused the
   * handshake, with the time the socket stayed open (zero when it never opened), so the loop
   * can tell a fresh outage from a socket that flaps.
   */
  private suspend fun openAndWait(url: String, headers: Map<String, String>, mine: Long): Pair<Boolean, Long> {
    val ended = CompletableDeferred<Boolean>()
    val openedAt = AtomicLong(0L)
    val current = factory.open(
      url,
      headers,
      object : LinkListener {
        override fun onOpen() {
          if (generation != mine) return
          openedAt.set(System.nanoTime())
          set(LinkState.CONNECTED)
        }

        override fun onText(text: String) {
          if (generation != mine) return
          tell { onEvent?.invoke(DaemonEvent.decode(text)) }
        }

        override fun onClosed() {
          ended.complete(false)
        }

        override fun onLost(status: Int?) {
          ended.complete(status == 401 || status == 403)
        }
      },
    )
    socket = current
    return try {
      val refused = ended.await()
      val start = openedAt.get()
      Pair(refused, if (start == 0L) 0L else System.nanoTime() - start)
    } finally {
      current.close(1000, "bye")
      if (socket === current) socket = null
    }
  }
}
