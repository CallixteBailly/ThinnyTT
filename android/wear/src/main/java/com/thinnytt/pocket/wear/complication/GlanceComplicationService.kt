package com.thinnytt.pocket.wear.complication

import android.app.PendingIntent
import android.content.Intent
import androidx.wear.watchface.complications.data.ComplicationData
import androidx.wear.watchface.complications.data.ComplicationType
import androidx.wear.watchface.complications.data.PlainComplicationText
import androidx.wear.watchface.complications.data.ShortTextComplicationData
import androidx.wear.watchface.complications.datasource.ComplicationRequest
import androidx.wear.watchface.complications.datasource.SuspendingComplicationDataSourceService
import com.thinnytt.pocket.wear.GlanceRead
import com.thinnytt.pocket.wear.MainActivity
import com.thinnytt.pocket.wear.R
import com.thinnytt.pocket.wear.WearState
import com.thinnytt.pocket.wear.glanceLanguage

/**
 * The complication of the watch face: the counts of the glance as a short text, and a tap
 * that opens the application. When the watch holds no token, the complication says so in
 * words and the tap still opens the application to pair.
 */
class GlanceComplicationService : SuspendingComplicationDataSourceService() {

  override suspend fun onComplicationRequest(request: ComplicationRequest): ComplicationData? {
    val read = WearState.of(applicationContext).readForSurfaces()
    return shortText(textOf(read), withTap = true)
  }

  override fun getPreviewData(type: ComplicationType): ComplicationData? {
    return shortText(getString(R.string.complication_preview), withTap = false)
  }

  /** The words of the complication: the counts, or the words of the problem. */
  private fun textOf(read: GlanceRead): String {
    return when (read) {
      GlanceRead.NotPaired -> getString(R.string.complication_not_paired)
      GlanceRead.Unreachable -> getString(R.string.complication_unreachable)
      GlanceRead.Refused -> getString(R.string.complication_not_paired)
      is GlanceRead.Content -> read.glance.countsText(glanceLanguage())
    }
  }

  /** One short text with the words asked, and the application as tap action when live. */
  private fun shortText(text: String, withTap: Boolean): ShortTextComplicationData {
    val builder = ShortTextComplicationData.Builder(
      text = PlainComplicationText.Builder(text).build(),
      contentDescription = PlainComplicationText.Builder(text).build(),
    )
    if (withTap) {
      val intent = Intent(this, MainActivity::class.java)
      val pendingIntent = PendingIntent.getActivity(
        this,
        0,
        intent,
        PendingIntent.FLAG_IMMUTABLE,
      )
      builder.setTapAction(pendingIntent)
    }
    return builder.build()
  }
}
