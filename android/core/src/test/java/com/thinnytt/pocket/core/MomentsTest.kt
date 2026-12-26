package com.thinnytt.pocket.core

import java.time.Instant
import java.time.ZoneId
import java.util.Locale
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MomentsTest {

  private val firstOf2099 = Instant.parse("2099-01-01T08:00:00Z")

  @Test
  fun theYearIsWrittenOnFourDigits() {
    val english = Moments.text(firstOf2099, ZoneId.of("UTC"), Locale.US)
    val french = Moments.text(firstOf2099, ZoneId.of("UTC"), Locale.FRANCE)
    // The short style would write "1/1/99": the year of a task planned far ahead must read
    // whole. The words are compared apart from the spaces: before AM the JDK writes a space
    // that does not break, which two eyes read as any other.
    assertTrue(english!!.startsWith("Jan 1, 2099, 8:00"))
    assertTrue(english.endsWith("AM"))
    assertTrue(french!!.contains("1 janv. 2099"))
    assertTrue(french.contains("08:00"))
  }

  @Test
  fun theZoneOfTheDeviceMovesTheDay() {
    val lateInTheEvening = Instant.parse("2099-01-01T23:30:00Z")
    val auckland = Moments.text(lateInTheEvening, ZoneId.of("Pacific/Auckland"), Locale.US)
    assertTrue(auckland!!.startsWith("Jan 2, 2099, 12:30"))
  }

  @Test
  fun noMomentReadsNothing() {
    assertNull(Moments.text(null, ZoneId.of("UTC"), Locale.US))
  }
}
