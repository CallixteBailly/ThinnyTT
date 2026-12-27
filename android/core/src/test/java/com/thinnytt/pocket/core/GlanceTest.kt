package com.thinnytt.pocket.core

import java.io.File
import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assume.assumeTrue
import org.junit.Test

class GlanceTest {

  private fun fixture(): String {
    val stream = javaClass.classLoader?.getResourceAsStream("glance.json")
    check(stream != null) { "the resource glance.json is missing from the test classpath" }
    return stream.bufferedReader(Charsets.UTF_8).use { it.readText() }
  }

  /** The apple fixture, found by walking up from the working directory of the tests. */
  private fun appleFixture(): File? {
    var dir: File? = File(System.getProperty("user.dir"))
    repeat(8) {
      val current = dir ?: return null
      val candidate = File(current, "apple/ThinnyPocketCore/Tests/Fixtures/glance.json")
      if (candidate.isFile) {
        return candidate
      }
      dir = current.parentFile
    }
    return null
  }

  /** The fixture instants, as known absolute seconds since 1970 in UTC. */
  private val generatedAt = Instant.ofEpochSecond(1798194600L)
  private val firstSince = Instant.ofEpochSecond(1798193520L)
  private val secondSince = Instant.ofEpochSecond(1798194030L)
  private val lastAt = Instant.ofEpochSecond(1798192680L)
  private val nextRunAt = Instant.ofEpochSecond(1798272000L)

  @Test
  fun theFixtureDecodesWhole() {
    val glance = Glance.decode(fixture())
    checkNotNull(glance) { "the fixture must decode" }
    assertEquals(2, glance.running.size)
    val first = glance.running[0]
    assertEquals("sess_a1", first.id)
    assertEquals("Refactor the voice pipeline", first.title)
    assertEquals("claude", first.agent)
    assertEquals("ThinnyTT", first.projectName)
    assertEquals(firstSince, first.since)
    assertEquals(secondSince, glance.running[1].since)
    assertEquals(1, glance.waiting)
    assertEquals(1, glance.failed)
    val last = checkNotNull(glance.last) { "the fixture holds a last result" }
    assertEquals("sess_c3", last.id)
    assertEquals("Update the themes", last.title)
    assertEquals("thinny", last.agent)
    assertEquals("completed", last.state)
    assertEquals(lastAt, last.at)
    val nextRun = checkNotNull(glance.nextRun) { "the fixture holds a next run" }
    assertEquals("sched_d4", nextRun.id)
    assertEquals("Morning digest", nextRun.title)
    assertEquals(nextRunAt, nextRun.at)
    assertEquals(generatedAt, glance.generatedAt)
  }

  @Test
  fun theCopyOfTheFixtureMatchesTheAppleOne() {
    val apple = appleFixture()
    assumeTrue("the apple fixture is not reachable from this checkout", apple != null)
    val appleBytes = apple!!.readBytes()
    val copy = javaClass.classLoader?.getResourceAsStream("glance.json")
      ?.use { it.readBytes() }
    checkNotNull(copy) { "the resource glance.json is missing from the test classpath" }
    assertEquals("the copy of the fixture must not drift from the apple one", 
      appleBytes.decodeToString(), copy.decodeToString())
  }

  @Test
  fun aMissingFieldReadsItsFallback() {
    val glance = checkNotNull(Glance.decode("{}")) { "an empty object still decodes" }
    assertEquals(0, glance.running.size)
    assertEquals(0, glance.waiting)
    assertEquals(0, glance.failed)
    assertNull(glance.last)
    assertNull(glance.nextRun)
    assertNull(glance.generatedAt)
  }

  @Test
  fun aShortEntryStillDecodes() {
    val glance = checkNotNull(
      Glance.decode("""{"generatedAt": "2026-12-25T10:30:00Z", "running": [{"id": "s1", "title": "One", "agent": "marc"}]}""")
    ) { "an answer with a short entry decodes" }
    assertEquals(1, glance.running.size)
    val session = glance.running[0]
    assertEquals("marc", session.agent)
    assertEquals("", session.projectName)
    assertNull(session.since)
    assertEquals(generatedAt, glance.generatedAt)
  }

  @Test
  fun theParserReadsPlainAndFractionalMomentsAndRefusesJunk() {
    assertEquals(generatedAt, Glance.parseISO8601("2026-12-25T10:30:00Z"))
    assertEquals(generatedAt, Glance.parseISO8601("2026-12-25T10:30:00.000Z"))
    assertNull(Glance.parseISO8601("not a date"))
    assertNull(Glance.parseISO8601("2026-13-45T10:30:00Z"))
  }

