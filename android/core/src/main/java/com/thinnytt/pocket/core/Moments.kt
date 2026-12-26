package com.thinnytt.pocket.core

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale

/**
 * The moments of the glance in words: the date on four digits and the time without
 * seconds, in the zone and the language of the device. The short date of a locale writes a
 * year on two digits (2099 reads "99"), so the date is on the medium style.
 */
object Moments {

  private val formatter = DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT)

  /** The moment in the zone and the locale asked, or null when there is no moment. */
  fun text(at: Instant?, zone: ZoneId, locale: Locale): String? {
    if (at == null) {
      return null
    }
    return formatter.withLocale(locale).format(at.atZone(zone))
  }
}
