package com.thinnytt.pocket.app.widget

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.GlanceTheme
import androidx.glance.LocalSize
import androidx.glance.action.actionStartActivity
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.color.isNightMode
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
import com.thinnytt.pocket.app.MainActivity
import com.thinnytt.pocket.app.PocketState
import com.thinnytt.pocket.app.R
import com.thinnytt.pocket.app.WidgetFailure
import com.thinnytt.pocket.app.WidgetGlance
import com.thinnytt.pocket.app.glanceLanguage

/** The colours of the widget in one mode of the device. */
private class WidgetPalette(val ground: Color, val text: Color, val textMuted: Color, val failure: Color)

/**
 * The day and the night, in the tones of the console of ThinnyTT (`packages/ui/src/themes.css`,
 * the themes `light` and `night`): flat, sober, readable on the ground of either.
 */
private val DayPalette = WidgetPalette(
  ground = Color(0xFFFAF7F1),
  text = Color(0xFF22221F),
  textMuted = Color(0xFF4F4D48),
  failure = Color(0xFF860F23),
)

private val NightPalette = WidgetPalette(
  ground = Color(0xFF1C2535),
  text = Color(0xFFEEF1F7),
  textMuted = Color(0xFFB2B6BE),
  failure = Color(0xFFF4A3A6),
)

/**
 * The widget of the home screen: the counts as a title, the first session at work as a
 * line, the last result as a footer, and a tap that opens the application. It reads the
 * same store and the same client as the activity.
 */
class GlanceWidget : GlanceAppWidget() {

  override suspend fun provideGlance(context: Context, id: GlanceId) {
    val state = PocketState.of(context)
    val data = state.widgetGlance()
    val palette = if (context.isNightMode) NightPalette else DayPalette
    provideContent {
      GlanceTheme {
        WidgetSurface(context, data, palette)
      }
    }
  }

  companion object {

    /**
     * Asks the launcher to draw the widget again. The application calls it after anything
     * the widget shows may have changed: a pairing, a read, a token forgotten. Left alone,
     * the widget waits for the period of its description, thirty minutes.
     */
    suspend fun update(context: Context) {
      val widget = GlanceWidget()
      val manager = GlanceAppWidgetManager(context)
      // Every widget placed on a home screen is drawn again. None placed: nothing to ask.
      manager.getGlanceIds(GlanceWidget::class.java).forEach { id -> widget.update(context, id) }
    }
  }
}

@Composable
private fun WidgetSurface(context: Context, data: WidgetGlance, palette: WidgetPalette) {
  Column(
    modifier = GlanceModifier
      .fillMaxSize()
      .background(ColorProvider(palette.ground))
      .padding(8.dp)
      .clickable(actionStartActivity<MainActivity>()),
    horizontalAlignment = Alignment.CenterHorizontally,
    verticalAlignment = Alignment.CenterVertically,
  ) {
    when (data) {
      WidgetGlance.NotPaired -> WidgetLine(
        context.getString(R.string.widget_not_paired),
        palette.textMuted,
        13.sp,
        null,
        maxLines = 2,
      )
      is WidgetGlance.Failed -> {
        val words = when (data.failure) {
          WidgetFailure.REFUSED -> R.string.widget_refused
          WidgetFailure.UNREACHABLE -> R.string.widget_unreachable
        }
        WidgetLine(context.getString(words), palette.textMuted, 13.sp, null, maxLines = 2)
      }
      is WidgetGlance.Content -> {
        val glance = data.glance
        val language = glanceLanguage()
        // One line high (40 dp), the widget holds the counts alone; taller, the first
        // session at work and the last result follow.
        val height = LocalSize.current.height
        val countsColor = if (glance.failed > 0) palette.failure else palette.text
        WidgetLine(glance.countsText(language), countsColor, 16.sp, FontWeight.Medium, maxLines = 1)
        if (height >= 64.dp) {
          Spacer(modifier = GlanceModifier.height(4.dp))
          glance.running.firstOrNull()?.let { first ->
            WidgetLine(first.line, palette.textMuted, 13.sp, null, maxLines = 1)
          }
          WidgetLine(glance.lastStateText(language), palette.textMuted, 12.sp, null, maxLines = 1)
        }
      }
    }
  }
}

/** One line of the widget: the words, their colour, their size. */
@Composable
private fun WidgetLine(
  words: String,
  color: Color,
  size: TextUnit,
  weight: FontWeight?,
  maxLines: Int,
) {
  Text(
    text = words,
    modifier = GlanceModifier.fillMaxWidth(),
    maxLines = maxLines,
    style = TextStyle(color = ColorProvider(color), fontSize = size, fontWeight = weight),
  )
}
