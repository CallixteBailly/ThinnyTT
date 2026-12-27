package com.thinnytt.pocket.app.widget

import android.content.Context
import android.content.Intent
import android.os.SystemClock
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.GlanceTheme
import androidx.glance.LocalSize
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Column
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import com.thinnytt.pocket.app.EXTRA_ID
import com.thinnytt.pocket.app.EXTRA_PAGE
import com.thinnytt.pocket.app.MainActivity
import com.thinnytt.pocket.app.PAGE_SESSION
import com.thinnytt.pocket.app.PocketState
import com.thinnytt.pocket.app.R
import com.thinnytt.pocket.app.WidgetFailure
import com.thinnytt.pocket.app.WidgetGlance
import com.thinnytt.pocket.app.glanceLanguage
import kotlinx.coroutines.delay

/**
 * The colours of the widget, one value for the day and one for the night, in the tones of
 * the console of ThinnyTT (`packages/ui/src/themes.css`, the themes `light` and `night`):
 * flat, sober, readable on the ground of either.
 */
private object WidgetColors {
  val ground = androidx.glance.color.ColorProvider(day = Color(0xFFFAF7F1), night = Color(0xFF1C2535))
  val text = androidx.glance.color.ColorProvider(day = Color(0xFF22221F), night = Color(0xFFEEF1F7))
  val textMuted = androidx.glance.color.ColorProvider(day = Color(0xFF4F4D48), night = Color(0xFFB2B6BE))
  val failure = androidx.glance.color.ColorProvider(day = Color(0xFF860F23), night = Color(0xFFF4A3A6))
}

/**
 * The widget of the home screen: the counts as a title, the first session at work as a
 * line, the last result as a footer, and a tap that opens the application. It reads the
 * same store and the same client as the activity.
 */
class GlanceWidget : GlanceAppWidget() {

  /**
   * Two drawings: one line high (40 dp), the counts alone; from 80 dp high, the first
   * session at work and the last result follow. The launcher picks the one that fits what
   * it gave. With a single size, Glance would always compose at the smallest one declared.
   */
  override val sizeMode: SizeMode =
    SizeMode.Responsive(setOf(DpSize(180.dp, 40.dp), DpSize(180.dp, 80.dp)))

  override suspend fun provideGlance(context: Context, id: GlanceId) {
    val state = PocketState.of(context)
    val data = state.widgetGlance()
    provideContent {
      GlanceTheme {
        WidgetSurface(context, data)
      }
    }
    // Kept for the requests of the application: see [update]. Written once the drawing is
    // over, since the worker of the library lingers from that moment.
    lastDrawingEndedAt = SystemClock.elapsedRealtime()
  }

  companion object {

    /** When the last drawing ended, on the clock of the device; zero before the first. */
    @Volatile
    private var lastDrawingEndedAt = 0L

    /** How many times a request is asked again when no drawing follows it. */
    private const val ASKS = 3

    /** How long a drawing is given to begin after a request, polled ten times a second. */
    private const val ASK_WAIT_MILLIS = 5_000L
    private const val POLL_MILLIS = 100L

    /**
     * How long to wait before asking again: never less than [RETRY_WAIT_MILLIS], and until
     * a minute after the drawing before, when this process saw one. The library drops a
     * request while a worker of this widget is still alive, and one stays alive for some
     * time after any drawing, the launcher's as well as this one's: 15 to 48 seconds were
     * measured on an emulator (Glance 1.2.0).
     */
    private const val RETRY_WAIT_MILLIS = 30_000L
    private const val WORKER_LINGER_MILLIS = 60_000L

    /**
     * Asks the launcher to draw the widget again, and waits for a drawing to begin. The
     * application calls it after anything the widget shows may have changed: a pairing, a
     * read, a token forgotten. Left alone, the widget waits for the period of its
     * description, thirty minutes.
     */
    suspend fun update(context: Context) {
      val widget = GlanceWidget()
      // Every widget placed on a home screen, as the library knows them from what the
      // launcher told it. None placed: nothing to ask.
      val ids = GlanceAppWidgetManager(context).getGlanceIds(GlanceWidget::class.java)
      if (ids.isEmpty()) return
      repeat(ASKS) { _ ->
        val askedAt = SystemClock.elapsedRealtime()
        ids.forEach { id -> widget.update(context, id) }
        if (awaitDrawing(askedAt)) {
          return
        }
        // No drawing began: the library dropped the request. The next one is asked once
        // the worker of the drawing before, if this process saw one, had the time to end.
        val sinceDrawing = SystemClock.elapsedRealtime() - lastDrawingEndedAt
        delay(maxOf(RETRY_WAIT_MILLIS, WORKER_LINGER_MILLIS - sinceDrawing))
      }
    }

    /** Waits for a drawing that ended after [askedAt]; false when none ended in time. */
    private suspend fun awaitDrawing(askedAt: Long): Boolean {
      val until = askedAt + ASK_WAIT_MILLIS
      while (lastDrawingEndedAt <= askedAt && SystemClock.elapsedRealtime() < until) {
        delay(POLL_MILLIS)
      }
      return lastDrawingEndedAt > askedAt
    }
  }
}

