package com.thinnytt.pocket.app

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.junit4.v2.createEmptyComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ActivityScenario
import com.thinnytt.pocket.core.Glance
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test

/**
 * The shell of the application on screen: the home with the glance of the daemon and its
 * line of link, the four tabs, the settings with the back of the system and the unpairing,
 * and the opening of a device not paired. Each test builds its state on the fakes before it
 * opens the activity: `PocketState.install` puts it in the place of the one of the process,
 * so the activity reads the fakes too.
 */
class ShellTest : PhoneTest() {

  @get:Rule
  val compose: ComposeTestRule = createEmptyComposeRule()

  /** The application this test opened, closed when the test ends. */
  private var scenario: ActivityScenario<MainActivity>? = null

  @After
  fun closeScenario() {
    scenario?.close()
    scenario = null
  }

  /** The paired state on screen, with the glance of the specimen read once. */
  private fun openPairedApp() {
    transport.reply("GET", "/api/glance", 200, Specimens.glance())
    pairedState()
    scenario = ActivityScenario.launch(MainActivity::class.java)
    awaitCalls("GET", "/api/glance", 1)
    compose.settle()
  }

  @Test
  fun theHomeShowsTheGlanceOfTheDaemon() {
    openPairedApp()
    // The link opened with the activity and its socket is connecting; the daemon closes it,
    // and the link at rest is what the line of the link reads.
    link.drop()
    compose.settle()
    val counts = Glance.decode(Specimens.glance())!!.countsText(glanceLanguage())
    compose.onNodeWithText(counts).assertIsDisplayed()
    compose.onNodeWithText(context.getString(R.string.home_link_rest)).assertIsDisplayed()
  }

  @Test
  fun theFourTabsChangeTheScreen() {
    openPairedApp()
    // The bar holds the label once; the page drawn over the tabs holds it again.
    for (tab in listOf(PocketTab.SESSIONS, PocketTab.TASKS, PocketTab.ASSISTANT)) {
      compose.onNodeWithText(context.getString(tab.label)).performClick()
      compose.settle()
      compose.onAllNodesWithText(context.getString(tab.label)).assertCountEquals(2)
    }
    compose.onNodeWithText(context.getString(R.string.tab_home)).performClick()
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.glance_title)).assertIsDisplayed()
  }

  @Test
  fun thePagesComeBackByTheArrowOfTheSystem() {
    openPairedApp()
    compose.onNodeWithContentDescription(context.getString(R.string.settings_title)).performClick()
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.settings_title)).assertIsDisplayed()
    scenario!!.onActivity { activity -> activity.onBackPressedDispatcher.onBackPressed() }
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.glance_title)).assertIsDisplayed()
  }

  @Test
  fun theSettingsUnpairAndThePairingShows() {
    openPairedApp()
    compose.onNodeWithContentDescription(context.getString(R.string.settings_title)).performClick()
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.settings_unpair)).performClick()
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.settings_unpair_confirm_action)).performClick()
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.pairing_title)).assertIsDisplayed()
    runBlocking {
      assertNull(store.readActiveBase())
      assertNull(store.read(BASE))
    }
  }

  @Test
  fun aDeviceNotPairedOpensOnThePairing() {
    unpairedState()
    scenario = ActivityScenario.launch(MainActivity::class.java)
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.pairing_title)).assertIsDisplayed()
  }
}
