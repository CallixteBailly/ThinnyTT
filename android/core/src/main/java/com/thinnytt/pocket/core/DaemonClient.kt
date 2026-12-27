package com.thinnytt.pocket.core

import java.net.URLEncoder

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

  /** The daemon could not answer the call: a 5xx, or a status outside the answers (1xx, 3xx). */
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
  @Suppress("UNCHECKED_CAST")
  val values: Map<String, Any?>? get() = body as? Map<String, Any?>

  /** The object kept under a key of the body (`{ session: ... }`), or null. */
  @Suppress("UNCHECKED_CAST")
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
    // A base the rule of the address allows but that builds no URL is a defect of the
    // address, not of an answer: it reads as BadAddress.
    val url = DaemonEndpoint.url(base, path) ?: throw DaemonError.BadAddress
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

  /**
   * One identifier as a path segment: percent-encoded, so a slash, a space or a "?" inside it
   * cannot change the shape of the route.
   */
  private fun segment(value: String): String =
    URLEncoder.encode(value, "UTF-8").replace("+", "%20")

  /** The glance of the daemon. */
  suspend fun glance(): Glance = Glance.decode(ok("GET", "/api/glance").text) ?: throw DaemonError.Unreadable

  /** The main sessions of the Mac. `activeOnly` keeps those that run or wait. The subagents are left out. */
  suspend fun sessions(activeOnly: Boolean = false): List<SessionSummary> =
    ok("GET", if (activeOnly) "/api/sessions?activeOnly=true" else "/api/sessions").list("sessions").map { SessionSummary.decode(it) }.filter { !it.isSubagent }

  /** One session whole, with its transcript. A body without a session reads as unreadable. */
  suspend fun session(id: String): SessionDetail =
    SessionDetail.decode(ok("GET", "/api/sessions/${segment(id)}").values ?: throw DaemonError.Unreadable) ?: throw DaemonError.Unreadable

  private suspend fun sessionOf(answer: DaemonAnswer): SessionSummary =
    SessionSummary.decode(answer.wrapped("session") ?: throw DaemonError.Unreadable)

  /** Starts a session with a first order. */
  suspend fun createSession(order: NewOrder): SessionSummary = sessionOf(ok("POST", "/api/sessions", order.body))

  /** Sends an answer to a session. The daemon refuses it (409) while a turn runs: the screen says why. */
  suspend fun sendMessage(sessionId: String, prompt: String): SessionSummary =
    sessionOf(ok("POST", "/api/sessions/${segment(sessionId)}/messages", mapOf("prompt" to prompt)))

  /** Runs the last order of a session again. */
  suspend fun retry(sessionId: String): SessionSummary = sessionOf(ok("POST", "/api/sessions/${segment(sessionId)}/retry"))

  /** Stops the turn that runs. */
  suspend fun cancel(sessionId: String): SessionSummary = sessionOf(ok("POST", "/api/sessions/${segment(sessionId)}/cancel"))

  /** Opens again a session the owner closed. */
  suspend fun reopen(sessionId: String): SessionSummary = sessionOf(ok("POST", "/api/sessions/${segment(sessionId)}/reopen"))

  suspend fun archive(sessionId: String): SessionSummary = sessionOf(ok("POST", "/api/sessions/${segment(sessionId)}/archive"))

  /** Deletes a session. The daemon refuses it (409) while it runs. */
  suspend fun deleteSession(sessionId: String) {
    ok("DELETE", "/api/sessions/${segment(sessionId)}")
  }

  /** Answers an approval. The daemon refuses an unknown one (404) and the screen says it. */
  suspend fun resolveApproval(approvalId: String, decision: ApprovalDecision, note: String? = null): Approval =
    Approval.decode(
      ok(
        "POST",
        "/api/approvals/${segment(approvalId)}/resolve",
        mapOf("decision" to decision.word) + (note?.takeIf { it.isNotBlank() }?.let { mapOf("note" to it.trim()) } ?: emptyMap()),
      ).wrapped("approval") ?: throw DaemonError.Unreadable,
    )

  suspend fun schedules(): List<Schedule> = ok("GET", "/api/schedules").list("schedules").map { Schedule.decode(it) }

  /** Switches a task on or off. The route speaks POST: the one the transport of the phone knows. */
  suspend fun setScheduleEnabled(scheduleId: String, enabled: Boolean): Schedule =
    Schedule.decode(ok("POST", "/api/schedules/${segment(scheduleId)}/enabled", mapOf("enabled" to enabled)).wrapped("schedule") ?: throw DaemonError.Unreadable)

  /** Runs a task now, without moving its next run. */
  suspend fun runSchedule(scheduleId: String): ScheduleRun =
    ScheduleRun.decode(ok("POST", "/api/schedules/${segment(scheduleId)}/run").wrapped("run") ?: throw DaemonError.Unreadable)

  suspend fun scheduleRuns(scheduleId: String): List<ScheduleRun> =
    ok("GET", "/api/schedules/${segment(scheduleId)}/runs").list("runs").map { ScheduleRun.decode(it) }

  suspend fun projects(): List<Project> = ok("GET", "/api/projects").list("projects").map { Project.decode(it) }

  /**
   * Talks to the assistant. An order sent from the phone says `source: "text"` whatever its way
   * here: the Mac never reads it aloud, the phone reads the reply with its own voice.
   */
  suspend fun sendAssistantMessage(text: String): AssistantReply =
    AssistantReply.decode(ok("POST", "/api/assistant/message", mapOf("text" to text, "source" to "text")).values ?: throw DaemonError.Unreadable)
      ?: throw DaemonError.Unreadable
}
