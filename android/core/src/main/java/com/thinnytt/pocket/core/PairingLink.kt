package com.thinnytt.pocket.core

import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder

/** The parts of a link of pairing, read apart. */
data class PairingLinkParts(
  /** The address of the daemon, allowed by the rule of [Pairing]. */
  val base: String,
  /** The code of six digits the daemon handed out. */
  val code: String,
  /** The name of the device, cut by [Pairing.boundedName], or null when the link carries none. */
  val name: String?,
)

/**
 * The link of pairing: `thinnytt://pair?base=<address>&code=<six digits>&name=<device>`. The
 * Mac shows it as a code; the phone reads it and pairs on its own. The parts travel in the
 * query, each one encoded as a form. The link is read with [java.net.URI], never with URL,
 * which knows no scheme `thinnytt`.
 */
object PairingLink {

  const val SCHEME = "thinnytt"
  const val HOST = "pair"

  /**
   * Why the last [parse] answered null: NOT_A_LINK, BAD_ADDRESS, BAD_CODE. Null after a
   * good one. [build] never writes it.
   */
  var refusal: Refusal? = null
    private set

  enum class Refusal { NOT_A_LINK, BAD_ADDRESS, BAD_CODE }

  /**
   * The link for an address, a code and a name, or null when the address or the code is
   * refused by the rules of [Pairing]. The name is carried as given: the reader cuts it.
   */
  fun build(base: String, code: String, name: String? = null): String? {
    if (!Pairing.isAllowedBase(base) || !Pairing.isValidCode(code)) {
      return null
    }
    val parts = ArrayList<String>()
    parts.add("base=" + URLEncoder.encode(base, "UTF-8"))
    parts.add("code=" + URLEncoder.encode(code, "UTF-8"))
    if (name != null) {
      parts.add("name=" + URLEncoder.encode(name, "UTF-8"))
    }
    return "$SCHEME://$HOST?" + parts.joinToString("&")
  }

  /**
   * The parts of a link, or null: see [refusal] for the reason. The query is split on `&`,
   * each pair on its first `=`, the values decoded as a form. The base and the code are
   * checked by the rules of [Pairing] before anything else; a link of another scheme or
   * host, or one the reader cannot read, is not a link.
   */
  fun parse(text: String): PairingLinkParts? {
    val uri = runCatching { URI(text) }.getOrNull()
    if (uri == null || uri.scheme?.lowercase() != SCHEME || uri.host?.lowercase() != HOST) {
      refusal = Refusal.NOT_A_LINK
      return null
    }
    val parts = readQuery(uri.rawQuery)
    if (parts == null) {
      refusal = Refusal.NOT_A_LINK
      return null
    }
    val base = parts["base"] ?: ""
    if (!Pairing.isAllowedBase(base)) {
      refusal = Refusal.BAD_ADDRESS
      return null
    }
    val code = parts["code"] ?: ""
    if (!Pairing.isValidCode(code)) {
      refusal = Refusal.BAD_CODE
      return null
    }
    refusal = null
    val name = parts["name"]?.let { given -> Pairing.boundedName(given) }?.takeIf { cut -> cut.isNotBlank() }
    return PairingLinkParts(base, code, name)
  }

  /**
   * The query as its pairs of key and value, decoded. Null when a value carries an escape
   * the form cannot read: the link is not one this reader can take.
   */
  private fun readQuery(rawQuery: String?): Map<String, String>? {
    if (rawQuery.isNullOrEmpty()) {
      return emptyMap()
    }
    val parts = HashMap<String, String>()
    for (pair in rawQuery.split("&")) {
      if (pair.isEmpty()) {
        continue
      }
      val equals = pair.indexOf('=')
      val key = if (equals < 0) pair else pair.substring(0, equals)
      val value = if (equals < 0) "" else pair.substring(equals + 1)
      val decoded = runCatching { URLDecoder.decode(value, "UTF-8") }.getOrNull() ?: return null
      parts[key] = decoded
    }
    return parts
  }
}
