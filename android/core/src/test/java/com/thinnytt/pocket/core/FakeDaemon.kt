package com.thinnytt.pocket.core

import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import java.io.IOException
import java.net.InetSocketAddress

/** One exchange the daemon of test received. Never holds the token in a message of its own. */
class Received(
  val method: String,
  val path: String,
  val headers: Map<String, List<String>>,
  val body: String,
) {
  val authorization: String? get() = headers["Authorization"]?.firstOrNull()
}

/**
 * A daemon of test on the loopback, with the `HttpServer` of the JDK. Each call is answered by
 * the handler of the test.
 */
class FakeDaemon {
  private val server: HttpServer = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
  private val received = ArrayList<Received>()

  /** The base a client uses: plain http on the loopback, which the rule of the address allows. */
  val base: String get() = "http://127.0.0.1:${server.address.port}"

  /** What a call answers: a status and a body, read from the method, the path and the body. */
  @Volatile
  var answer: (method: String, path: String, body: String) -> Pair<Int, String> = { _, _, _ -> 200 to "{}" }

  fun start(): FakeDaemon {
    server.createContext("/") { exchange -> handle(exchange) }
    server.start()
    return this
  }

  fun stop() {
    server.stop(0)
  }

  /** Every call received so far, in order. */
  fun calls(): List<Received> = synchronized(received) { received.toList() }

  private fun handle(exchange: HttpExchange) {
    val body = exchange.requestBody.use { stream -> stream.readBytes().decodeToString() }
    val call = Received(
      exchange.requestMethod.uppercase(),
      // A URI carries the path and the query apart: the test reads them joined, as the wire
      // carries them.
      exchange.requestURI.rawPath + (exchange.requestURI.rawQuery?.let { query -> "?$query" } ?: ""),
      exchange.requestHeaders.mapValues { (_, values) -> values.toList() },
      body,
    )
    synchronized(received) { received.add(call) }
    val (status, text) = answer(call.method, call.path, call.body)
    val bytes = text.toByteArray(Charsets.UTF_8)
    exchange.responseHeaders.add("Content-Type", "application/json; charset=utf-8")
    exchange.sendResponseHeaders(status, if (bytes.isEmpty()) -1 else bytes.size.toLong())
    try {
      if (bytes.isNotEmpty()) exchange.responseBody.use { stream -> stream.write(bytes) }
    } catch (_: IOException) {
      // The client went away: the test moved on.
    } finally {
      exchange.close()
    }
  }
}
