package com.thinnytt.pocket.core

import java.time.Instant
import java.time.OffsetDateTime

/** The language of the small texts a widget draws. Plain words, no framework of translation. */
enum class GlanceLanguage {
  ENGLISH,
  FRENCH,
}

/** One main session at work, as the glance lists it. */
data class GlanceSession(
  val id: String,
  val title: String,
  /** The agent of the session. An unknown word is kept as its word. */
  val agent: String,
  val projectName: String,
  /** When the session entered its run, in UTC. Null when unknown. */
  val since: Instant?,
) {
  /** The single line a widget draws for a session at work. */
  val line: String
    get() = if (projectName.isEmpty()) title else "$title - $projectName"
}

/** The main session that ended `completed` or `error` the most recently. */
data class GlanceLastResult(
  val id: String,
  val title: String,
  val agent: String,
  /** The final state as the daemon spells it: "completed", "error", or another word. */
  val state: String,
  /** When the session entered its final state, in UTC. Null when unknown. */
  val at: Instant?,
)

/** The enabled scheduled task that runs next. */
data class GlanceNextRun(
  val id: String,
  val title: String,
  /** When the task runs, in UTC. Null when unknown. */
  val at: Instant?,
)

/**
 * The glance of the daemon: the state of its sessions at work, the approvals waiting, the
 * sessions in error, the last result and the next planned run. The decoder is lenient: a
 * missing count reads zero, a missing list reads empty, a missing date reads null, a count
 * written as a string of digits reads the number.
 */
data class Glance(
  val generatedAt: Instant?,
  val running: List<GlanceSession>,
  /** How many approvals wait for the owner. */
  val waiting: Int,
  /** How many open main sessions are in error. */
  val failed: Int,
  val last: GlanceLastResult?,
  val nextRun: GlanceNextRun?,
) {
  companion object {

    /** Decodes the answer of the daemon. Null when the body is not a JSON object. */
    fun decode(body: String): Glance? {
      val reader = GlanceReader.fromText(body) ?: return null
      return decode(reader)
    }

    private fun decode(reader: GlanceReader): Glance {
      return Glance(
        generatedAt = reader.date("generatedAt"),
        running = reader.list("running").map { entry -> decodeSession(GlanceReader(entry)) },
        waiting = reader.count("waiting"),
        failed = reader.count("failed"),
        last = reader.objectValue("last")?.let { decodeLast(GlanceReader(it)) },
        nextRun = reader.objectValue("nextRun")?.let { decodeNextRun(GlanceReader(it)) },
      )
    }

    private fun decodeSession(reader: GlanceReader): GlanceSession {
      return GlanceSession(
        id = reader.string("id"),
        title = reader.string("title"),
        agent = reader.string("agent"),
        projectName = reader.string("projectName"),
        since = reader.date("since"),
      )
    }

    private fun decodeLast(reader: GlanceReader): GlanceLastResult {
      return GlanceLastResult(
        id = reader.string("id"),
        title = reader.string("title"),
        agent = reader.string("agent"),
        state = reader.string("state"),
        at = reader.date("at"),
      )
    }

    private fun decodeNextRun(reader: GlanceReader): GlanceNextRun {
      return GlanceNextRun(
        id = reader.string("id"),
        title = reader.string("title"),
        at = reader.date("at"),
      )
    }

    /** Reads an ISO 8601 moment in UTC, with or without fractional seconds. */
    fun parseISO8601(text: String): Instant? {
      val direct = runCatching { Instant.parse(text) }.getOrNull()
      if (direct != null) {
        return direct
      }
      return runCatching { OffsetDateTime.parse(text).toInstant() }.getOrNull()
    }
  }

  /**
   * The counts without the zero ones, in the language asked. "Idle" when nothing is open.
   */
  fun countsText(language: GlanceLanguage): String {
    val parts = ArrayList<String>()
    if (running.isNotEmpty()) {
      parts.add(
        if (language == GlanceLanguage.FRENCH) {
          "${running.size} en cours"
        } else {
          "${running.size} running"
        }
      )
    }
    if (waiting > 0) {
      parts.add(if (language == GlanceLanguage.FRENCH) "$waiting en attente" else "$waiting waiting")
    }
    if (failed > 0) {
      parts.add(
        if (language == GlanceLanguage.FRENCH) {
          if (failed > 1) "$failed échecs" else "$failed échec"
        } else {
          "$failed failed"
        }
      )
    }
    if (parts.isEmpty()) {
      return if (language == GlanceLanguage.FRENCH) "Au repos" else "Idle"
    }
    return parts.joinToString(", ")
  }

  /**
   * The words of the state of the last result, or "no result" when there is none. An
   * unknown state is kept as its word.
   */
  fun lastStateText(language: GlanceLanguage): String {
    val result = last ?: return if (language == GlanceLanguage.FRENCH) "Aucun résultat" else "No result"
    return when (result.state) {
      "completed" -> if (language == GlanceLanguage.FRENCH) "Terminé" else "Completed"
      "error" -> if (language == GlanceLanguage.FRENCH) "Échec" else "Failed"
      else -> result.state
    }
  }
}

