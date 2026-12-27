package com.thinnytt.pocket.core

/**
 * A small reader of JSON written in this project: no dependency beyond the JDK. It reads the
 * shapes the daemon serves (objects, arrays, strings, numbers, booleans and null) into plain
 * Kotlin types: [LinkedHashMap] for objects, [ArrayList] for arrays, [String], [Long] or
 * [Double], [Boolean] and null. `Glance` and `Pairing` read from it; nothing else uses it.
 */
object Json {

  /** The body is not JSON, or JSON this reader refuses. Never carries the body itself. */
  class ParseException(message: String) : Exception(message)

  /** Reads one JSON document. Throws [ParseException] on anything else. */
  fun parse(text: String): Any? {
    val parser = Parser(text)
    val value = parser.parseValue()
    parser.expectEnd()
    return value
  }

  /** Reads one JSON document, null when the body is not JSON. */
  fun parseOrNull(text: String): Any? {
    return runCatching { parse(text) }.getOrNull()
  }

  /**
   * Writes one value as JSON, the shape of what the phone sends: a [Map] by its keys, a [List],
   * a [String], a number, a [Boolean] and null. A number that is not finite reads as null.
   */
  fun write(value: Any?): String {
    val builder = StringBuilder()
    writeValue(builder, value)
    return builder.toString()
  }

  private fun writeValue(out: StringBuilder, value: Any?) {
    when (value) {
      null -> out.append("null")
      is Boolean -> out.append(value)
      is Int, is Long -> out.append(value.toString())
      is Double -> out.append(if (value.isFinite()) value.toString() else "null")
      // A Float mirrors the Double: NaN and the infinities are words of the JVM, not JSON.
      is Float -> out.append(if (value.isFinite()) value.toString() else "null")
      // The other numbers of the JVM are numbers on the wire too, not words.
      is Short, is Byte -> out.append(value.toString())
      is String -> writeString(out, value)
      is Map<*, *> -> {
        out.append('{')
        var first = true
        for ((key, entry) in value) {
          if (!first) out.append(',')
          first = false
          writeString(out, key.toString())
          out.append(':')
          writeValue(out, entry)
        }
        out.append('}')
      }
      is List<*> -> {
        out.append('[')
        var first = true
        for (entry in value) {
          if (!first) out.append(',')
          first = false
          writeValue(out, entry)
        }
        out.append(']')
      }
      else -> writeString(out, value.toString())
    }
  }

  /** The word as a JSON string: quotes, backslashes and control characters escaped, UTF-8 kept as it is. */
  private fun writeString(out: StringBuilder, text: String) {
    out.append('"')
    for (character in text) {
      when (character) {
        '"' -> out.append("\\\"")
        '\\' -> out.append("\\\\")
        '\n' -> out.append("\\n")
        '\r' -> out.append("\\r")
        '\t' -> out.append("\\t")
        '\b' -> out.append("\\b")
        '\u000C' -> out.append("\\f")
        else -> {
          if (character < ' ') {
            out.append("\\u")
            out.append(character.code.toString(16).padStart(4, '0'))
          } else {
            out.append(character)
          }
        }
      }
    }
    out.append('"')
  }

  private fun String.substringOrNull(start: Int, end: Int): String? {
    if (start < 0 || end > length || start > end) {
      return null
    }
    return substring(start, end)
  }

  private class Parser(private val text: String) {

    private var position = 0

    fun parseValue(): Any? {
      skipWhitespace()
      if (position >= text.length) {
        throw ParseException("unexpected end of input")
      }
      return when (text[position]) {
        '{' -> parseObject()
        '[' -> parseArray()
        '"' -> parseString()
        't' -> parseWord("true", true)
        'f' -> parseWord("false", false)
        'n' -> parseWord("null", null)
        else -> parseNumber()
      }
    }

    fun expectEnd() {
      skipWhitespace()
      if (position != text.length) {
        throw ParseException("unexpected character at $position")
      }
    }

