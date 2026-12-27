package com.thinnytt.pocket.app

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import com.thinnytt.pocket.app.Screen.Pairing

class MainActivity : ComponentActivity() {

  private val state: PocketState
    get() = (application as PocketApplication).state

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    // A tap on a notification (or, later, a shortcut or the widget) may name a page: the
    // extras of the intent decide what opens.
    openFromIntent(intent)
    setContent {
      PocketTheme {
        Surface(color = MaterialTheme.colorScheme.background) {
          // The system back closes a page, then returns to the Home tab, then leaves.
          BackHandler(enabled = state.screen == Screen.Main) {
            if (state.back()) return@BackHandler
            if (state.tab != PocketTab.HOME) {
              state.selectTab(PocketTab.HOME)
            } else {
              finish()
            }
          }
          // Reading state.screen inside the composition subscribes to it: the screens
          // switch without any transition animation.
          when (state.screen) {
            Screen.Loading -> {}
            Pairing -> PairingScreen(state)
            Screen.Main -> MainScaffold(state)
          }
        }
      }
    }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    // The activity runs already (launchMode singleTop): the extras of the new intent are
    // read the same way as on create.
    openFromIntent(intent)
  }

  /** Reads `page` and `id` of the intent and opens what they name. An absent or unknown page opens nothing. */
  private fun openFromIntent(intent: Intent?) {
    state.openFromExtras(intent?.getStringExtra(EXTRA_PAGE), intent?.getStringExtra(EXTRA_ID))
  }

  override fun onResume() {
    super.onResume()
    // Back on the screen, a paired device reads the glance again and keeps its link.
    state.onResume()
  }

  override fun onPause() {
    super.onPause()
    // The activity went away: the polling stops, and the link too unless the watch keeps it.
    state.onPause()
  }
}
