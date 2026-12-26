package com.thinnytt.pocket.core

import java.net.URL

/**
 * The ways a pairing can fail, told apart for the views to show the right words.
 */
sealed class PairingError(message: String) : Exception(message) {
  /** The code is not six digits. Refused before any request leaves the device. */
  data object BadCode : PairingError("the code is not six digits")

  /**
   * The address is not `https:`, or is `http:` outside the loopback. Refused before any
   * request leaves the device.
   */
  data object BadAddress : PairingError("the address of the daemon is not allowed")

  /** The daemon refused the code: 401 or 403. */
  data object Refused : PairingError("the daemon refused the code")

  /**
   * The daemon counted too many tries of the code (429): a new code on the Mac clears the
   * count.
   */
  data object TooManyAttempts : PairingError("too many attempts on this code")

  /** Another refusal of the daemon (404, 413, and the other 4xx), with its status. */
  data class Rejected(val status: Int) : PairingError("the daemon answered $status")

  /** The machine has no network at all. */
  data object NoNetwork : PairingError("the machine has no network")

  /** The device does not trust the certificate the daemon serves. */
  data object UntrustedCertificate : PairingError("the certificate of the daemon is not trusted")

  /** The daemon could not be reached: unknown host, refused connection, timeout. */
  data object Unreachable : PairingError("the daemon could not be reached")

  /** The pairing was cancelled before the answer came. Not a failure of the daemon. */
  data object Cancelled : PairingError("the pairing was cancelled")

  /**
   * The exchange went wrong: a response that is not HTTP, a status that is neither 200 nor
   * a refusal, or a body without a token of the daemon.
   */
  data object Unreadable : PairingError("the answer of the daemon cannot be read")
}

/** The answer of POST /pair: the token of the device and the public card of the device. */
data class PairingResult(
  /** The token of the device, to keep in a [TokenStore]. Starts with `tdv_`. */
  val deviceToken: String,
  /** The name the daemon keeps for this device, or null when the answer holds none. */
  val deviceName: String?,
)

/** Asks a daemon to pair this device. */
object Pairing {

  const val PAIR_PATH = "/pair"

  /**
   * How many characters of the name of a device the daemon keeps at most
   * (`DEVICE_NAME_MAX` of the daemon). A longer name is cut before the body is built, so
   * the daemon never refuses the pairing for a body too long.
   */
  const val DEVICE_NAME_LIMIT = 60

  /** A code is exactly six digits. */
  fun isValidCode(code: String): Boolean {
    return code.length == 6 && code.all { character -> character in '0'..'9' }
  }

  /**
   * An address is allowed when it is `https:` anywhere, or `http:` on the loopback alone
   * (127.0.0.1, localhost, ::1): plain http across a network is refused. An address is a
   * base and nothing else: no user, no password, no query, no fragment, and a port a socket
   * can take. This one rule is the one the reader of the glance applies too. The caller
   * runs it BEFORE it opens any connection: it is the real validation of the address the
   * user typed.
   */
  fun isAllowedBase(base: String): Boolean {
    val url = runCatching { URL(base) }.getOrNull() ?: return false
    val scheme = url.protocol?.lowercase() ?: return false
    // The JDK answers an empty host for "https://" where the Swift core reads none: an
    // address without a host is refused by both.
    val host = url.host?.lowercase()?.takeIf { it.isNotEmpty() } ?: return false
    if (url.userInfo != null || url.query != null || url.ref != null) {
      return false
    }
    // The JDK keeps a port no socket could take (473211): the connection would then fail
    // with an error that is no IOException.
    if (url.port !in -1..65535) {
      return false
    }
    // The JDK writes an IPv6 literal host with its brackets: "[::1]". The brackets go, so
    // both spellings read as the loopback.
    val bareHost = host.removeSurrounding("[", "]")
    return when (scheme) {
      "https" -> true
      "http" -> bareHost == "127.0.0.1" || bareHost == "localhost" || bareHost == "::1"
      else -> false
    }
  }

