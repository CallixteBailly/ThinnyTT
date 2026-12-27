package com.thinnytt.pocket.app

import com.thinnytt.pocket.core.Moments
import com.thinnytt.pocket.core.Schedule
import java.time.DayOfWeek
import java.time.ZoneId
import java.time.format.TextStyle
import java.util.Locale

/**
 * The words of a timing of a task, built in Kotlin so the plain JVM tests read the same
 * words as the screens: the names of the days come from `java.time.DayOfWeek` in the locale
 * given, the moments from [Moments] in the zone and the language of the device. The kinds
 * are the four the daemon spells; another kind keeps its own word.
 */
internal object ScheduleWords {

  /** The timing of a task, in the language of the locale given. */
  fun timing(schedule: Schedule, locale: Locale): String {
    val french = locale.language == "fr"
    return when (schedule.timingKind) {
      "once" -> if (french) "Une fois, ${moment(schedule.nextRunAt)}" else "Once, ${moment(schedule.nextRunAt)}"
      "every" -> if (french) {
        "Toutes les ${schedule.everyMinutes} min"
      } else {
        "Every ${schedule.everyMinutes} min"
      }
      "daily" -> if (french) "Tous les jours à ${schedule.time}" else "Every day at ${schedule.time}"
      "weekly" -> {
        val days = schedule.weekdays
          .sorted()
          .map { DayOfWeek.of(it).getDisplayName(TextStyle.FULL, locale) }
          .joinToString(", ")
        if (french) "$days à ${schedule.time}" else "$days at ${schedule.time}"
      }
      // A kind the phone does not spell: the word of the daemon stands for it.
      else -> schedule.timingKind
    }
  }

  /**
   * The words of a timing in the language of the device, read outside the observation of
   * the composition: the screens call this one, so the locale of the device is never read
   * in a composable.
   */
  internal fun timingWords(schedule: Schedule): String {
    return timing(schedule, Locale.getDefault())
  }

  /** The moment of a date in the zone and the language of the device. Null reads a dash. */
  internal fun moment(at: java.time.Instant?): String {
    return Moments.text(at, ZoneId.systemDefault(), Locale.getDefault()) ?: "-"
  }
}
