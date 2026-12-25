package com.thinnytt.pocket.wear

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent

class MainActivity : ComponentActivity() {

  private val state: WearState
    get() = WearState.of(this)

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    setContent {
      WearTheme {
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

  override fun onResume() {
    super.onResume()
    // Back on the screen, a paired watch reads the glance again.
    state.onResume()
  }
}
