package com.thinnytt.pocket.wear

import android.os.SystemClock
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.junit4.v2.createEmptyComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeRight
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.UiDevice
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import org.json.JSONArray
import org.json.JSONObject
import org.junit.FixMethodOrder
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.MethodSorters

/** The package the tests of the watch drive. */
internal const val WEAR_PACKAGE: String = "com.thinnytt.pocket.wear"

/**
 * The pieces the instrumented tests of the watch share: the words in the language of the
 * emulator, the calls the test makes on the first ear of the daemon of rehearsal with its
 * token, the door of failure, the pairing typed by hand (the watch carries no link), and
 * the waits. The screens are read through the rule of Compose (its queries also drive the
 * frames of the application, so the screens move when the state moves); UiDevice is kept
 * for the captures and the presses of the keys. It lives beside the journey, in the test
 * sources alone.
 */
internal object WearRehearsal {

  /** The device, for the presses of the keys and the captures. */
  val device: UiDevice = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())

  /** The context of the application under test (its resources). */
  val targetContext = InstrumentationRegistry.getInstrumentation().targetContext

  /** One string of the watch, in the language of the emulator. */
  fun str(id: Int): String = targetContext.getString(id)

  /** One string of the watch with arguments, in the language of the emulator. */
  fun str(id: Int, vararg args: Any): String = targetContext.getString(id, *args)

  /** Waits for a condition of the device or of the daemon, 200 ms at a time. */
  fun until(timeoutMs: Long = 20_000, what: String, condition: () -> Boolean) {
    val start = SystemClock.elapsedRealtime()
    while (!condition()) {
      if (SystemClock.elapsedRealtime() - start > timeoutMs) {
        throw AssertionError("the rehearsal did not reach: $what")
      }
      SystemClock.sleep(200)
    }
  }

  /** One call on the first ear (or on the door of failure), with its body back. */
  private fun http(method: String, url: String, token: String? = null, body: String? = null): String {
    val connection = (URL(url).openConnection() as HttpURLConnection).apply {
      requestMethod = method
      connectTimeout = 8_000
      readTimeout = 20_000
      token?.let { setRequestProperty("Authorization", "Bearer $it") }
      if (body != null) {
        doOutput = true
        setRequestProperty("Content-Type", "application/json; charset=utf-8")
      }
    }
    if (body != null) {
      connection.outputStream.use { out -> out.write(body.toByteArray(Charsets.UTF_8)) }
    }
    val status = connection.responseCode
    val text = (if (status in 200..299) connection.inputStream else connection.errorStream)
      ?.bufferedReader()?.use { reader -> reader.readText() } ?: ""
    connection.disconnect()
    if (status !in 200..299) {
      throw IOException("$method $url answered $status: ${text.take(200)}")
    }
    return text
  }

  /** Asks the first ear for a fresh code of pairing. */
  fun freshCode(): String {
    val body = http("POST", "${RehearsalArgs.mainBase}/api/remote", token = RehearsalArgs.daemonToken)
    return JSONObject(body).getJSONObject("remote").getJSONObject("pairing").getString("code")
  }

  /** The identifier of the session of the daemon that carries this title, or null. */
  fun sessionIdByTitle(title: String): String? {
    val body = http("GET", "${RehearsalArgs.mainBase}/api/sessions", token = RehearsalArgs.daemonToken)
    for (one in JSONObject(body).getJSONArray("sessions").objectIterable()) {
      if (one.optString("title") == title) return one.optString("id")
    }
    return null
  }

  /** The status of one session of the daemon. */
  fun sessionStatus(id: String): String {
    val body = http("GET", "${RehearsalArgs.mainBase}/api/sessions/${encoded(id)}", token = RehearsalArgs.daemonToken)
    return JSONObject(body).getJSONObject("session").getString("status")
  }

  /** Sends one order to a session of the daemon, so the scenario asks an approval. */
  fun sendMessage(sessionId: String, prompt: String) {
    http(
      "POST",
      "${RehearsalArgs.mainBase}/api/sessions/${encoded(sessionId)}/messages",
      token = RehearsalArgs.daemonToken,
      body = JSONObject().put("prompt", prompt).toString(),
    )
  }

  /** Revokes every paired device on the daemon, through the first ear. */
  fun revokeEveryDevice() {
    val response = http("GET", "${RehearsalArgs.mainBase}/api/remote", token = RehearsalArgs.daemonToken)
    for (one in JSONObject(response).getJSONObject("remote").getJSONArray("devices").objectIterable()) {
      http("DELETE", "${RehearsalArgs.mainBase}/api/remote/devices/${one.optString("id")}", token = RehearsalArgs.daemonToken)
    }
  }

  /**
   * The door of failure of the rehearsal: on, the ear answers 500 to the answers of an
   * approval. The words of the reason must stay the ones [RehearsalArgs.FAILURE_REASON] carries.
   */
  fun setFail(on: Boolean) {
    val body = http(
      "POST",
      "${RehearsalArgs.CONTROL_BASE}/fail500",
      body = JSONObject().put("on", on).toString(),
    )
    if (JSONObject(body).optBoolean("failing") != on) {
      throw AssertionError("the door of failure did not follow: $body")
    }
  }

  /** Saves a capture of the screen under the external files of the watch. */
  fun capture(rule: ComposeTestRule, name: String) {
    // The frames are driven once, so the capture shows the screen as the state holds it.
    rule.waitForIdle()
    val folder = File(targetContext.getExternalFilesDir(null), "captures")
    folder.mkdirs()
    device.takeScreenshot(File(folder, name))
    SystemClock.sleep(300)
  }

  /** Whether the text asked lies whole inside the screen of the watch (a round display clips). */
  fun liesInsideScreen(rule: ComposeTestRule, label: String): Boolean {
    rule.waitForIdle()
    val bounds = rule.onNodeWithText(label).fetchSemanticsNode().boundsInRoot
    val root = rule.onRoot().fetchSemanticsNode().boundsInRoot
    return bounds.left >= root.left && bounds.top >= root.top &&
      bounds.right <= root.right && bounds.bottom <= root.bottom
  }

  private fun encoded(value: String): String = URLEncoder.encode(value, "UTF-8").replace("+", "%20")

  private fun JSONArray.objectIterable(): Sequence<JSONObject> =
    (0 until length()).asSequence().map { one -> getJSONObject(one) }
}

