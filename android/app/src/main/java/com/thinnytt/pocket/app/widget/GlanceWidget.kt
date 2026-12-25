package com.thinnytt.pocket.app.widget

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.GlanceTheme
import androidx.glance.action.actionStartActivity
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Column
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.padding
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import com.thinnytt.pocket.app.MainActivity
import com.thinnytt.pocket.app.PocketState
import com.thinnytt.pocket.app.R
import com.thinnytt.pocket.app.WidgetGlance
import com.thinnytt.pocket.app.glanceLanguage

/**
 * The widget of the home screen: the counts as a title, the first session at work as a
 * line, the last result as a footer, and a tap that opens the application. It reads the
 * same store and the same client as the activity.
 */
class GlanceWidget : GlanceAppWidget() {

  override suspend fun provideGlance(context: Context, id: GlanceId) {
    val state = PocketState.of(context)
    val data = state.widgetGlance()
    provideContent {
      GlanceTheme {
        WidgetSurface(context, data)
      }
    }
  }
}

@Composable
private fun WidgetSurface(context: Context, data: WidgetGlance) {
  Column(
    modifier = GlanceModifier
      .fillMaxSize()
      .background(GlanceTheme.colors.widgetBackground)
      .padding(8.dp)
      .clickable(actionStartActivity<MainActivity>()),
    verticalAlignment = Alignment.Top,
  ) {
    when (data) {
      WidgetGlance.NotPaired -> Text(
        text = context.getString(R.string.widget_not_paired),
        maxLines = 2,
        style = TextStyle(fontSize = 12.sp),
      )
      is WidgetGlance.Failed -> Text(
        text = data.message,
        maxLines = 2,
        style = TextStyle(fontSize = 12.sp),
      )
      is WidgetGlance.Content -> {
        val language = glanceLanguage()
        Text(
          text = data.glance.countsText(language),
          maxLines = 1,
          style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.Medium),
        )
        data.glance.running.firstOrNull()?.let { first ->
          Text(
            text = first.line,
            maxLines = 1,
            style = TextStyle(fontSize = 12.sp),
          )
        }
        Text(
          text = data.glance.lastStateText(language),
          maxLines = 1,
          style = TextStyle(fontSize = 11.sp),
        )
      }
    }
  }
}
