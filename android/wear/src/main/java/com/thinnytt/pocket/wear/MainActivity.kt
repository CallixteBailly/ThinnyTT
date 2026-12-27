package com.thinnytt.pocket.wear

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.compose.setContent
import androidx.wear.compose.material3.SwipeToDismissBox

class MainActivity : ComponentActivity() {

  private val state: WearState
    get() = WearState.of(this)

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    // A start by the tile may ask for a page: the word of the approvals opens the first
    // approval that waits, once the state knows what waits (see WearState.openFromExtras).
    state.openFromExtras(intent?.getStringExtra(EXTRA_PAGE))
    // The button of the system comes back one page over the home, and closes the
    // application from the home.
    onBackPressedDispatcher.addCallback(
      this,
      object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
          if (!state.back()) {
            finish()
          }
        }
      },
    )
    setContent {
      WearTheme {
        // Reading state.screen and the top of the stack inside the composition subscribes
        // to them: the screens switch without any transition animation.
        when (state.screen) {
          Screen.Loading -> {}
          Screen.Pairing -> PairingScreen(state)
          Screen.Main -> {
            val page = state.top
            if (page == null) {
              WearHomeScreen(state)
            } else {
              // A page opens whole over the home, and comes back by a swipe from the left
              // edge, or by the button of the system.
              SwipeToDismissBox(onDismissed = { state.back() }) { _ ->
                when (page) {
                  is WearPage.ApprovalPage -> WearApprovalScreen(state, page.approvalId)
                  is WearPage.SessionPage -> WearSessionScreen(state, page.id)
                }
              }
            }
          }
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