/**
 * The journey of the watch against the daemon of rehearsal. The order of JUnit is the one
 * of the names (NAME_ASCENDING), so every step stands on its own feet: each one pairs when
 * the watch is not paired, and reads what it needs from the daemon instead of from the
 * steps before.
 */
@FixMethodOrder(MethodSorters.NAME_ASCENDING)
@RunWith(AndroidJUnit4::class)
class WearJourneyTest {

  @get:Rule
  val rule: ComposeTestRule = createEmptyComposeRule()

  /** The scenario of the launch at work: the launch before is closed, so each launch builds
   * a new window (a window the rule sees; a window kept across the tests goes dim to it). */
  private var scenario: ActivityScenario<MainActivity>? = null

  /** A text stands on the screen of the watch. */
  private fun exists(text: String): Boolean {
    return rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()
  }

  /** Waits with the helper of the rehearsal. */
  private fun until(what: String, condition: () -> Boolean) {
    WearRehearsal.until(what = what, condition = condition)
  }

  /** Launches the watch application and lands on its home or on its pairing. A page left
   * open by the test before stands over them: the system back closes it. */
  private fun launchApp() {
        scenario?.close()
    scenario = ActivityScenario.launch(MainActivity::class.java)
    until("a screen of the watch") {
      exists(WearRehearsal.str(R.string.pairing_title)) || existsHome() ||
        exists(WearRehearsal.str(R.string.wear_stop))
    }
    var backs = 0
    while (!existsHome() && !exists(WearRehearsal.str(R.string.pairing_title))) {
      backs += 1
      check(backs <= 4) { "the watch never came back to its home or its pairing" }
      WearRehearsal.device.pressBack()
      SystemClock.sleep(600)
    }
  }

  /** The home is drawn: a session of the seeds, or the muted line of an empty list. */
  private fun existsHome(): Boolean {
    return exists("Surveillance du jardin") ||
      exists("Releve a valider") ||
      exists("Tour de l'atelier") ||
      exists(WearRehearsal.str(R.string.wear_no_sessions))
  }

  /**
   * Lands on a screen where the watch is paired. The watch carries no link of pairing: the
   * parts are typed into the three fields of its pairing screen, and the button pairs it.
   */
  private fun ensurePaired() {
    launchApp()
    if (!existsHome()) {
      pairByTyping()
    }
  }

