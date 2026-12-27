package com.thinnytt.pocket.app

import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.junit4.v2.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.thinnytt.pocket.core.PairingLink
import java.io.File
import org.junit.FixMethodOrder
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.MethodSorters

/**
 * The walk of the telephone for the captures of the rehearsal: the home, the sessions, the
 * session, the new order, the tasks, the task, the assistant, the settings. Each screen is
 * saved as a PNG under the external files of the application, where the script of the
 * rehearsal pulls it from. It pairs by the link first, with a fresh code.
 */
@FixMethodOrder(MethodSorters.NAME_ASCENDING)
@RunWith(AndroidJUnit4::class)
class CaptureTest {

  @get:Rule
  val rule: ComposeTestRule = createEmptyComposeRule()

  /** The scenario of the launch at work: the launch before is closed, so each launch builds
   * a new window (a window the rule sees; a window kept across the tests goes dim to it). */
  private var scenario: ActivityScenario<MainActivity>? = null

  /** A text stands on the screen of the application. The registry of the rule may answer
   * nothing while a window of the launch before is replaced: the race is held like the
   * journey test holds it, and the wait of the caller retries. */
  private fun exists(text: String): Boolean =
    runCatching { Rehearsal.exists(rule, text) }.getOrDefault(false)

  /** Waits with the helper of the rehearsal. */
  private fun until(what: String, condition: () -> Boolean) {
    Rehearsal.until(what = what, condition = condition)
  }

  /** Saves the screen under the external files of the application, in the folder the script pulls. */
  private fun capture(name: String) {
    val folder = File(Rehearsal.targetContext.getExternalFilesDir(null), "captures")
    folder.mkdirs()
    val file = File(folder, name)
    // The tree of the rule and the pixels of the display move at different rhythms: the
    // state can hold the texts whole while the frame that draws them has not been
    // presented yet, so the capture gives the renderer a beat before it reads the screen.
    SystemClock.sleep(500)
    Rehearsal.device.takeScreenshot(file)
    // The PNG travels to the host at once: the gradle run that holds the tests uninstalls
    // the applications at its end and the uninstall takes the files with it.
    Rehearsal.postCapture(file)
    // The next capture must not begin before the system wrote this one.
    SystemClock.sleep(300)
  }

  @Test
  fun capturesTheJourney() {
    // Pair by the link, from a fresh application: the run cleared it, and no journey ran yet
    // (the class runs first of the three, by its name).
    scenario?.close()
    scenario = ActivityScenario.launch(MainActivity::class.java)
    // Before the pairing, the application not paired: its first screen is the page of
    // pairing. It is captured twice, once as the home of the application not paired (what
    // the launcher opens on a fresh install), once as the page of pairing opened by the
    // tap on the field of the address, with the keyboard of the emulator risen beside it.
    until("the pairing of the fresh application") { exists(Rehearsal.str(R.string.pairing_title)) }
    capture("00-home-unpaired.png")
    runCatching {
      rule.onNodeWithText(Rehearsal.str(R.string.pairing_address_label)).performClick()
    }
    SystemClock.sleep(800)
    capture("00-pairing.png")
    // The first back folds the keyboard; if it closed the activity instead (no keyboard
    // had risen), the launch is asked again: the pairing by link below starts from its
    // own launch of the activity.
    Rehearsal.device.pressBack()
    SystemClock.sleep(400)
    if (!exists(Rehearsal.str(R.string.pairing_title))) {
      scenario?.close()
      scenario = ActivityScenario.launch(MainActivity::class.java)
      until("the pairing back after the keyboard") { exists(Rehearsal.str(R.string.pairing_title)) }
    }
    if (!exists(Rehearsal.str(R.string.glance_title))) {
      val link = PairingLink.build(RehearsalArgs.pairBase, Rehearsal.freshCode(), "Emulateur")
      checkNotNull(link) { "the rehearsal could not build a link of pairing" }
      val intent = Intent(Intent.ACTION_VIEW, Uri.parse(link)).setPackage(TARGET_PACKAGE)
          scenario?.close()
    scenario = ActivityScenario.launch<MainActivity>(intent)
    }
    until("the home after the pairing by link") { exists(Rehearsal.str(R.string.glance_title)) }
    until("the counts of the glance on the home") { exists(Rehearsal.countsText()) }
    capture("01-home.png")

    // The sessions.
    rule.onNodeWithText(Rehearsal.str(R.string.tab_sessions)).performClick()
    until("the sessions list") { exists("Surveillance du jardin") }
    capture("02-sessions.png")

    // One session, the completed seed with its transcript of every kind.
    if (exists(Rehearsal.str(R.string.sessions_show_closed))) {
      rule.onNodeWithText(Rehearsal.str(R.string.sessions_show_closed)).performClick()
    }
    until("the completed seed in the list") { exists("Tour de l'atelier") }
    rule.onNodeWithText("Tour de l'atelier").performClick()
    until("the transcript of the session") { exists("Le relevé du jardin est là.") }
    // The capture is for the README: it shows the transcript whole, not the placeholder
    // that stands while the detail of the session is on its way.
    until("the placeholder of the transcript gone") { !exists(Rehearsal.str(R.string.session_no_messages)) }
    capture("03-session.png")
    rule.onNodeWithContentDescription(Rehearsal.str(R.string.page_back)).performClick()
    until("back on the sessions") {
      exists(Rehearsal.str(R.string.sessions_show_closed)) || exists(Rehearsal.str(R.string.sessions_hide_closed))
    }

    // The new order, over the sessions tab. The field holds the first project of the
    // daemon: the menu opens, the garden is chosen, then the capture.
    rule.onNodeWithContentDescription(Rehearsal.str(R.string.sessions_new_order)).performClick()
    until("the page of the new order") { exists(Rehearsal.str(R.string.new_order_title)) }
    rule.onNodeWithText("Atelier").performClick()
    until("the menu of the projects open") { exists("Jardin") }
    rule.onNodeWithText("Jardin").performClick()
    until("the garden chosen in the field") { !exists("Atelier") }
    capture("04-new-order.png")
    rule.onNodeWithContentDescription(Rehearsal.str(R.string.page_back)).performClick()
    until("back on the sessions") {
      exists(Rehearsal.str(R.string.sessions_show_closed)) || exists(Rehearsal.str(R.string.sessions_hide_closed))
    }

    // The tasks.
    rule.onNodeWithText(Rehearsal.str(R.string.tab_tasks)).performClick()
    until("the tasks list") { exists("Veille du matin") }
    capture("05-tasks.png")

    // One task, with its facts and its runs.
    rule.onNodeWithText("Veille du matin").performClick()
    until("the page of the task") { exists(Rehearsal.str(R.string.action_run_now)) }
    capture("06-task.png")
    rule.onNodeWithContentDescription(Rehearsal.str(R.string.page_back)).performClick()

    // The assistant.
    rule.onNodeWithText(Rehearsal.str(R.string.tab_assistant)).performClick()
    rule.onNodeWithText(Rehearsal.str(R.string.assistant_hint)).performTextInput("Quelle heure est-il")
    rule.onNodeWithText(Rehearsal.str(R.string.action_send)).performClick()
    until("the reply of the rehearsal") { exists("Voici la réponse de la répétition") }
    capture("07-assistant.png")

    // The settings.
    rule.onNodeWithText(Rehearsal.str(R.string.tab_home)).performClick()
    rule.onNodeWithContentDescription(Rehearsal.str(R.string.settings_title)).performClick()
    until("the settings page") { exists(Rehearsal.str(R.string.settings_unpair)) }
    capture("08-settings.png")
  }
}