  /**
   * The name as the body carries it: whitespace runs folded to one space, trimmed, and cut
   * to [DEVICE_NAME_LIMIT] characters, as the daemon keeps it.
   */
  fun boundedName(name: String): String {
    val folded = StringBuilder()
    var previousWasSpace = false
    for (character in name) {
      val isSpace = character == ' ' || character == '\t' || character == '\n' || character == '\r'
      if (isSpace) {
        if (!previousWasSpace) {
          folded.append(' ')
        }
        previousWasSpace = true
      } else {
        folded.append(character)
        previousWasSpace = false
      }
    }
    val trimmed = folded.toString().trim()
    if (trimmed.length <= DEVICE_NAME_LIMIT) {
      return trimmed
    }
    return trimmed.substring(0, DEVICE_NAME_LIMIT)
  }

  /**
   * Pairs the device against a daemon. Throws before any request when the code or the
   * address is wrong. The answer is returned to the caller, which keeps the token in its
   * own store.
   */
  suspend fun pair(
    base: String,
    code: String,
    name: String,
    transport: HttpTransport,
  ): PairingResult {
    // Both checks run BEFORE any connection is opened: a bad code or a bad address never
    // opens a socket, and the http rule decides before a body travels in clear.
    if (!isValidCode(code)) {
      throw PairingError.BadCode
    }
    if (!isAllowedBase(base)) {
      throw PairingError.BadAddress
    }
    val url = DaemonEndpoint.url(base, PAIR_PATH) ?: throw PairingError.BadAddress
    val body = "{\"code\":${jsonQuoted(code)},\"name\":${jsonQuoted(boundedName(name))}}"
    val payload = try {
      transport.call(
        "POST",
        url,
        mapOf("Content-Type" to "application/json"),
        body.toByteArray(Charsets.UTF_8),
      )
    } catch (error: TransportException) {
      throw when (error.failure) {
        TransportFailure.NO_NETWORK -> PairingError.NoNetwork
        TransportFailure.UNTRUSTED_CERTIFICATE -> PairingError.UntrustedCertificate
        TransportFailure.UNREACHABLE -> PairingError.Unreachable
        TransportFailure.CANCELLED -> PairingError.Cancelled
      }
    }
    when (payload.status) {
      200 -> {}
      401, 403 -> throw PairingError.Refused
      429 -> throw PairingError.TooManyAttempts
      in 400..499 -> throw PairingError.Rejected(payload.status)
      else -> throw PairingError.Unreadable
    }
    val parsed = Json.parseOrNull(payload.body.decodeToString())
    val values = parsed as? Map<String, Any?> ?: throw PairingError.Unreadable
    val token = values["deviceToken"] as? String ?: throw PairingError.Unreadable
    // The token always starts with tdv_ and is a plain word: a 200 that brings anything
    // else is refused before it is kept.
    if (!isPlausibleToken(token)) {
      throw PairingError.Unreadable
    }
    val device = values["device"] as? Map<String, Any?>
    return PairingResult(deviceToken = token, deviceName = device?.get("name") as? String)
  }

  /**
   * The token as the daemon hands it out: its prefix, then printable ASCII without a
   * space (it travels in a header, where nothing else is safe), under 512 characters.
   */
  private fun isPlausibleToken(token: String): Boolean {
    return token.length in 5..512 && token.startsWith("tdv_") && token.all { character ->
      character in '!'..'~'
    }
  }

  /** The word as a JSON string literal: quotes, backslashes and control characters escaped. */
  private fun jsonQuoted(value: String): String {
    val builder = StringBuilder("\"")
    for (character in value) {
      when (character) {
        '"' -> builder.append("\\\"")
        '\\' -> builder.append("\\\\")
        '\n' -> builder.append("\\n")
        '\r' -> builder.append("\\r")
        '\t' -> builder.append("\\t")
        '\b' -> builder.append("\\b")
          '\u000C' -> builder.append("\\f")
        else -> {
          if (character < ' ') {
            builder.append("\\u")
            builder.append(character.code.toString(16).padStart(4, '0'))
          } else {
            builder.append(character)
          }
        }
      }
    }
    builder.append('"')
    return builder.toString()
  }
}