    private fun parseObject(): LinkedHashMap<String, Any?> {
      val result = LinkedHashMap<String, Any?>()
      position += 1
      skipWhitespace()
      if (text.getOrNull(position) == '}') {
        position += 1
        return result
      }
      while (true) {
        skipWhitespace()
        if (text.getOrNull(position) != '"') {
          throw ParseException("expected a key at $position")
        }
        val key = parseString()
        skipWhitespace()
        if (text.getOrNull(position) != ':') {
          throw ParseException("expected : at $position")
        }
        position += 1
        result[key] = parseValue()
        skipWhitespace()
        when (text.getOrNull(position)) {
          ',' -> position += 1
          '}' -> {
            position += 1
            return result
          }
          else -> throw ParseException("expected , or } at $position")
        }
      }
    }

    private fun parseArray(): ArrayList<Any?> {
      val result = ArrayList<Any?>()
      position += 1
      skipWhitespace()
      if (text.getOrNull(position) == ']') {
        position += 1
        return result
      }
      while (true) {
        result.add(parseValue())
        skipWhitespace()
        when (text.getOrNull(position)) {
          ',' -> position += 1
          ']' -> {
            position += 1
            return result
          }
          else -> throw ParseException("expected , or ] at $position")
        }
      }
    }

    private fun parseString(): String {
      position += 1
      val builder = StringBuilder()
      while (true) {
        val character = text.getOrNull(position)
          ?: throw ParseException("unterminated string")
        when (character) {
          '"' -> {
            position += 1
            return builder.toString()
          }
          '\\' -> builder.append(parseEscape())
          else -> {
            builder.append(character)
            position += 1
          }
        }
      }
    }

    private fun parseEscape(): Char {
      position += 1
      val character = text.getOrNull(position) ?: throw ParseException("unterminated escape")
      position += 1
      return when (character) {
        '"' -> '"'
        '\\' -> '\\'
        '/' -> '/'
        'b' -> '\b'
        // The form feed, written by its number: the character itself is invisible in a file.
        'f' -> 0x0C.toChar()
        'n' -> '\n'
        'r' -> '\r'
        't' -> '\t'
        'u' -> parseUnicodeEscape()
        else -> throw ParseException("unknown escape \\$character")
      }
    }

    private fun parseUnicodeEscape(): Char {
      val hex = text.substringOrNull(position, position + 4)
        ?: throw ParseException("short \\u escape")
      position += 4
      return hex.toIntOrNull(16)?.toChar()
        ?: throw ParseException("bad \\u escape $hex")
    }

    private fun parseWord(word: String, value: Any?): Any? {
      if (text.regionMatches(position, word, 0, word.length)) {
        position += word.length
        return value
      }
      throw ParseException("expected $word at $position")
    }

    private fun parseNumber(): Any {
      val start = position
      if (text.getOrNull(position) == '-') {
        position += 1
      }
      while (text.getOrNull(position)?.isDigit() == true) {
        position += 1
      }
      var fractional = false
      if (text.getOrNull(position) == '.') {
        fractional = true
        position += 1
        while (text.getOrNull(position)?.isDigit() == true) {
          position += 1
        }
      }
      if (text.getOrNull(position) == 'e' || text.getOrNull(position) == 'E') {
        fractional = true
        position += 1
        if (text.getOrNull(position) == '+' || text.getOrNull(position) == '-') {
          position += 1
        }
        while (text.getOrNull(position)?.isDigit() == true) {
          position += 1
        }
      }
      val token = text.substringOrNull(start, position)
        ?: throw ParseException("empty number")
      if (!fractional) {
        val integral = token.toLongOrNull()
        if (integral != null) {
          return integral
        }
      }
      return token.toDoubleOrNull() ?: throw ParseException("bad number $token")
    }

    private fun skipWhitespace() {
      while (text.getOrNull(position) == ' ' || text.getOrNull(position) == '\t' ||
        text.getOrNull(position) == '\n' || text.getOrNull(position) == '\r'
      ) {
        position += 1
      }
    }
  }
}
