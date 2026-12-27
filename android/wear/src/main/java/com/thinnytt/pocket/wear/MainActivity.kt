package com.thinnytt.pocket.wear

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent

class MainActivity : ComponentActivity() {

  private val state: WearState
    get() = WearState.of(this)

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    // A start by the tile may ask for a page: the word of the approvals opens the first
    // approval that waits, and anything else opens the home.
    state.openFromExtras(intent?.getStringExtra(EXTRA_PAGE))
    setContent {
      WearTheme {
        // Reading state.screen inside the composition subscribes to it: the screens
        // switch without any transition animation.
        when (state.screen) {
          Screen.Loading -> {}
          Screen.Pairing -> PairingScreen(state)
          Screen.Main -> GlanceScreen(state)
        }
      }
    }
  }

  override fun onResume() {
    super.onResume()
    // Back on the screen, a paired watch reads the glance and the sessions again, and
    // holds its link while it shows.
    state.onResume()
  }

  override fun onPause() {
    super.onPause()
    // The watch application left the front: the link and the polling stop. The watch has
    // no continuous watch: nothing lives behind its screen.
    state.onPause()
  }

  companion object {

    /** The key of the extra that asks for a page over the home. */
    const val EXTRA_PAGE = "page"

    /** The value of [EXTRA_PAGE] that opens the approvals. */
    const val PAGE_APPROVALS = "approvals"
  }
}