  /** Types the address, a fresh code and a name into the pairing, and pairs the watch. */
  private fun pairByTyping() {
    val code = WearRehearsal.freshCode()
    // The fields are the three editable ones of the screen, in the order of the screen.
    val fields = rule.onAllNodes(androidx.compose.ui.test.hasSetTextAction())
    check(fields.fetchSemanticsNodes().size >= 3) { "the pairing screen does not show its three fields" }
    fields[0].performTextInput("http://127.0.0.1:47423")
    fields[1].performTextInput(code)
    fields[2].performTextInput("Emulateur")
    until("the button of pairing on the screen") {
      exists(WearRehearsal.str(R.string.pairing_connect))
    }
    rule.onNodeWithText(WearRehearsal.str(R.string.pairing_connect)).performClick()
    until("the home after the pairing") { existsHome() }
    until("a session of the seeds in the list") {
      exists("Surveillance du jardin") || exists("Tour de l'atelier")
    }
  }

  /** Opens the page of the session that carries this title. */
  private fun openSession(title: String) {
    until("the row of the session $title on the home") { exists(title) }
    rule.onNodeWithText(title).performClick()
    until("the page of the session $title") { exists(title) }
  }

  /** The home lists the approval that waits, then the sessions; a tap on it allows it. */
  @Test
  fun allowsTheApprovalFromTheWrist() {
    ensurePaired()
    val approvalRow = WearRehearsal.str(R.string.wear_approval_item, "Bash", "Releve a valider")
    // The approval of the seed session stands first in the list of the home, before the
    // sessions.
    until("the row of the approval on the home") { exists(approvalRow) }
    until("a session of the seeds in the list") { exists("Surveillance du jardin") }
    val everyNode = rule.onAllNodes(androidx.compose.ui.test.SemanticsMatcher("any node") { true })
      .fetchSemanticsNodes()
    val approvalIndex = everyNode.indexOfFirst { node ->
      node.config[androidx.compose.ui.semantics.SemanticsProperties.Text]
        ?.any { it.text == approvalRow } == true
    }
    val sessionIndex = everyNode.indexOfFirst { node ->
      node.config[androidx.compose.ui.semantics.SemanticsProperties.Text]
        ?.any { it.text == "Surveillance du jardin" } == true
    }
    check(approvalIndex in 0 until sessionIndex) {
      "the approval stands at $approvalIndex and the session at $sessionIndex on the home"
    }
    // The page of the approval: its two answers are there, whole inside the round screen.
    rule.onNodeWithText(approvalRow).performClick()
    until("the page of the approval") { exists(WearRehearsal.str(R.string.wear_approval_allow)) }
    check(WearRehearsal.liesInsideScreen(rule, WearRehearsal.str(R.string.wear_approval_allow))) {
      "the Allow button is clipped by the round screen"
    }
    check(WearRehearsal.liesInsideScreen(rule, WearRehearsal.str(R.string.wear_approval_deny))) {
      "the Deny button is clipped by the round screen"
    }
    // The answer of the wrist: the approval is allowed, and the home comes back without it.
    rule.onNodeWithText(WearRehearsal.str(R.string.wear_approval_allow)).performClick()
    until("the home back after the answer") {
      !exists(WearRehearsal.str(R.string.wear_approval_allow)) && existsHome()
    }
    until("the row of the approval gone from the home") { !exists(approvalRow) }
  }

  /** A capture of each screen under the external files of the watch. */
  @Test
  fun capturesTheScreens() {
    ensurePaired()
    WearRehearsal.capture(rule, "01-home.png")
    // The page of a session, with its transcript.
    openSession("Tour de l'atelier")
    until("the messages of the session") { exists("Le releve du jardin est la.") }
    WearRehearsal.capture(rule, "02-session.png")
    WearRehearsal.device.pressBack()
    until("the home back") { existsHome() }
    // The page of an approval: the test asks the daemon for one first.
    val completed = WearRehearsal.sessionIdByTitle("Tour de l'atelier") ?: throw AssertionError("no completed seed")
    WearRehearsal.sendMessage(completed, "attends ma decision")
    val approvalRow = WearRehearsal.str(R.string.wear_approval_item, "Bash", "Tour de l'atelier")
    until("the row of the new approval on the home") { exists(approvalRow) }
    rule.onNodeWithText(approvalRow).performClick()
    until("the page of the approval") { exists(WearRehearsal.str(R.string.wear_approval_allow)) }
    WearRehearsal.capture(rule, "03-approval.png")
    // Denied here, the approval is settled and the session is clean for the tests after.
    rule.onNodeWithText(WearRehearsal.str(R.string.wear_approval_deny)).performClick()
    until("the home back after the denial") { existsHome() }
  }

