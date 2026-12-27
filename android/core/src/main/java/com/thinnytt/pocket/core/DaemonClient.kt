package com.thinnytt.pocket.core

/**
 * The ways a call to the daemon can fail, told apart for the screens to show the right words.
 * The first seven are those of [GlanceError], read through the same transport; the last two say
 * a call the daemon refused, or could not answer.
 */
sealed class DaemonError(message: String) : Exception(message) {
  /** The machine has no network at all. */
  data object NoNetwork : DaemonError("the machine has no network")

  /** The device does not trust the certificate the daemon serves over https. */
  data object UntrustedCertificate : DaemonError("the certificate of the daemon is not trusted")

  /** The daemon refused the device: 401 or 403, or no token is kept for this address. */
  data object Refused : DaemonError("the daemon refused the device")

  /** The call was cancelled before the answer came. Not a failure of the daemon. */
  data object Cancelled : DaemonError("the call was cancelled")

  /** The address of the daemon is not allowed: not `https:`, or `http:` outside the loopback. */
  data object BadAddress : DaemonError("the address of the daemon is not allowed")

  /** The daemon could not be reached: unknown host, refused connection, timeout. */
  data object Unreachable : DaemonError("the daemon could not be reached")

  /** The exchange went wrong: a body that is not what the call expects. */
  data object Unreadable : DaemonError("the answer of the daemon cannot be read")

  /** The daemon refused the call itself (400, 404, 409...), with its words cut to a line. */
  data class Rejected(val status: Int, val reason: String) : DaemonError("the daemon answered $status")

  /** The daemon could not answer the call: a 5xx. */
  data class Failed(val status: Int, val reason: String) : DaemonError("the daemon failed with $status")

  companion object {
    /** The same failure, as the reader of the glance tells it: a call refused or failed reads as unreadable there. */
    fun asGlance(error: DaemonError): GlanceError = when (error) {
      NoNetwork -> GlanceError.NoNetwork
      UntrustedCertificate -> GlanceError.UntrustedCertificate
      Refused -> GlanceError.Refused
      Cancelled -> GlanceError.Cancelled
      BadAddress -> GlanceError.BadAddress
      Unreachable -> GlanceError.Unreachable
      Unreadable -> GlanceError.Unreadable
      is Rejected -> GlanceError.Unreadable
      is Failed -> GlanceError.Unreadable
    }
  }
}

/** The answer of one call: its status, its body read as JSON (null when it is not JSON) and its text. */
class DaemonAnswer(val status: Int, val body: Any?, val text: String) {
  /** The body when it is an object, null otherwise. */
  val values: Map<String, Any?>? get() = body as? Map<String, Any?>

  /** The object kept under a key of the body (`{ session: ... }`), or null. */
  fun wrapped(key: String): Map<String, Any?>? = values?.get(key) as? Map<String, Any?>

  /** The list of objects kept under a key of the body (`{ sessions: [...] }`), or empty. */
  fun list(key: String): List<Map<String, Any?>> = GlanceReader(values ?: emptyMap()).list(key)
}

/** A failure of the transport, as the client tells it. The message never carries a header. */
internal fun transportError(error: TransportException): DaemonError = when (error.failure) {
  TransportFailure.NO_NETWORK -> DaemonError.NoNetwork
  TransportFailure.UNTRUSTED_CERTIFICATE -> DaemonError.UntrustedCertificate
  TransportFailure.UNREACHABLE -> DaemonError.Unreachable
  TransportFailure.CANCELLED -> DaemonError.Cancelled
}

/**
 * One door for every call the phone makes to the daemon. The token of the device travels in the
 * `Authorization` header and nowhere else, the rule of the address runs before any connection,
 * and every failure is a [DaemonError] the screens turn into words.
 */
class DaemonClient(
  /** The address of the daemon, with or without a trailing slash. */
  val base: String,
  private val tokenStore: TokenStore,
  private val transport: HttpTransport = HttpURLConnectionTransport(),
) {
  companion object {
    /** Every request waits eight seconds, as the reader of the glance does. */
    const val TIMEOUT_MILLIS = GlanceClient.TIMEOUT_MILLIS

    /** The words of an error of the daemon are kept this short: a line of a screen. */
    const val REASON_MAX = 200
  }

  /** One call to the daemon. The body, when there is one, is written as JSON. */
  suspend fun call(method: String, path: String, body: Any? = null): DaemonAnswer {
    // The rule of the address is checked BEFORE any connection is opened: the token never
    // rides to an address the pairing itself would refuse. This check is the real one.
    if (!Pairing.isAllowedBase(base)) {
      throw DaemonError.BadAddress
    }
    val token = tokenStore.read(base)
    if (token.isNullOrEmpty()) {
      throw DaemonError.Refused
    }
    val url = DaemonEndpoint.url(base, path) ?: throw DaemonError.Unreadable
    val headers = LinkedHashMap<String, String>()
    // The token goes in the Authorization header and nowhere else: never a query
    // parameter, never a log line, never the message of an exception.
    headers["Authorization"] = "Bearer $token"
    if (body != null) {
      headers["Content-Type"] = "application/json; charset=utf-8"
    }
    val bytes = if (body == null) null else Json.write(body).toByteArray(Charsets.UTF_8)
    val payload = try {
      transport.call(method, url, headers, bytes)
    } catch (error: TransportException) {
      throw transportError(error)
    }
    val text = payload.body.decodeToString()
    return DaemonAnswer(payload.status, Json.parseOrNull(text), text)
  }

  /**
   * One call that must answer 2xx: anything else is the error of the daemon, in words.
   * Internal, not private: [call] is the raw door that returns every answer as it came
   * (a 401 included), so the tests of the module read the status mapping through this one.
   */
  internal suspend fun ok(method: String, path: String, body: Any? = null): DaemonAnswer {
    val answer = call(method, path, body)
    when (answer.status) {
      in 200..299 -> return answer
      401, 403 -> throw DaemonError.Refused
      in 400..499 -> throw DaemonError.Rejected(answer.status, reasonOf(answer.body))
      else -> throw DaemonError.Failed(answer.status, reasonOf(answer.body))
    }
  }

  /** The words of `{ error: "..." }`, cut to a line; empty when the body says nothing. */
  private fun reasonOf(body: Any?): String {
    val words = (body as? Map<*, *>)?.get("error") as? String ?: ""
    return words.trim().take(REASON_MAX)
  }

  /** The glance of the daemon. */
  suspend fun glance(): Glance = Glance.decode(ok("GET", "/api/glance").text) ?: throw DaemonError.Unreadable
}