/**
 * The intent of a tap on the widget: the page of the first session at work when the glance
 * holds one, and no extra at all (the home) when it holds none.
 */
object WidgetTarget {

  fun intent(context: Context, data: WidgetGlance): Intent {
    val intent = Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
    val running = (data as? WidgetGlance.Content)?.glance?.running?.firstOrNull()
    if (running != null) {
      intent.putExtra(EXTRA_PAGE, PAGE_SESSION)
      intent.putExtra(EXTRA_ID, running.id)
    }
    return intent
  }
}

/**
 * The surface of the widget, drawn for a read of the glance. Internal so the unit test of
 * the render (glance-appwidget-testing) draws the same composable as [provideGlance] does.
 */
@Composable
internal fun WidgetSurface(context: Context, data: WidgetGlance) {
  Column(
    modifier = GlanceModifier
      .fillMaxSize()
      .background(WidgetColors.ground)
      .padding(8.dp)
      .clickable(actionStartActivity(WidgetTarget.intent(context, data))),
    horizontalAlignment = Alignment.CenterHorizontally,
    verticalAlignment = Alignment.CenterVertically,
  ) {
    when (data) {
      WidgetGlance.NotPaired -> WidgetLine(
        context.getString(R.string.widget_not_paired),
        WidgetColors.textMuted,
        13.sp,
        null,
        maxLines = 2,
      )
      is WidgetGlance.Failed -> {
        val words = when (data.failure) {
          WidgetFailure.REFUSED -> R.string.widget_refused
          WidgetFailure.UNREACHABLE -> R.string.widget_unreachable
        }
        WidgetLine(context.getString(words), WidgetColors.textMuted, 13.sp, null, maxLines = 2)
      }
      is WidgetGlance.Content -> {
        val glance = data.glance
        val language = glanceLanguage()
        // One line high (40 dp), the widget holds the counts alone; taller, the first
        // session at work and the last result follow.
        val height = LocalSize.current.height
        val countsColor = if (glance.failed > 0) WidgetColors.failure else WidgetColors.text
        WidgetLine(glance.countsText(language), countsColor, 16.sp, FontWeight.Medium, maxLines = 1)
        if (height >= 80.dp) {
          Spacer(modifier = GlanceModifier.height(4.dp))
          glance.running.firstOrNull()?.let { first ->
            WidgetLine(first.line, WidgetColors.textMuted, 13.sp, null, maxLines = 1)
          }
          WidgetLine(glance.lastStateText(language), WidgetColors.textMuted, 12.sp, null, maxLines = 1)
        }
      }
    }
  }
}

/** One line of the widget: the words, their colour, their size. */
@Composable
private fun WidgetLine(
  words: String,
  color: ColorProvider,
  size: TextUnit,
  weight: FontWeight?,
  maxLines: Int,
) {
  Text(
    text = words,
    modifier = GlanceModifier.fillMaxWidth(),
    maxLines = maxLines,
    style = TextStyle(color = color, fontSize = size, fontWeight = weight),
  )
}
