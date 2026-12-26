package com.thinnytt.pocket.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import com.thinnytt.pocket.app.Screen.Pairing

class MainActivity : ComponentActivity() {

  private val state: PocketState
    get() = (application as PocketApplication).state

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    setContent {
      PocketTheme {
        Surface(color = MaterialTheme.colorScheme.background) {
          // Reading state.screen inside the composition subscribes to it: the screens
          // switch without any transition animation.
          when (state.screen) {
            Screen.Loading -> {}
            Pairing -> PairingScreen(state)
            Screen.Glance -> GlanceScreen(state)
          }
        }
      }
    }
  }

  override fun onResume() {
    super.onResume()
    // Back on the screen, a paired device reads the glance again.
    state.onResume()
  }
}
