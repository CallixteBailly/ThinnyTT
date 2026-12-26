package com.thinnytt.pocket.wear

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.wear.compose.material3.ColorScheme
import androidx.wear.compose.material3.MaterialTheme

/**
 * The scheme of the application of the watch, in the tones of the console of ThinnyTT
 * (`packages/ui/src/themes.css`, the theme `night`) on the black ground of a watch: one
 * signal yellow, greys of a grey blue, one red for a failure. Flat and sober: no gradient,
 * no layer of transparency.
 */
private val WatchScheme = ColorScheme(
  primary = Color(0xFFF2B705),
  primaryDim = Color(0xFFB78900),
  primaryContainer = Color(0xFF3F3208),
  onPrimary = Color(0xFF1B1D21),
  onPrimaryContainer = Color(0xFFF2D27A),
  secondary = Color(0xFFB2B6BE),
  secondaryDim = Color(0xFF84888F),
  secondaryContainer = Color(0xFF2C3A54),
  onSecondary = Color(0xFF1B1D21),
  onSecondaryContainer = Color(0xFFEEF1F7),
  tertiary = Color(0xFFB2B6BE),
  tertiaryDim = Color(0xFF84888F),
  tertiaryContainer = Color(0xFF2C3A54),
  onTertiary = Color(0xFF1B1D21),
  onTertiaryContainer = Color(0xFFEEF1F7),
  surfaceContainerLow = Color(0xFF1C2535),
  surfaceContainer = Color(0xFF212D42),
  surfaceContainerHigh = Color(0xFF2C3A54),
  onSurface = Color(0xFFEEF1F7),
  onSurfaceVariant = Color(0xFFB2B6BE),
  outline = Color(0xFF374969),
  outlineVariant = Color(0xFF2B3953),
  background = Color(0xFF000000),
  onBackground = Color(0xFFEEF1F7),
  error = Color(0xFFF06A6F),
  errorDim = Color(0xFFA24A4E),
  errorContainer = Color(0xFF3C1A1D),
  onError = Color(0xFF1B1D21),
  onErrorContainer = Color(0xFFF4A3A6),
)

/** The theme of the watch application: the scheme above, the typography of Material. */
@Composable
fun WearTheme(content: @Composable () -> Unit) {
  MaterialTheme(colorScheme = WatchScheme, content = content)
}
