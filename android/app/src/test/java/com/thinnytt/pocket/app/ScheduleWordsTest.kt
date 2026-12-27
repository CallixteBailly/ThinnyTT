package com.thinnytt.pocket.app

import com.thinnytt.pocket.core.Moments
import com.thinnytt.pocket.core.Schedule
import java.time.DayOfWeek
import java.time.Instant
import java.time.ZoneId
import java.time.format.TextStyle
import java.util.Locale
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The words of a timing of a task, in the two languages of the application, and the kind of
 * the daemon that the phone does not spell, kept as its word. A plain JVM test: the words
 * are built in Kotlin, no resource of Android is read.
 */
class ScheduleWordsTest {

  /** One task of the tests, with the timing given. */
  private fun aSchedule(kind: String, weekdays: List<Int> = emptyList()): Schedule {
    return Schedule(
      id = "<id>",
      title = "Veille du matin",
      prompt = "Releve les nouveautes du projet",
      agent = "claude",
      projectId = "<id-2>",
      enabled = true,
      timingKind = kind,
      time = "08:00",
      everyMinutes = 30,
      weekdays = weekdays,
      lastRunAt = null,
      nextRunAt = Instant.parse("2026-01-01T00:00:00Z"),
      runCount = 1,
      lastSessionId = "",
      folderMissing = false,
    )
  }

  /** The moment of the run the specimen plans, as the words of a timing write it. */
  private fun theMoment(): String {
    return Moments.text(Instant.parse("2026-01-01T00:00:00Z"), ZoneId.systemDefault(), Locale.getDefault()) ?: "-"
  }

  @Test
  fun theKindsAreSaidInEnglish() {
    assertEquals("Once, " + theMoment(), ScheduleWords.timing(aSchedule("once"), Locale.US))
    assertEquals("Every 30 min", ScheduleWords.timing(aSchedule("every"), Locale.US))
    assertEquals("Every day at 08:00", ScheduleWords.timing(aSchedule("daily"), Locale.US))
    val days = listOf(1, 5).joinToString(", ") { DayOfWeek.of(it).getDisplayName(TextStyle.FULL, Locale.US) }
    assertEquals("$days at 08:00", ScheduleWords.timing(aSchedule("weekly", weekdays = listOf(1, 5)), Locale.US))
  }

  @Test
  fun theKindsAreSaidInFrench() {
    assertEquals("Une fois, " + theMoment(), ScheduleWords.timing(aSchedule("once"), Locale.FRANCE))
    assertEquals("Toutes les 30 min", ScheduleWords.timing(aSchedule("every"), Locale.FRANCE))
    assertEquals("Tous les jours à 08:00", ScheduleWords.timing(aSchedule("daily"), Locale.FRANCE))
    val days = listOf(1, 5).joinToString(", ") { DayOfWeek.of(it).getDisplayName(TextStyle.FULL, Locale.FRANCE) }
    assertEquals("$days à 08:00", ScheduleWords.timing(aSchedule("weekly", weekdays = listOf(1, 5)), Locale.FRANCE))
  }

  @Test
  fun anotherKindKeepsTheWordOfTheDaemon() {
    assertEquals("solstices", ScheduleWords.timing(aSchedule("solstices"), Locale.US))
    assertEquals("solstices", ScheduleWords.timing(aSchedule("solstices"), Locale.FRANCE))
  }
}
