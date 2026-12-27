package com.thinnytt.pocket.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class JsonTest {

  @Test
  fun anObjectReadsItsFields() {
    val parsed = Json.parse("""{"id": "s1", "waiting": 3, "failed": 0.5, "open": true, "closed": false, "gone": null}""")
    val values = parsed as Map<*, *>
    assertEquals("s1", values["id"])
    assertEquals(3L, values["waiting"])
    assertEquals(0.5, values["failed"])
    assertEquals(true, values["open"])
    assertEquals(false, values["closed"])
    assertNull(values["gone"])
  }

  @Test
  fun anArrayReadsItsEntries() {
    val parsed = Json.parse("""[1, "two", [3], {"four": 4}]""")
    val array = parsed as List<*>
    assertEquals(4, array.size)
    assertEquals(1L, array[0])
    assertEquals("two", array[1])
    assertEquals(listOf(3L), array[2])
    assertEquals(mapOf("four" to 4L), array[3])
  }

  @Test
  fun anEmptyObjectAndAnEmptyArrayRead() {
    assertEquals(emptyMap<String, Any?>(), Json.parse("{ }"))
    assertEquals(emptyList<Any?>(), Json.parse("[]"))
  }

  @Test
  fun aStringReadsItsEscapes() {
    val parsed = Json.parse("\"a\\\"b\\\\c\\/d\\ne\\tf\\rg\\bh\\fi\\u0041j\"")
    // The JSON text decodes to: quote, backslash, slash, newline, tab, return, backspace,
    // form feed (written as its char code), and the unicode escape of A.
    val expected = "a\"b\\c/d\ne\tf\rg\bh" + '\u000C' + "iAj"
    assertEquals(expected, parsed)
  }

  @Test
  fun aNegativeAndAnExponentNumberRead() {
    assertEquals(-12L, Json.parse("-12"))
    assertEquals(1.5e3, Json.parse("1.5e3"))
    assertEquals(-0.25, Json.parse("-2.5e-1"))
  }

  @Test
  fun leadingAndTrailingWhitespaceIsSkipped() {
    assertEquals(7L, Json.parse("  \n\t 7 \r\n "))
  }

  @Test
  fun aBodyThatIsNotJSONReadsNull() {
    assertNull(Json.parseOrNull("not json at all"))
    assertNull(Json.parseOrNull(""))
    assertNull(Json.parseOrNull("{"))
    assertNull(Json.parseOrNull("[1, 2"))
    assertNull(Json.parseOrNull("{\"a\": }"))
    assertNull(Json.parseOrNull("\"unterminated"))
    assertNull(Json.parseOrNull("{\"a\" 1}"))
    assertNull(Json.parseOrNull("01x"))
    assertNull(Json.parseOrNull("tru"))
  }

  @Test
  fun aLargeIntegralNumberStaysExact() {
    assertEquals(9007199254740993L, Json.parse("9007199254740993"))
  }

  @Test
  fun aNestedDocumentReadsWhole() {
    val parsed = Json.parse("""{"a": {"b": [true, null, "c"]}}""")
    val inner = (parsed as Map<*, *>)["a"] as Map<*, *>
    val array = inner["b"] as List<*>
    assertEquals(listOf(true, null, "c"), array)
    assertTrue(parsed.containsKey("a"))
  }

  @Test
  fun writesEveryShapeThePhoneSends() {
    assertEquals("""{"prompt":"Releve \"les\" niveaux\n"}""", Json.write(mapOf("prompt" to "Releve \"les\" niveaux\n")))
    assertEquals("""{"enabled":true}""", Json.write(mapOf("enabled" to true)))
    assertEquals("""{"decision":"allow","note":"depuis le telephone"}""", Json.write(mapOf("decision" to "allow", "note" to "depuis le telephone")))
    assertEquals("""[1,2.5,null,"x"]""", Json.write(listOf(1L, 2.5, null, "x")))
    // A Float, a Short or a Byte is a number on the wire, as an Int or a Long is.
    assertEquals("""[1.5,9,7]""", Json.write(listOf(1.5f, 9.toShort(), 7.toByte())))
    assertEquals("""{"projectId":null}""", Json.write(mapOf("projectId" to null)))
    // The e-acute is written as itself: the writer keeps UTF-8 as it is. In a raw string
    // \u00e9 stays as its six characters, which would say the writer escaped the letter.
    assertEquals("""{"prompt":"café \f\u0001"}""", Json.write(mapOf("prompt" to "caf\u00e9 " + 0x0C.toChar() + "\u0001")))
  }

  @Test
  fun aFloatThatIsNotFiniteWritesNullLikeADouble() {
    // NaN and the infinities are words of the JVM, not JSON: the Float mirrors the Double
    // and writes null, so the body stays readable by every reader of JSON.
    assertEquals("[null,null,null]", Json.write(listOf(Float.NaN, Float.POSITIVE_INFINITY, Float.NEGATIVE_INFINITY)))
    // A finite Float stays a number.
    assertEquals("-2.5", Json.write(-2.5f))
  }

  @Test
  fun whatIsWrittenReadsBack() {
    val value = mapOf("text" to "Un ete a 12 cm", "list" to listOf(1L, mapOf("a" to false)))
    assertEquals(Json.parse("""{"text":"Un ete a 12 cm","list":[1,{"a":false}]}"""), Json.parse(Json.write(value)))
  }
}
