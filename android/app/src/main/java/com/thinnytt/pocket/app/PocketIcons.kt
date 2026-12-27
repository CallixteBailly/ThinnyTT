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
