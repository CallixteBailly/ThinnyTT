package com.thinnytt.pocket.app

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

/**
 * The two schemes of the phone application, in the tones of the console of ThinnyTT
 * (`packages/ui/src/themes.css`, the themes `night` and `light`): grounds and surfaces of
 * a grey blue, one signal yellow, one red for a failure. Flat and sober: no gradient, no
 * layer of transparency.
 */
private val NightScheme = darkColorScheme(
  primary = Color(0xFFF2B705),
  onPrimary = Color(0xFF1B1D21),
  background = Color(0xFF181E2A),
  onBackground = Color(0xFFEEF1F7),
  surface = Color(0xFF1C2535),
  onSurface = Color(0xFFEEF1F7),
  surfaceVariant = Color(0xFF212D42),
  onSurfaceVariant = Color(0xFFB2B6BE),
  surfaceContainerHighest = Color(0xFF2C3A54),
  outline = Color(0xFF374969),
  outlineVariant = Color(0xFF2B3953),
  error = Color(0xFFF06A6F),
  onError = Color(0xFF1B1D21),
)

private val LightScheme = lightColorScheme(
  primary = Color(0xFF22221F),
  onPrimary = Color(0xFFFAF7F1),
  background = Color(0xFFF2EFE7),
  onBackground = Color(0xFF22221F),
  surface = Color(0xFFFAF7F1),
  onSurface = Color(0xFF22221F),
  surfaceVariant = Color(0xFFE4E2DB),
  onSurfaceVariant = Color(0xFF4F4D48),
  surfaceContainerHighest = Color(0xFFEDEAE2),
  outline = Color(0xFFA09E99),
  outlineVariant = Color(0xFFC0BDB7),
  error = Color(0xFF860F23),
  onError = Color(0xFFFFFFFF),
)

/** The theme of the phone application: the scheme of the system, the typography of Material. */
@Composable
fun PocketTheme(content: @Composable () -> Unit) {
  MaterialTheme(
    colorScheme = if (isSystemInDarkTheme()) NightScheme else LightScheme,
    content = content,
  )
}
