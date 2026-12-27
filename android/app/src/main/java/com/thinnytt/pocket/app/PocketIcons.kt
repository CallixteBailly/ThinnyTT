package com.thinnytt.pocket.app

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathBuilder
import androidx.compose.ui.graphics.vector.path
import androidx.compose.ui.unit.dp

/**
 * The icons of the application: minimal vectors on a square of 24, a stroke of 1.8 with
 * round caps and joins, no fill, tinted by the colour of the one who draws them (the
 * default tint of `Icon`, `LocalContentColor`). One icon per line of the plan, built when a
 * screen draws it; the later plans add theirs from the same table.
 */
internal object PocketIcons {

  /** The house of the Home tab. */
  val Home: ImageVector = icon("Home") {
    moveTo(4f, 11f)
    lineTo(12f, 4f)
    lineTo(20f, 11f)
    moveTo(6f, 10f)
    lineTo(6f, 20f)
    lineTo(18f, 20f)
    lineTo(18f, 10f)
  }

  /** The lines of the Sessions tab. */
  val Sessions: ImageVector = icon("Sessions") {
    moveTo(5f, 7f)
    lineTo(19f, 7f)
    moveTo(5f, 12f)
    lineTo(19f, 12f)
    moveTo(5f, 17f)
    lineTo(14f, 17f)
  }

  /** The sheet and its tick of the Tasks tab. */
  val Tasks: ImageVector = icon("Tasks") {
    moveTo(5f, 6f)
    lineTo(19f, 6f)
    lineTo(19f, 19f)
    lineTo(5f, 19f)
    close()
    moveTo(5f, 10f)
    lineTo(19f, 10f)
    moveTo(9f, 14.5f)
    lineTo(11f, 16.5f)
    lineTo(15f, 12.5f)
  }

  /** The speech bubble of the Assistant tab. */
  val Assistant: ImageVector = icon("Assistant") {
    moveTo(5f, 6f)
    lineTo(19f, 6f)
    lineTo(19f, 16f)
    lineTo(11f, 16f)
    lineTo(7f, 20f)
    lineTo(7f, 16f)
    lineTo(5f, 16f)
    close()
  }

  /** The two sliders of the settings. */
  val Settings: ImageVector = icon("Settings") {
    moveTo(4f, 8f)
    lineTo(20f, 8f)
    moveTo(4f, 16f)
    lineTo(20f, 16f)
    moveTo(9f, 5f)
    lineTo(9f, 11f)
    moveTo(15f, 13f)
    lineTo(15f, 19f)
  }

  /** The arrow of a page that comes back. */
  val Back: ImageVector = icon("Back") {
    moveTo(14f, 6f)
    lineTo(8f, 12f)
    lineTo(14f, 18f)
  }

  /** The cross of a new order. */
  val Plus: ImageVector = icon("Plus") {
    moveTo(12f, 5f)
    lineTo(12f, 19f)
    moveTo(5f, 12f)
    lineTo(19f, 12f)
  }

  /** The paper plane of an order that leaves. */
  val Send: ImageVector = icon("Send") {
    moveTo(4f, 12f)
    lineTo(20f, 5f)
    lineTo(13f, 20f)
    lineTo(11f, 13f)
    close()
  }

  /** The square of a turn to stop. */
  val Stop: ImageVector = icon("Stop") {
    moveTo(8f, 8f)
    lineTo(16f, 8f)
    lineTo(16f, 16f)
    lineTo(8f, 16f)
    close()
  }

  /** The triangle of a session to open again. */
  val Play: ImageVector = icon("Play") {
    moveTo(9f, 6f)
    lineTo(17f, 12f)
    lineTo(9f, 18f)
    close()
  }

  /** The face of a clock with its hands, beside the timing of a task. */
  val Clock: ImageVector = icon("Clock") {
    moveTo(4f, 12f)
    arcTo(8f, 8f, 0f, true, true, 20f, 12f)
    arcTo(8f, 8f, 0f, true, true, 4f, 12f)
    moveTo(12f, 7f)
    lineTo(12f, 12f)
    lineTo(15.5f, 14f)
  }

  /** The box with its lid of a session to close. */
  val Archive: ImageVector = icon("Archive") {
    moveTo(4f, 7f)
    lineTo(20f, 7f)
    lineTo(20f, 10f)
    lineTo(4f, 10f)
    close()
    moveTo(6f, 10f)
    lineTo(6f, 18f)
    lineTo(18f, 18f)
    lineTo(18f, 10f)
  }

  /** The bin of a session to forget. */
  val Trash: ImageVector = icon("Trash") {
    moveTo(5f, 7f)
    lineTo(19f, 7f)
    moveTo(9f, 7f)
    lineTo(9f, 5f)
    lineTo(15f, 5f)
    lineTo(15f, 7f)
    moveTo(7f, 7f)
    lineTo(8f, 19f)
    lineTo(16f, 19f)
    lineTo(17f, 7f)
  }

  /** The angle of a line that unfolds. */
  val Chevron: ImageVector = icon("Chevron") {
    moveTo(6f, 9f)
    lineTo(12f, 15f)
    lineTo(18f, 9f)
  }

  /** The microphone of an order spoken: its capsule, its cradle and its base. */
  val Mic: ImageVector = icon("Mic") {
    moveTo(9.5f, 4f)
    lineTo(14.5f, 4f)
    lineTo(14.5f, 12f)
    lineTo(9.5f, 12f)
    close()
    moveTo(6f, 11f)
    lineTo(6f, 13f)
    lineTo(18f, 13f)
    lineTo(18f, 11f)
    moveTo(12f, 13f)
    lineTo(12f, 20f)
    moveTo(9f, 20f)
    lineTo(15f, 20f)
  }

  /** The loudspeaker of a reply read aloud: its cone and one wave. */
  val Speaker: ImageVector = icon("Speaker") {
    moveTo(5f, 9.5f)
    lineTo(9f, 9.5f)
    lineTo(13.5f, 5f)
    lineTo(13.5f, 19f)
    lineTo(9f, 14.5f)
    lineTo(5f, 14.5f)
    close()
    moveTo(16.5f, 9.5f)
    lineTo(18.5f, 12f)
    lineTo(16.5f, 14.5f)
  }

  /** The cross of a line that folds back. */
  val Close: ImageVector = icon("Close") {
    moveTo(6f, 6f)
    lineTo(18f, 18f)
    moveTo(18f, 6f)
    lineTo(6f, 18f)
  }

  /** One icon of the project: a square of 24, drawn in black, tinted by the one who shows it. */
  private fun icon(name: String, block: PathBuilder.() -> Unit): ImageVector {
    return ImageVector.Builder(
      name = name,
      defaultWidth = 24.dp,
      defaultHeight = 24.dp,
      viewportWidth = 24f,
      viewportHeight = 24f,
    )
      .path(
        fill = null,
        stroke = SolidColor(Color.Black),
        strokeLineWidth = 1.8f,
        strokeLineCap = StrokeCap.Round,
        strokeLineJoin = StrokeJoin.Round,
        pathBuilder = block,
      )
      .build()
  }
}
