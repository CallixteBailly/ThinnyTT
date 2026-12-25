package com.thinnytt.pocket.app.widget

import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver

/** The receiver the launcher wakes to draw and to update the widget. */
class GlanceWidgetReceiver : GlanceAppWidgetReceiver() {

  override val glanceAppWidget: GlanceAppWidget = GlanceWidget()
}
