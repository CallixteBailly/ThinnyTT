package com.thinnytt.pocket.core

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.ConnectException
import java.net.NoRouteToHostException
import java.net.SocketTimeoutException
import java.net.URL
import java.net.UnknownHostException
import javax.net.ssl.SSLHandshakeException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * The ways a read can fail, told apart for the views to show the right words. Each one is
 * an exception so the callers can catch the case directly, as the Swift core throws its
 * enum cases.
 */
sealed class GlanceError(message: String) : Exception(message) {
  /** The machine has no network at all. */
  data object NoNetwork : GlanceError("the machine has no network")

  /** The device does not trust the certificate the daemon serves over https. */
  data object UntrustedCertificate : GlanceError("the certificate of the daemon is not trusted")

  /** The daemon refused the device: 401 or 403, or no token is kept for this address. */
  data object Refused : GlanceError("the daemon refused the device")

  /** The read was cancelled before the answer came. Not a failure of the daemon. */
  data object Cancelled : GlanceError("the read was cancelled")

  /**
   * The address of the daemon is not allowed: not `https:`, or `http:` outside the
   * loopback. Refused before any request is built.
   */
  data object BadAddress : GlanceError("the address of the daemon is not allowed")

  /** The daemon could not be reached: unknown host, refused connection, timeout. */
  data object Unreachable : GlanceError("the daemon could not be reached")

  /**
   * The exchange went wrong: a base that builds no URL, a status that is neither 200 nor a
   * refusal, or a body that is not a glance.
   */
  data object Unreadable : GlanceError("the answer of the daemon cannot be read")
}

/**
 * The kinds of failure that happen below a usable HTTP answer: the request never got one
 * the caller could read.
 */
enum class TransportFailure {
  NO_NETWORK,
  UNTRUSTED_CERTIFICATE,
  UNREACHABLE,
  CANCELLED,
}

/** Thrown by a transport. The message names the kind, never a header or a token. */
class TransportException(val failure: TransportFailure, cause: Throwable? = null) :
  IOException("transport failed: ${failure.name}", cause)

/** What the daemon answered: a status code and the body it carried. */
class HttpPayload(val status: Int, val body: ByteArray)

/**
 * One HTTP exchange: a method, a URL, headers, an optional body, one answer or a failure.
 * The client and the pairing speak through this interface, so the tests run against an
 * injected transport or a JDK server on the loopback and never against the network.
 */
interface HttpTransport {

  @Throws(TransportException::class)
  fun execute(method: String, url: URL, headers: Map<String, String>, body: ByteArray?): HttpPayload
}

/** The addresses of the daemon. The base ends with "/" or not: both work. */
object DaemonEndpoint {

  /** The URL of one path of the daemon, whatever the trailing slashes of the base. */
  fun url(base: String, path: String): URL? {
    var trimmed = base
    while (trimmed.endsWith("/")) {
      trimmed = trimmed.removeSuffix("/")
    }
    return runCatching { URL(trimmed + path) }.getOrNull()
  }
}

/**
 * One exchange through a transport, run off the main thread. The failures below HTTP stay
 * in [TransportException]; the callers map them to their own errors.
 */
suspend fun HttpTransport.call(
  method: String,
  url: URL,
  headers: Map<String, String>,
  body: ByteArray? = null,
): HttpPayload {
  return withContext(Dispatchers.IO) { execute(method, url, headers, body) }
}

