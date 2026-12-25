package com.thinnytt.pocket.wear

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.wear.compose.material3.MaterialTheme

class MainActivity : ComponentActivity() {

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val state = WearState.of(this)
    setContent {
      MaterialTheme {
        // Reading state.screen inside the composition subscribes to it: the screens
        // switch without any transition animation.
        when (state.screen) {
          Screen.Loading -> {}
          Screen.Pairing -> PairingScreen(state)
          Screen.Glance -> GlanceScreen(state)
        }
      }
    }
  }
}