  /** An approval answered while the daemon answers 500: the words, and the buttons whole. */
  @Test
  fun failsFromTheWrist() {
    ensurePaired()
    val completed = WearRehearsal.sessionIdByTitle("Tour de l'atelier") ?: throw AssertionError("no completed seed")
    WearRehearsal.sendMessage(completed, "attends ma decision")
    val approvalRow = WearRehearsal.str(R.string.wear_approval_item, "Bash", "Tour de l'atelier")
    until("the row of the approval on the home") { exists(approvalRow) }
    rule.onNodeWithText(approvalRow).performClick()
    until("the page of the approval") { exists(WearRehearsal.str(R.string.wear_approval_allow)) }
    WearRehearsal.setFail(true)
    rule.onNodeWithText(WearRehearsal.str(R.string.wear_approval_allow)).performClick()
    val words = WearRehearsal.str(R.string.error_rejected, 500, RehearsalArgs.FAILURE_REASON)
    until("the words of the 500 on the approval") { exists(words) }
    // On the round screen, the words and the two buttons lie whole inside the display.
    check(WearRehearsal.liesInsideScreen(rule, words)) { "the line of the failure is clipped" }
    check(WearRehearsal.liesInsideScreen(rule, WearRehearsal.str(R.string.wear_approval_allow))) {
      "the Allow button is clipped"
    }
    check(WearRehearsal.liesInsideScreen(rule, WearRehearsal.str(R.string.wear_approval_deny))) {
      "the Deny button is clipped"
    }
    WearRehearsal.setFail(false)
    // The buttons are still reachable: the answer goes through now.
    rule.onNodeWithText(WearRehearsal.str(R.string.wear_approval_allow)).performClick()
    until("the home back after the answer") {
      !exists(WearRehearsal.str(R.string.wear_approval_allow)) && existsHome()
    }
  }

  /** A session opens with its messages: the order, the answer, the line of the tool. */
  @Test
  fun opensASessionWithItsMessages() {
    ensurePaired()
    openSession("Tour de l'atelier")
    until("the order in the transcript") { exists("Fais le tour de l'atelier") }
    until("the answer in the transcript") { exists("Le releve du jardin est la.") }
    until("the line of the tool in the transcript") {
      exists(WearRehearsal.str(R.string.wear_tool_item, "search"))
    }
    WearRehearsal.device.pressBack()
    until("the home back") { existsHome() }
  }

  /** The pairing typed by hand: a fresh pairing of the watch, by its parts. */
  @Test
  fun pairsTheWatchByItsLink() {
    launchApp()
    if (existsHome()) {
      // The token of the watch is revoked on the daemon: the next read hands the watch
      // back to its pairing, and the test pairs it again by typing.
      WearRehearsal.revokeEveryDevice()
          scenario?.close()
    scenario = ActivityScenario.launch(MainActivity::class.java)
      until("the pairing after the revocation") {
        exists(WearRehearsal.str(R.string.pairing_title))
      }
    }
    pairByTyping()
  }

  /** The button Stop of the session that runs lies whole inside the round screen; Stop stops. */
  @Test
  fun stopsTheRunningSessionFromTheWrist() {
    ensurePaired()
    // The turn of the seed may have ended while the suite ran: the test starts it again.
    val long = WearRehearsal.sessionIdByTitle("Surveillance du jardin")
      ?: throw AssertionError("the seed session that runs long is not on the daemon")
    if (WearRehearsal.sessionStatus(long) != "running") {
      WearRehearsal.sendMessage(long, "Surveille longtemps le jardin")
    }
    openSession("Surveillance du jardin")
    until("the Stop of the running session") { exists(WearRehearsal.str(R.string.wear_stop)) }
    check(WearRehearsal.liesInsideScreen(rule, WearRehearsal.str(R.string.wear_stop))) {
      "the Stop button is clipped by the round screen"
    }
    rule.onNodeWithText(WearRehearsal.str(R.string.wear_stop)).performClick()
    until("the session completed on the page") {
      exists(WearRehearsal.str(R.string.state_completed)) && !exists(WearRehearsal.str(R.string.wear_stop))
    }
    WearRehearsal.device.pressBack()
    until("the home back") { existsHome() }
  }

  /** A swipe from the left to the right closes the page, and the system back returns home. */
  @Test
  fun swipesAndBackReturnHome() {
    ensurePaired()
    openSession("Tour de l'atelier")
    until("the messages of the session") { exists("Le releve du jardin est la.") }
    rule.onRoot().performTouchInput { swipeRight() }
    until("the home back after the swipe") { existsHome() }
    // Open a page again: the system back returns to the home.
    openSession("Tour de l'atelier")
    until("the messages of the session again") { exists("Le releve du jardin est la.") }
    WearRehearsal.device.pressBack()
    until("the home back after the system back") { existsHome() }
  }
}
