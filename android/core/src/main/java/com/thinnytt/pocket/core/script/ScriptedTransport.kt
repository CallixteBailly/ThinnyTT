package com.thinnytt.pocket.core.script

import com.thinnytt.pocket.core.HttpPayload
import com.thinnytt.pocket.core.HttpTransport
import java.net.URI
import java.net.URL

/**
 * A transport that answers from a script, for the tests of the applications and nothing else.
 * A call takes the first answer whose method and path prefix match, or the default one. It
 * never answers when nothing matches: it throws, so a call nobody planned is a failed test.
 * One instance serves one test: the record of the calls is guarded, the planned script alone
 * is not, so every answer is planned before the calls run.
 */
class ScriptedTransport : HttpTransport {

  /** One planned answer: the method, the path prefix, and what comes back. */
  class Reply(val method: String, val path: String, val status: Int, val body: String)

  /** One call the transport received: what a test reads to say what the application sent. */
  class Call(val method: String, val url: String, val headers: Map<String, String>, val body: String)

  private val replies = ArrayList<Reply>()
  private var defaultReply: Reply? = null
  private val received = ArrayList<Call>()

  /** Plans one answer. The first one planned whose method and path prefix match takes the call. */
  fun reply(method: String, path: String, status: Int, body: String): ScriptedTransport {
    replies.add(Reply(method, path, status, body))
    return this
  }

  /**
   * Plans one answer placed before the ones [reply] planned, so it takes the first call that
   * matches: a test that fails a route on purpose says so in front of the same routes a
   * shared setup planned before.
   */
  fun replyFirst(method: String, path: String, status: Int, body: String): ScriptedTransport {
    replies.add(0, Reply(method, path, status, body))
    return this
  }

  /** Plans the answer of every call nothing else takes. */
  fun answerAll(status: Int, body: String): ScriptedTransport {
    defaultReply = Reply("", "", status, body)
    return this
  }

  /** Every call received so far, in order. */
  fun calls(): List<Call> = synchronized(received) { received.toList() }

  /** The calls of one method whose path, read without its query, is this one. */
  fun callsTo(method: String, path: String): List<Call> {
    return synchronized(received) { received.toList() }.filter { call ->
      call.method == method && pathOf(call.url) == path
    }
  }

  /** Forgets the calls received so far. The planned answers stay. */
  fun clear() {
    synchronized(received) { received.clear() }
  }

  override fun execute(method: String, url: URL, headers: Map<String, String>, body: ByteArray?): HttpPayload {
    val call = Call(method, url.toString(), LinkedHashMap(headers), body?.decodeToString() ?: "")
    synchronized(received) { received.add(call) }
    // The match runs on the raw path of the URL and on the one decoded, so a reply planned
    // as a test counts it (the path of a call reads decoded, see callsTo) cannot be missed
    // because an identifier inside it was percent-encoded.
    val raw = url.path
    val decoded = pathOf(url.toString())
    val reply = replies.firstOrNull { planned ->
      planned.method == method && (raw.startsWith(planned.path) || decoded.startsWith(planned.path))
    }
      ?: defaultReply
      ?: throw IllegalStateException("no reply planned for $method $raw")
    return HttpPayload(reply.status, reply.body.toByteArray(Charsets.UTF_8))
  }

  /** The path of an address, read without its query and its fragment. */
  private fun pathOf(url: String): String {
    return runCatching { URI(url).path }.getOrNull() ?: ""
  }
}
