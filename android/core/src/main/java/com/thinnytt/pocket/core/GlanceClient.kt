package com.thinnytt.pocket.core

import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.ConnectException
import java.net.InetSocketAddress
import java.net.NoRouteToHostException
import java.net.ProtocolException
import java.net.Socket
import java.net.SocketTimeoutException
import java.net.URL
import java.net.UnknownHostException
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLHandshakeException
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory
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
   * The exchange went wrong: a status that is neither 200 nor a refusal, or a body that is
   * not a glance. An address that builds no URL reads as [BadAddress].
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
      try {
        requestMethod = method
      } catch (_: ProtocolException) {
        // The JDK refuses every method it does not spell (PATCH among them), before any
        // connection is opened. The daemon routes on the method of the wire, so the call
        // cannot travel under another name: it goes through a socket of its own instead,
        // with the same headers, the same body and the same failures.
        return exchangeBySocket(method, url, headers, body)
      }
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
   * One exchange written by hand, for the methods the JDK refuses. One socket per exchange,
   * closed after the answer: the transport never keeps it warm. The daemon always answers a
   * `Content-Length` on the routes the phone uses; an answer without one reads to the end of
   * the stream, and the `Connection: close` of the request makes that read end.
   */
  private fun exchangeBySocket(method: String, url: URL, headers: Map<String, String>, body: ByteArray?): HttpPayload {
    val secure = url.protocol == "https"
    val port = if (url.port != -1) url.port else if (secure) 443 else 80
    val socket = try {
      connectSocket(url.host, port, secure)
    } catch (error: IOException) {
      throw mappedFailure(error)
    }
    // A handshake with a certificate the device trusts is not enough: the certificate must
    // name the host of the daemon too, as HttpsURLConnection checks it.
    if (secure && !HttpsURLConnection.getDefaultHostnameVerifier().verify(url.host, (socket as SSLSocket).session)) {
      socket.close()
      throw TransportException(TransportFailure.UNTRUSTED_CERTIFICATE)
    }
    try {
      val input = BufferedInputStream(socket.getInputStream(), 8192)
      val output = socket.getOutputStream()
      val head = StringBuilder()
      head.append(method).append(' ').append(url.file.ifEmpty { "/" }).append(" HTTP/1.1\r\n")
      head.append("Host: ").append(hostHeader(url.host, port, secure)).append("\r\n")
      for ((name, value) in headers) {
        head.append(name).append(": ").append(value).append("\r\n")
      }
      if (body != null) {
        head.append("Content-Length: ").append(body.size).append("\r\n")
      }
      head.append("Connection: close\r\n\r\n")
      output.write(head.toString().toByteArray(Charsets.ISO_8859_1))
      if (body != null) {
        output.write(body)
      }
      output.flush()
      val lines = String(readHead(input), Charsets.ISO_8859_1).split("\r\n")
      val status = lines.firstOrNull()
        ?.let { line -> line.substringAfter(' ', "").substringBefore(' ').toIntOrNull() }
        ?: throw TransportException(TransportFailure.UNREACHABLE)
      val contentLength = lines.drop(1)
        .firstOrNull { line -> line.startsWith("Content-Length:", ignoreCase = true) }
        ?.substringAfter(':')?.trim()?.toLongOrNull()
      val payload = if (contentLength != null) {
        readUpTo(input, contentLength.coerceAtMost(MAX_BODY_BYTES.toLong()).toInt())
      } else {
        readToEof(input)
      }
      return HttpPayload(status, payload)
    } catch (error: IOException) {
      throw mappedFailure(error)
    } finally {
      socket.close()
    }
  }

  /** The socket of one exchange, connected and, over https, handshaken. */
  private fun connectSocket(host: String, port: Int, secure: Boolean): Socket {
    val plain = Socket()
    plain.connect(InetSocketAddress(host, port), timeoutMillis)
    plain.soTimeout = timeoutMillis
    if (!secure) {
      return plain
    }
    val factory = SSLSocketFactory.getDefault() as SSLSocketFactory
    val tls = factory.createSocket(plain, host, port, true) as SSLSocket
    tls.startHandshake()
    return tls
  }

  /** The host as the request line carries it: the default port is left out, as a browser does. */
  private fun hostHeader(host: String, port: Int, secure: Boolean): String {
    val isDefaultPort = (secure && port == 443) || (!secure && port == 80)
    return if (isDefaultPort) host else "$host:$port"
  }

  /** The status line and the headers of an answer, up to the empty line (16 KiB at most). */
  private fun readHead(input: InputStream): ByteArray {
    val received = ByteArrayOutputStream()
    var third = 0
    var second = 0
    var last = 0
    while (received.size() < 16384) {
      val byte = input.read()
      if (byte < 0) {
        break
      }
      received.write(byte)
      if (third == '\r'.code && second == '\n'.code && last == '\r'.code && byte == '\n'.code) {
        break
      }
      third = second
      second = last
      last = byte
    }
    return received.toByteArray()
  }

  /** Every byte left on the socket, up to the cap of a body: an answer that closes instead of counting. */
  private fun readToEof(input: InputStream): ByteArray {
    val received = ByteArrayOutputStream()
    val chunk = ByteArray(8192)
    while (received.size() < MAX_BODY_BYTES) {
      val read = input.read(chunk)
      if (read < 0) {
        break
      }
      received.write(chunk, 0, read)
    }
    return received.toByteArray()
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
    /** The largest body read from the daemon: a whole transcript fits, a video does not. */
    private const val MAX_BODY_BYTES = 4_194_304
  }
}

/**
 * Reads the glance of a daemon with the token of the device kept in a store. A front of
 * [DaemonClient.glance]: the widget and the tile read through it, with the errors they always read.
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
    try {
      return DaemonClient(base, tokenStore, transport).glance()
    } catch (error: DaemonError) {
      throw DaemonError.asGlance(error)
    }
  }
}