  @Test
  fun countsAsStringsAndNullsReadLeniently() {
    val glance = checkNotNull(
      Glance.decode("""{"waiting": "3", "failed": "not a number", "last": null, "nextRun": null}""")
    ) { "an answer with string counts decodes" }
    assertEquals(3, glance.waiting)
    assertEquals(0, glance.failed)
    assertNull(glance.last)
    assertNull(glance.nextRun)
  }

  @Test
  fun aBodyThatIsNotAnObjectDoesNotDecode() {
    assertNull(Glance.decode("not json at all"))
    assertNull(Glance.decode("[1, 2, 3]"))
  }

  @Test
  fun theLineOfASessionNamesTheProject() {
    val session = GlanceSession("s", "Build the app", "claude", "ThinnyTT", null)
    assertEquals("Build the app - ThinnyTT", session.line)
    val bare = GlanceSession("s", "Build the app", "claude", "", null)
    assertEquals("Build the app", bare.line)
  }

  @Test
  fun theCountsTextLeavesTheZeroCountsOut() {
    val idle = Glance(null, emptyList(), 0, 0, null, null)
    assertEquals("Idle", idle.countsText(GlanceLanguage.ENGLISH))
    assertEquals("Au repos", idle.countsText(GlanceLanguage.FRENCH))
    val busy = Glance(
      null,
      listOf(
        GlanceSession("a", "A", "claude", "P", null),
        GlanceSession("b", "B", "claude", "P", null)
      ),
      1,
      2,
      null,
      null,
    )
    assertEquals("2 running, 1 waiting, 2 failed", busy.countsText(GlanceLanguage.ENGLISH))
    assertEquals("2 en cours, 1 en attente, 2 échecs", busy.countsText(GlanceLanguage.FRENCH))
    val one = Glance(null, listOf(GlanceSession("a", "A", "claude", "", null)), 0, 1, null, null)
    assertEquals("1 running, 1 failed", one.countsText(GlanceLanguage.ENGLISH))
  }

  @Test
  fun theLastStateTextSpeaksTheStatesAndKeepsAnUnknownOne() {
    val none = Glance(null, emptyList(), 0, 0, null, null)
    assertEquals("No result", none.lastStateText(GlanceLanguage.ENGLISH))
    assertEquals("Aucun résultat", none.lastStateText(GlanceLanguage.FRENCH))
    val completed = Glance(null, emptyList(), 0, 0, GlanceLastResult("l", "T", "claude", "completed", null), null)
    assertEquals("Completed", completed.lastStateText(GlanceLanguage.ENGLISH))
    assertEquals("Terminé", completed.lastStateText(GlanceLanguage.FRENCH))
    val failed = Glance(null, emptyList(), 0, 0, GlanceLastResult("l", "T", "claude", "error", null), null)
    assertEquals("Failed", failed.lastStateText(GlanceLanguage.ENGLISH))
    assertEquals("Échec", failed.lastStateText(GlanceLanguage.FRENCH))
    val odd = Glance(null, emptyList(), 0, 0, GlanceLastResult("l", "T", "claude", "stopped", null), null)
    assertEquals("stopped", odd.lastStateText(GlanceLanguage.ENGLISH))
  }

  @Test
  fun theReaderReadsNumbersAndFlagsLeniently() {
    val reader = GlanceReader(mapOf("cost" to 0.25, "turns" to 3L, "free" to "0", "ms" to 1200.0, "on" to true, "off" to "false", "nothing" to null, "days" to listOf(1L, 3L), "name" to "Jardin"))
    assertEquals(0.25, reader.decimal("cost"), 0.0)
    assertEquals(3L, reader.whole("turns"))
    assertEquals(0.0, reader.decimal("free"), 0.0)
    assertEquals(1200L, reader.whole("ms"))
    assertEquals(true, reader.flag("on"))
    assertEquals(false, reader.flag("off"))
    assertEquals(false, reader.flag("nothing"))
    assertEquals(0L, reader.whole("missing"))
    assertEquals(listOf(1L, 3L), reader.anyList("days"))
    assertEquals(emptyList<String>(), reader.strings("days"))
    assertEquals("Jardin", reader.text("name"))
    assertEquals(null, reader.text("missing"))
  }
}
