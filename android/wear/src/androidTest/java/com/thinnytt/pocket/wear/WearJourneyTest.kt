package com.thinnytt.pocket.wear

import android.os.SystemClock
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.junit4.v2.createEmptyComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeRight
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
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

  /** Waits for a condition of the device or of the daemon, 200 ms at a time, keeping the
   * watch from counting the wait as idle. The screen of the moment is saved beside the
   * external files before the throw, and travels to the host: the gradle run uninstalls
   * the application at its end, and the uninstall takes the files with it. */
  fun until(timeoutMs: Long = 20_000, what: String, condition: () -> Boolean) {
    val start = SystemClock.elapsedRealtime()
    while (!condition()) {
      if (SystemClock.elapsedRealtime() - start > timeoutMs) {
        saveFailure(what)
        throw AssertionError("the rehearsal did not reach: $what")
      }
      SystemClock.sleep(200)
    }
  }

  /** Saves the screen of a failure beside the external files and sends it to the host. */
  private fun saveFailure(what: String) {
    val folder = java.io.File(targetContext.getExternalFilesDir(null), "failures")
    folder.mkdirs()
    val file = java.io.File(folder, "failure-" + what.replace(" ", "-").take(50) + ".png")
    device.takeScreenshot(file)
    runCatching { postCapture(file) }
  }

  /** The wake key, to bring the application out of the ambient mode: in ambient the
   * injected touches are dropped and the frames of the application stand still. */
  private fun keepAlive() {
    device.executeShellCommand("input keyevent WAKEUP")
    SystemClock.sleep(300)
  }

  /**
   * A real input event in the dead zone of the round display: the corner of the bounding
   * square lies outside the circle of the screen, so no node of the application receives
   * it, and the system counts it as activity of the owner. Without such an event, the
   * system brings the face of the watch in front after about twenty-five seconds, the
   * activity stops, the link stops, and the window the rule holds goes blind.
   */
  private fun deadZoneTouch() {
    val x = 6
    val y = device.displayHeight - 6
    device.executeShellCommand("input swipe $x $y $x ${y + 1} 50")
  }

  /** Waits for a condition, 200 ms at a time, keeping the watch from counting the wait as
   * idle (a wake key, then a real event in the dead zone of the round display, every three
   * seconds: without an event of the owner, the system brings the face of the watch in
   * front after a few seconds, the activity pauses, the link stops). */
  fun untilKeepAlive(timeoutMs: Long, what: String, condition: () -> Boolean) {
    val start = SystemClock.elapsedRealtime()
    var lastKeepAlive = SystemClock.elapsedRealtime()
    while (!condition()) {
      if (SystemClock.elapsedRealtime() - start > timeoutMs) {
        saveFailure(what)
        throw AssertionError("the rehearsal did not reach: $what")
      }
      if (SystemClock.elapsedRealtime() - lastKeepAlive > 3_000) {
        keepAlive()
        deadZoneTouch()
        lastKeepAlive = SystemClock.elapsedRealtime()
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
      if (url.startsWith(RehearsalArgs.CONTROL_BASE)) {
        setRequestProperty("x-rehearsal-token", RehearsalArgs.daemonToken)
      }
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
      token = RehearsalArgs.daemonToken,
      body = JSONObject().put("on", on).toString(),
    )
    if (JSONObject(body).optBoolean("failing") != on) {
      throw AssertionError("the door of failure did not follow: $body")
    }
  }

  /** Brings the application back in front: the task the activity lives in comes back to
   * the front, the state of the watch is untouched (it lives in the process, not in the
   * activity), and the resume that follows reads the daemon and reopens the link. */
  fun bringToFront() {
    device.executeShellCommand(
      "am start -n com.thinnytt.pocket.wear/.MainActivity",
    )
    // The system may have put the application in the ambient mode: the wake key brings it
    // back interactive (the taps of a journey are dropped while the ambient holds).
    device.executeShellCommand("input keyevent WAKEUP")
    SystemClock.sleep(600)
  }

  /** Sends one capture (a PNG taken on the watch) to the door of the rehearsal: the gradle
   * run that holds the tests uninstalls the applications at its end and the uninstall takes
   * the files of the applications with it. */
  fun postCapture(file: File) {
    val body = JSONObject()
      .put("name", file.name)
      .put("base64", android.util.Base64.encodeToString(file.readBytes(), android.util.Base64.NO_WRAP))
    http(
      "POST",
      "${RehearsalArgs.CONTROL_BASE}/captures",
      token = RehearsalArgs.daemonToken,
      body = body.toString(),
    )
  }

  /** Saves a capture of the screen under the external files of the watch and sends it to
   * the host at once. */
  fun capture(rule: ComposeTestRule, name: String) {
    // The frames are driven once, so the capture shows the screen as the state holds it.
    rule.waitForIdle()
    // The tree of the rule and the pixels of the display move at different rhythms: the
    // state can hold the texts whole while the frame that draws them has not been
    // presented yet, so the capture gives the renderer a beat before it reads the screen.
    SystemClock.sleep(500)
    val folder = File(targetContext.getExternalFilesDir(null), "captures")
    folder.mkdirs()
    val file = File(folder, name)
    device.takeScreenshot(file)
    postCapture(file)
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

  /** Brings the text asked inside the composed window of the list that holds it: a watch
   * of this size composes a few rows at a time, and a row below the window is not on the
   * screen at all until the list is scrolled. */
  private fun scrollTo(label: String) {
    runCatching {
      rule.onNode(androidx.compose.ui.test.hasScrollAction())
        .performScrollToNode(androidx.compose.ui.test.hasText(label))
    }
  }

  /** A text stands on the screen of the watch. The registry of the rule may answer nothing
   * while a window of the launch before is replaced: the question is asked again by the
   * waits. */
  private fun exists(text: String): Boolean {
    return runCatching {
      rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()
    }.getOrDefault(false)
  }

  /** Waits with the helper of the rehearsal, keeping the watch from going idle. */
  private fun until(what: String, condition: () -> Boolean) {
    WearRehearsal.untilKeepAlive(20_000, what, condition)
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

  /** A watch of this size sends the application away after a few seconds without a touch:
   * the system brings the face of the watch in front, the activity pauses, the link stops.
   * The suite holds the screen on while it runs, and gives the setting back at the end. */
  @org.junit.Before
  fun holdTheScreenOn() {
    WearRehearsal.device.executeShellCommand("svc power stayon true")
    WearRehearsal.device.executeShellCommand("input keyevent WAKEUP")
  }

  /** The screen-on setting of the Before is given back: an emulator the script did not
   * boot keeps it otherwise. */
  @org.junit.After
  fun giveTheScreenBack() {
    WearRehearsal.device.executeShellCommand("svc power stayon false")
  }

  /** The home is drawn: a session of the seeds, or the muted line of an empty list. */
  private fun existsHome(): Boolean {
    return exists("Surveillance du jardin") ||
      exists("Relevé à valider") ||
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
    scrollTo(WearRehearsal.str(R.string.pairing_connect))
    until("the button of pairing on the screen") {
      exists(WearRehearsal.str(R.string.pairing_connect))
    }
    rule.onNodeWithText(WearRehearsal.str(R.string.pairing_connect)).performClick()
    until("the home after the pairing") { existsHome() }
    until("a session of the seeds in the list") {
      exists("Surveillance du jardin") || exists("Tour de l'atelier")
    }
  }

  /** Brings the application interactive (a resume reads the daemon again and reopens the
   * link), brings the text on the screen, and taps it: the taps of a journey land while the
   * watch is interactive, never while the ambient has paused it. */
  private fun wearTap(label: String) {
    WearRehearsal.bringToFront()
    scrollTo(label)
    until("the text $label on the screen") { exists(label) }
    rule.onNodeWithText(label).performClick()
  }

  /** Opens the page of the session that carries this title. */
  private fun openSession(title: String) {
    wearTap(title)
    until("the page of the session $title") { exists(title) }
  }

  /** The home lists the approval that waits, then the sessions; a tap on it allows it. */
  @Test
  fun allowsTheApprovalFromTheWrist() {
    ensurePaired()
    val approvalRow = WearRehearsal.str(R.string.wear_approval_item, "Bash", "Relevé à valider")
    // The approval of the seed session stands first in the list of the home, before the
    // sessions.
    until("the row of the approval on the home") { exists(approvalRow) }
    until("a session of the seeds in the list") { exists("Surveillance du jardin") }
    val everyNode = rule.onAllNodes(androidx.compose.ui.test.SemanticsMatcher("any node") { true })
      .fetchSemanticsNodes()
    val approvalIndex = everyNode.indexOfFirst { node ->
      node.config.getOrElse(androidx.compose.ui.semantics.SemanticsProperties.Text) { emptyList() }
        .any { it.text == approvalRow }
    }
    val sessionIndex = everyNode.indexOfFirst { node ->
      node.config.getOrElse(androidx.compose.ui.semantics.SemanticsProperties.Text) { emptyList() }
        .any { it.text == "Surveillance du jardin" }
    }
    check(approvalIndex in 0 until sessionIndex) {
      "the approval stands at $approvalIndex and the session at $sessionIndex on the home"
    }
    // The page of the approval: its two answers are there, whole inside the round screen.
    wearTap(approvalRow)
    until("the page of the approval") { exists(WearRehearsal.str(R.string.wear_approval_allow)) }
    check(WearRehearsal.liesInsideScreen(rule, WearRehearsal.str(R.string.wear_approval_allow))) {
      "the Allow button is clipped by the round screen"
    }
    check(WearRehearsal.liesInsideScreen(rule, WearRehearsal.str(R.string.wear_approval_deny))) {
      "the Deny button is clipped by the round screen"
    }
    // The answer of the wrist: the approval is allowed, and the daemon ends the turn. A
    // tap that the ambient dropped is laid again through the tree of accessibility: the
    // status is read after a short fixed moment, and the tap goes again if it still waits.
    wearTap(WearRehearsal.str(R.string.wear_approval_allow))
    val releve = WearRehearsal.sessionIdByTitle("Relevé à valider")
      ?: throw AssertionError("the seed that waited is not on the daemon")
    SystemClock.sleep(3_000)
    if (WearRehearsal.sessionStatus(releve) == "waiting_approval") {
      WearRehearsal.bringToFront()
      WearRehearsal.device
        .findObject(androidx.test.uiautomator.By.text(WearRehearsal.str(R.string.wear_approval_allow)))
        ?.click()
    }
    WearRehearsal.until(timeoutMs = 45_000, what = "the turn of the seed ended by the answer") {
      WearRehearsal.sessionStatus(releve) == "completed"
    }
  }

  /** A capture of each screen under the external files of the watch. */
  @Test
  fun capturesTheScreens() {
    ensurePaired()
    // The capture is published: it shows the home loaded with its sessions, not the
    // "Starting" line that stands while the first read of the daemon is on its way.
    until("the home loaded with its sessions") { existsHome() }
    WearRehearsal.capture(rule, "01-home.png")
    // The page of a session, with its transcript.
    openSession("Tour de l'atelier")
    until("the messages of the session") { exists("Le relevé du jardin est là.") }
    // The capture is published: it shows the transcript whole, not the placeholder that
    // stands while the detail of the session is on its way.
    until("the placeholder of the transcript gone") { !exists(WearRehearsal.str(R.string.wear_messages_none)) }
    WearRehearsal.capture(rule, "02-session.png")
    WearRehearsal.device.pressBack()
    until("the home back") { existsHome() }
    // The page of an approval: the test asks the daemon for one first.
    val completed = WearRehearsal.sessionIdByTitle("Tour de l'atelier") ?: throw AssertionError("no completed seed")
    WearRehearsal.sendMessage(completed, "attends ma décision")
    val approvalRow = WearRehearsal.str(R.string.wear_approval_item, "Bash", "Tour de l'atelier")
    WearRehearsal.bringToFront()
    scrollTo(approvalRow)
    until("the row of the new approval on the home") { exists(approvalRow) }
    wearTap(approvalRow)
    until("the page of the approval") { exists(WearRehearsal.str(R.string.wear_approval_allow)) }
    WearRehearsal.capture(rule, "03-approval.png")
    // Denied here, the approval is settled and the session is clean for the tests after.
    wearTap(WearRehearsal.str(R.string.wear_approval_deny))
    val tour = WearRehearsal.sessionIdByTitle("Tour de l'atelier")
    WearRehearsal.until(what = "the turn of the tour ended by the denial") {
      WearRehearsal.sessionStatus(tour!!) == "completed"
    }
    until("the home back after the denial") { existsHome() }
  }

  /** An approval answered while the daemon answers 500: the words, and the buttons whole. */
  @Test
  fun failsFromTheWrist() {
    ensurePaired()
    val completed = WearRehearsal.sessionIdByTitle("Tour de l'atelier") ?: throw AssertionError("no completed seed")
    WearRehearsal.sendMessage(completed, "attends ma décision")
    val approvalRow = WearRehearsal.str(R.string.wear_approval_item, "Bash", "Tour de l'atelier")
    WearRehearsal.bringToFront()
    scrollTo(approvalRow)
    until("the row of the approval on the home") { exists(approvalRow) }
    wearTap(approvalRow)
    until("the page of the approval") { exists(WearRehearsal.str(R.string.wear_approval_allow)) }
    WearRehearsal.setFail(true)
    wearTap(WearRehearsal.str(R.string.wear_approval_allow))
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
    wearTap(WearRehearsal.str(R.string.wear_approval_allow))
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
    until("the answer in the transcript") { exists("Le relevé du jardin est là.") }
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
    // The Stop is tapped; the daemon holds the truth of the end: if a tap was dropped, the
    // same tap goes again through the tree of accessibility.
    rule.onNodeWithText(WearRehearsal.str(R.string.wear_stop)).performClick()
    SystemClock.sleep(5_000)
    if (WearRehearsal.sessionStatus(long) == "running") {
      WearRehearsal.bringToFront()
      WearRehearsal.device.findObject(androidx.test.uiautomator.By.text(WearRehearsal.str(R.string.wear_stop)))?.click()
      SystemClock.sleep(5_000)
    }
    WearRehearsal.until(what = "the turn of the session ended by the stop") {
      WearRehearsal.sessionStatus(long) != "running"
    }
    WearRehearsal.device.pressBack()
    until("the home back") { existsHome() }
  }

  /** A swipe from the left to the right closes the page, and the system back returns home. */
  @Test
  fun swipesAndBackReturnHome() {
    ensurePaired()
    openSession("Tour de l'atelier")
    until("the messages of the session") { exists("Le relevé du jardin est là.") }
    rule.onRoot().performTouchInput { swipeRight() }
    until("the home back after the swipe") { existsHome() }
    // Open a page again: the system back returns to the home.
    WearRehearsal.bringToFront()
    scrollTo("Tour de l'atelier")
    until("the row of the session again on the home") { exists("Tour de l'atelier") }
    rule.onNodeWithText("Tour de l'atelier").performClick()
    until("the messages of the session again") { exists("Le relevé du jardin est là.") }
    WearRehearsal.device.pressBack()
    until("the home back after the system back") { existsHome() }
  }
}