/** The transport of the device: one [HttpURLConnection] per exchange. */
class HttpURLConnectionTransport(
  val timeoutMillis: Int = GlanceClient.TIMEOUT_MILLIS,
) : HttpTransport {

  override fun execute(
    method: String,
    url: URL,
    headers: Map<String, String>,
    body: ByteArray?,
  ): HttpPayload {
    val connection = (url.openConnection() as HttpURLConnection).apply {
      requestMethod = method
      connectTimeout = timeoutMillis
      readTimeout = timeoutMillis
      // The daemon answers itself. A redirection would carry the token of the device to
      // another address, so none is followed: a 3xx then reads as an answer that cannot be.
      instanceFollowRedirects = false
      for ((name, value) in headers) {
        setRequestProperty(name, value)
      }
      if (body != null) {
        doOutput = true
        setFixedLengthStreamingMode(body.size)
      }
    }
    try {
      if (body != null) {
        connection.outputStream.use { stream -> stream.write(body) }
      }
      val status = connection.responseCode
      val stream = if (status in 200..299) connection.inputStream else connection.errorStream
      val bytes = stream?.use { readUpTo(it, MAX_BODY_BYTES) } ?: ByteArray(0)
      return HttpPayload(status, bytes)
    } catch (error: IOException) {
      throw mappedFailure(error)
    } finally {
      connection.disconnect()
    }
  }

  /**
   * Maps a transport failure of the JDK to the shared kinds. A certificate the device does
   * not trust is [TransportFailure.UNTRUSTED_CERTIFICATE]; a machine without a network is
   * [TransportFailure.NO_NETWORK]; every other failure, including a timeout, is
   * [TransportFailure.UNREACHABLE].
   */
  private fun mappedFailure(error: IOException): TransportException {
    if (error is SSLHandshakeException) {
      return TransportException(TransportFailure.UNTRUSTED_CERTIFICATE, error)
    }
    if (error is NoRouteToHostException) {
      return TransportException(TransportFailure.NO_NETWORK, error)
    }
    if (error is UnknownHostException || error is ConnectException ||
      error is SocketTimeoutException
    ) {
      return TransportException(TransportFailure.UNREACHABLE, error)
    }
    if (error.message?.contains("Network is unreachable") == true) {
      return TransportException(TransportFailure.NO_NETWORK, error)
    }
    return TransportException(TransportFailure.UNREACHABLE, error)
  }

  /** The first bytes of a stream, up to [limit]: a body of any other size fills nothing. */
  private fun readUpTo(stream: InputStream, limit: Int): ByteArray {
    val received = ByteArrayOutputStream()
    val chunk = ByteArray(8192)
    while (received.size() < limit) {
      val wanted = minOf(chunk.size, limit - received.size())
      val read = stream.read(chunk, 0, wanted)
      if (read < 0) {
        break
      }
      received.write(chunk, 0, read)
    }
    return received.toByteArray()
  }

  companion object {
    /** The largest body read from the daemon: the glance is a few kilobytes, never this. */
    private const val MAX_BODY_BYTES = 262_144
  }
}

/**
 * Reads the glance of a daemon with the token of the device kept in a store.
 */
class GlanceClient(
  /** The address of the daemon, with or without a trailing slash. */
  val base: String,
  private val tokenStore: TokenStore,
  private val transport: HttpTransport = HttpURLConnectionTransport(),
) {
  companion object {
    /** Every request waits eight seconds, like the Swift client. */
    const val TIMEOUT_MILLIS = 8000

    const val GLANCE_PATH = "/api/glance"
  }

  /** Reads the glance. Throws one of the [GlanceError] cases. */
  suspend fun glance(): Glance {
    // The rule of the address is checked BEFORE any connection is opened: the token never
    // rides to an address the pairing itself would refuse. This check is the real one.
    if (!Pairing.isAllowedBase(base)) {
      throw GlanceError.BadAddress
    }
    val token = tokenStore.read(base)
    if (token.isNullOrEmpty()) {
      throw GlanceError.Refused
    }
    val url = DaemonEndpoint.url(base, GLANCE_PATH) ?: throw GlanceError.Unreadable
    val payload = try {
      // The token goes in the Authorization header and nowhere else: never a query
      // parameter, never a log line, never the message of an exception.
      transport.call("GET", url, mapOf("Authorization" to "Bearer $token"))
    } catch (error: TransportException) {
      throw when (error.failure) {
        TransportFailure.NO_NETWORK -> GlanceError.NoNetwork
        TransportFailure.UNTRUSTED_CERTIFICATE -> GlanceError.UntrustedCertificate
        TransportFailure.UNREACHABLE -> GlanceError.Unreachable
        TransportFailure.CANCELLED -> GlanceError.Cancelled
      }
    }
    return when (payload.status) {
      200 -> Glance.decode(payload.body.decodeToString()) ?: throw GlanceError.Unreadable
      401, 403 -> throw GlanceError.Refused
      else -> throw GlanceError.Unreadable
    }
  }
}