/**
 * Reads the values of a JSON object leniently. Every reader answers a fallback instead of
 * throwing, so a field the daemon omits never breaks the glance.
 */
class GlanceReader(private val values: Map<String, Any?>) {

  /** The word of a key, or the fallback when it is missing or not a word. */
  fun string(key: String): String {
    return values[key] as? String ?: ""
  }

  /** A count. A number reads itself, a string of digits reads the number, anything else zero. */
  fun count(key: String): Int {
    return when (val value = values[key]) {
      is Long -> value.toInt()
      is Double -> value.toInt()
      is String -> value.trim().toIntOrNull() ?: 0
      else -> 0
    }
  }

  /** A moment in UTC, or null when the key is missing or its word is not a date. */
  fun date(key: String): Instant? {
    val text = values[key] as? String ?: return null
    return Glance.parseISO8601(text)
  }

  /** A list of objects, empty when the key is missing or holds something else. */
  fun list(key: String): List<Map<String, Any?>> {
    val array = values[key] as? List<*> ?: return emptyList()
    return array.filterIsInstance<Map<String, Any?>>()
  }

  /** An object, null when the key is missing, null or holds something else. */
  fun objectValue(key: String): Map<String, Any?>? {
    return values[key] as? Map<String, Any?>
  }

  /** A decimal. A number reads itself, a string of digits reads the number, anything else zero. */
  fun decimal(key: String): Double {
    return when (val value = values[key]) {
      is Long -> value.toDouble()
      is Double -> value
      is String -> value.trim().toDoubleOrNull() ?: 0.0
      else -> 0.0
    }
  }

  /** A whole number, as [count] reads it but without the bound of an int. */
  fun whole(key: String): Long {
    return when (val value = values[key]) {
      is Long -> value
      is Double -> value.toLong()
      is String -> value.trim().toLongOrNull() ?: 0L
      else -> 0L
    }
  }

  /** A flag. The word "true" reads true, the word "false" and anything else false. */
  fun flag(key: String): Boolean {
    return values[key] == true || values[key] == "true"
  }

  /** The word of a key, or null when it is missing or not a word. */
  fun text(key: String): String? {
    return values[key] as? String
  }

  /** A list of words, empty when the key is missing or holds something else. */
  fun strings(key: String): List<String> {
    return anyList(key).filterIsInstance<String>()
  }

  /** A list of any values, empty when the key is missing or holds something else. */
  fun anyList(key: String): List<Any?> {
    return values[key] as? List<*> ?: emptyList()
  }

  companion object {

    fun fromText(text: String): GlanceReader? {
      val parsed = Json.parseOrNull(text) ?: return null
      val values = parsed as? Map<String, Any?> ?: return null
      return GlanceReader(values)
    }
  }
}
