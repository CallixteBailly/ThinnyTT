package com.thinnytt.pocket.app

import android.app.NotificationManager
import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.junit4.v2.createEmptyComposeRule
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasAnySibling
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import com.thinnytt.pocket.core.Glance
import com.thinnytt.pocket.core.PairingLink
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

/** The package the tests of the telephone drive. */
internal const val TARGET_PACKAGE: String = "com.thinnytt.pocket.app"

/**
 * The pieces every instrumented test of the rehearsal shares: the words in the language of
 * the emulator, the calls the test makes on the first ear of the daemon of rehearsal with
 * its token, the door of failure, the pairing by link, and the waits. The screens are read
 * through the rule of Compose (its queries also drive the frames of the application, so the
 * screens move when the state moves); UiDevice is kept for what the rule cannot reach: the
 * windows of the system, a dialog of the application, the keys. It lives beside the
 * journeys, in the test sources alone.
 */
internal object Rehearsal {

  /** The device, for the presses of the keys and the screens of the system. */
  val device: UiDevice = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())

  /** The context of the application under test (its resources, its notifications). */
  val targetContext = InstrumentationRegistry.getInstrumentation().targetContext

  /** One string of the application, in the language of the emulator. */
  fun str(id: Int): String = targetContext.getString(id)

  /** One string of the application with arguments, in the language of the emulator. */
  fun str(id: Int, vararg args: Any): String = targetContext.getString(id, *args)

  /** Waits for a condition, 200 ms at a time; throws when it never comes. The screen of the
   * moment is saved beside the external files before the throw, so a failure says what the
   * device showed and not only what it did not. */
  fun until(timeoutMs: Long = 20_000, what: String, condition: () -> Boolean) {
    val start = SystemClock.elapsedRealtime()
    while (!condition()) {
      if (SystemClock.elapsedRealtime() - start > timeoutMs) {
        screenshot("failure")
        throw AssertionError("the rehearsal did not reach: $what")
      }
      SystemClock.sleep(200)
    }
  }

  /** Saves the screen of the device under the external files of the application. */
  fun screenshot(name: String) {
    val folder = java.io.File(targetContext.getExternalFilesDir(null), "failures")
    folder.mkdirs()
    device.takeScreenshot(java.io.File(folder, "$name-${System.currentTimeMillis()}.png"))
  }

  /** The screen saved, then the failure said. */
  fun fail(what: String): Nothing {
    screenshot("failure")
    throw AssertionError(what)
  }

  /** Whether the text asked appears within the delay, without throwing. */
  fun appearsWithin(rule: ComposeTestRule, timeoutMs: Long, label: String): Boolean {
    val start = SystemClock.elapsedRealtime()
    while (!exists(rule, label)) {
      if (SystemClock.elapsedRealtime() - start > timeoutMs) return false
      SystemClock.sleep(300)
    }
    return true
  }

  /** A text stands on the screen of the application. */
  fun exists(rule: ComposeTestRule, text: String): Boolean {
    return rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()
  }

  /** Sends one capture (a PNG taken on the device) to the door of the rehearsal: the gradle
   * run that holds the tests uninstalls the applications at its end and the uninstall takes
   * the files of the applications with it, so the PNGs travel to the host while the tests
   * still run. */
  fun postCapture(file: java.io.File) {
    val bytes = file.readBytes()
    val body = JSONObject().put("name", file.name).put("base64", android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP))
    http("POST", "${RehearsalArgs.CONTROL_BASE}/captures", body = body.toString())
  }

  /** One call on the first ear (or on the door of failure), with its body back. Calls to
   * the door of failure carry the token of the daemon in its own header. */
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

  /** One GET on the first ear, with the token of the daemon, its body back. */
  fun daemonGet(url: String): String = http("GET", url, token = RehearsalArgs.daemonToken)

  /** Asks the first ear for a fresh code of pairing: the one of the script grows old. */
  fun freshCode(): String {
    val body = http("POST", "${RehearsalArgs.mainBase}/api/remote", token = RehearsalArgs.daemonToken)
    return JSONObject(body).getJSONObject("remote").getJSONObject("pairing").getString("code")
  }

  /** The glance of the daemon, read with the token of the daemon. */
  fun glance(): Glance {
    val body = http("GET", "${RehearsalArgs.mainBase}/api/glance", token = RehearsalArgs.daemonToken)
    return Glance.decode(body) ?: throw IOException("the glance of the rehearsal is unreadable")
  }

  /** The counts as the application draws them, in the language of the emulator. */
  fun countsText(glance: Glance = glance()): String = glance.countsText(glanceLanguage())

  /** The sessions of the daemon, as the routes carry them. */
  private fun sessions(): JSONArray {
    val body = http("GET", "${RehearsalArgs.mainBase}/api/sessions", token = RehearsalArgs.daemonToken)
    return JSONObject(body).getJSONArray("sessions")
  }

  /** The identifier of the session of the daemon that carries this title, or null. */
  fun sessionIdByTitle(title: String): String? {
    for (one in sessions().objectIterable()) {
      if (one.optString("title") == title) return one.optString("id")
    }
    return null
  }

  /** The status of one session of the daemon. */
  fun sessionStatus(id: String): String {
    val body = http("GET", "${RehearsalArgs.mainBase}/api/sessions/${encoded(id)}", token = RehearsalArgs.daemonToken)
    return JSONObject(body).getJSONObject("session").getString("status")
  }

  /** The identifier of the project of the seeds that carries this name. */
  fun projectIdByName(name: String): String {
    val body = http("GET", "${RehearsalArgs.mainBase}/api/projects", token = RehearsalArgs.daemonToken)
    for (one in JSONObject(body).getJSONArray("projects").objectIterable()) {
      if (one.optString("name") == name) return one.optString("id")
    }
    throw AssertionError("the rehearsal holds no project named $name")
  }

  /** Starts a session with a first order, and answers its identifier. */
  fun createSession(projectId: String?, title: String, prompt: String): String {
    val payload = JSONObject()
      .put("agentType", "claude")
      .put("title", title)
      .put("prompt", prompt)
    if (projectId != null) payload.put("projectId", projectId)
    val body = http("POST", "${RehearsalArgs.mainBase}/api/sessions", token = RehearsalArgs.daemonToken, body = payload.toString())
    return JSONObject(body).getJSONObject("session").getString("id")
  }

  /** Sends one order to a session of the daemon. */
  fun sendMessage(sessionId: String, prompt: String) {
    http(
      "POST",
      "${RehearsalArgs.mainBase}/api/sessions/${encoded(sessionId)}/messages",
      token = RehearsalArgs.daemonToken,
      body = JSONObject().put("prompt", prompt).toString(),
    )
  }

  /** Stops the turn of a session of the daemon. */
  fun cancelSession(sessionId: String) {
    http(
      "POST",
      "${RehearsalArgs.mainBase}/api/sessions/${encoded(sessionId)}/cancel",
      token = RehearsalArgs.daemonToken,
      body = "{}",
    )
  }

  /** Waits for a session of the daemon to carry this status. */
  fun untilSessionStatus(id: String, status: String, timeoutMs: Long = 30_000) {
    until(timeoutMs, "the session $id reaches $status") { sessionStatus(id) == status }
  }

  /**
   * The channel a notification was posted on. The stub of compileSdk 37 reads it by its
   * method, the devices of today carry the field: both roads are tried, so the test never
   * crashes on the channel it wants to read.
   */
  fun channelOf(notification: android.service.notification.StatusBarNotification): String? {
    val inner = notification.notification
    val byMethod = runCatching {
      inner.javaClass.getMethod("getChannelId").invoke(inner) as? String
    }.getOrNull()
    if (byMethod != null) return byMethod
    return runCatching {
      inner.javaClass.getField("channel").get(inner) as? String
    }.getOrNull()
  }

  /**
   * The door of failure of the rehearsal: on, the ear answers 500 to the answers of an
   * approval, as the tests of a failure from the wrist ask. The words of the reason must
   * stay the ones [RehearsalArgs.FAILURE_REASON] carries.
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

  private fun encoded(value: String): String = URLEncoder.encode(value, "UTF-8").replace("+", "%20")

  private fun JSONArray.objectIterable(): Sequence<JSONObject> =
    (0 until length()).asSequence().map { one -> getJSONObject(one) }
}

/**
 * The journeys of the telephone against the daemon of rehearsal, one test per step of the
 * brief. The order of JUnit is the one of the names (NAME_ASCENDING), so every step stands
 * on its own feet: each one pairs when the application is not paired, and reads the state
 * it needs from the daemon instead of from the steps before.
 */
@FixMethodOrder(MethodSorters.NAME_ASCENDING)
@RunWith(AndroidJUnit4::class)
class RehearsalJourneyTest {

  @get:Rule
  val rule: ComposeTestRule = createEmptyComposeRule()

  /** The scenario of the launch at work: the launch before is closed, so each launch builds
   * a new window (a window the rule sees; a window kept across the tests goes dim to it). */
  private var scenario: ActivityScenario<MainActivity>? = null

  /** A text stands on the screen of the application. The registry of the rule may answer
   * nothing while a window of the launch before is replaced: the question is asked again
   * by the waits. */
  private fun exists(text: String): Boolean {
    return runCatching {
      Rehearsal.exists(rule, text)
    }.getOrDefault(false)
  }

  /** Waits with the helper of the rehearsal. */
  private fun until(what: String, condition: () -> Boolean) {
    Rehearsal.until(what = what, condition = condition)
  }

  /** Launches the application from the launcher and lands on the home or on the pairing.
   * A tab left on by the test before (the assistant of a failed step) is a root of its
   * own: the system back returns it to the home. A page left open over a tab (the settings
   * of a failed forget, a session) closes with the same back, a few times at most. */
  private fun launchApp() {
        scenario?.close()
    scenario = ActivityScenario.launch(MainActivity::class.java)
    until("a screen of the application") {
      exists(Rehearsal.str(R.string.glance_title)) ||
        exists(Rehearsal.str(R.string.pairing_title)) ||
        exists(Rehearsal.str(R.string.settings_unpair)) ||
        exists(Rehearsal.str(R.string.tab_home)) ||
        exists(Rehearsal.str(R.string.tab_sessions)) ||
        exists(Rehearsal.str(R.string.tab_tasks)) ||
        exists(Rehearsal.str(R.string.tab_assistant))
    }
    var backs = 0
    while (
      !exists(Rehearsal.str(R.string.glance_title)) &&
      !exists(Rehearsal.str(R.string.pairing_title))
    ) {
      backs += 1
      check(backs <= 5) { "the application never came back to its home or its pairing" }
      Rehearsal.device.pressBack()
      SystemClock.sleep(600)
    }
  }

  /** Pairs by the link of pairing, with a fresh code asked through the first ear. */
  private fun pairByLink() {
    val link = PairingLink.build(RehearsalArgs.pairBase, Rehearsal.freshCode(), "Emulateur")
    checkNotNull(link) { "the rehearsal could not build a link of pairing" }
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(link)).setPackage(TARGET_PACKAGE)
        scenario?.close()
    scenario = ActivityScenario.launch<MainActivity>(intent)
    until("the home after the pairing by link") { exists(Rehearsal.str(R.string.glance_title)) }
    // The counts of the seeds, read at the moment of the pairing: the home draws them.
    val counts = Rehearsal.countsText()
    until("the counts of the glance on the home ($counts)") { exists(counts) }
  }

  /** Forgets the daemon through the settings of the application, and waits for the pairing. */
  private fun unpairThroughSettings() {
    openSettings()
    // The button sits at the foot of a column that scrolls: bring it on the screen, then
    // tap it (the click of the rule lands on the fresh position).
    rule.onNodeWithText(Rehearsal.str(R.string.settings_unpair)).performScrollTo().performClick()
    // The dialog is a window the rule of Compose cannot reach: UiDevice answers it. The
    // frames are driven once, so the dialog is drawn before the answer is looked for.
    rule.waitForIdle()
    Rehearsal.until(what = "the dialog of the forget") {
      Rehearsal.device.hasObject(By.text(Rehearsal.str(R.string.settings_unpair_confirm_action)))
    }
    Rehearsal.device
      .findObject(By.text(Rehearsal.str(R.string.settings_unpair_confirm_action)))
      .click()
    until("the pairing after the forget") { exists(Rehearsal.str(R.string.pairing_title)) }
  }

  /** Opens the settings from the home. */
  private fun openSettings() {
    goToTab(R.string.tab_home)
    rule.onNodeWithContentDescription(Rehearsal.str(R.string.settings_title)).performClick()
    until("the settings page") { exists(Rehearsal.str(R.string.settings_unpair)) }
  }

  /** Shows one tab of the bottom bar. */
  private fun goToTab(label: Int) {
    rule.onNodeWithText(Rehearsal.str(label)).performClick()
  }

  /** Lands on a screen where the application is paired: pairs by the link when it is not. */
  private fun ensurePaired() {
    launchApp()
    if (exists(Rehearsal.str(R.string.pairing_title))) {
      pairByLink()
    }
  }

  /**
   * An approval answered while the daemon answers 500: the words of the failure on the
   * home, and the buttons still reachable; the answer goes through once the door is off.
   * (The controller asks for the same road on the watch; the phone shows it here.)
   */
  @Test
  fun answersAnApprovalWhileTheDaemonFails() {
    ensurePaired()
    goToTab(R.string.tab_sessions)
    // The closed sessions come only when the owner asks for them.
    if (exists(Rehearsal.str(R.string.sessions_show_closed))) {
      rule.onNodeWithText(Rehearsal.str(R.string.sessions_show_closed)).performClick()
    }
    until("the completed seed in the list") { exists("Tour de l'atelier") }
    rule.onNodeWithText("Tour de l'atelier").performClick()
    until("the transcript of the completed seed") { exists("Le releve du jardin est la.") }
    // The order of the brief typed in the field: Send, a card of approval waits.
    rule.onNodeWithText(Rehearsal.str(R.string.session_order_hint)).performTextInput("attends ma decision")
    rule.onNodeWithText(Rehearsal.str(R.string.action_send)).performClick()
    until("the card of the approval on the session") { exists(Rehearsal.str(R.string.approval_allow)) }
    Rehearsal.setFail(true)
    rule.onNodeWithText(Rehearsal.str(R.string.approval_allow)).performClick()
    val words = Rehearsal.str(R.string.error_rejected, 500, RehearsalArgs.FAILURE_REASON)
    until("the words of the 500 on the session") { exists(words) }
    // The two answers are still on the card, ready to be pressed again.
    rule.onNodeWithText(Rehearsal.str(R.string.approval_allow)).assertExists()
    rule.onNodeWithText(Rehearsal.str(R.string.approval_deny)).assertExists()
    Rehearsal.setFail(false)
    rule.onNodeWithText(Rehearsal.str(R.string.approval_allow)).performClick()
    until("the card of the approval gone after the answer") {
      !exists(Rehearsal.str(R.string.approval_allow))
    }
    until("the session completed after the answer") { exists(Rehearsal.str(R.string.state_completed)) }
  }

    /** The settings, Forget, confirm: the pairing is drawn. */
  @Test
  fun forgetsTheDaemon() {
    ensurePaired()
    unpairThroughSettings()
  }

  /** The microphone of an emulator has no recognizer: the words that say it are drawn. */
  @Test
  fun hearsNoVoiceOnAnEmulator() {
    ensurePaired()
    goToTab(R.string.tab_assistant)
    until("the words of the missing recognizer") { exists(Rehearsal.str(R.string.voice_no_recognizer)) }
  }

  /** The link of pairing (`thinnytt://pair`): the home is drawn with the counts. */
  @Test
  fun pairsByTheLink() {
    launchApp()
    if (!exists(Rehearsal.str(R.string.pairing_title))) {
      unpairThroughSettings()
    }
    pairByLink()
  }

  /** The tab Sessions: the titles of the seeds; the completed one, with its transcript. */
  @Test
  fun readsTheSessionsAndOpensOne() {
    ensurePaired()
    goToTab(R.string.tab_sessions)
    until("the session that runs long in the list") { exists("Surveillance du jardin") }
    // The closed sessions come only when the owner asks for them. The seed that waited may
    // have been answered by the journeys before: the daemon holds it either waiting or
    // completed, and its row stands below the ones the screen holds.
    if (exists(Rehearsal.str(R.string.sessions_show_closed))) {
      rule.onNodeWithText(Rehearsal.str(R.string.sessions_show_closed)).performClick()
    }
    val waiting = Rehearsal.sessionIdByTitle("Releve a valider")
      ?: Rehearsal.fail("the seed that waits is not on the daemon")
    until("the seed that waits in a state of the daemon") {
      Rehearsal.sessionStatus(waiting).let { it == "waiting_approval" || it == "completed" }
    }
    until("the completed seed in the list") { exists("Tour de l'atelier") }
    rule.onNodeWithText("Tour de l'atelier").performClick()
    // The transcript follows its end: the order of the seed stands at its top, the screen
    // is swiped down until the first rows are composed again (the transcript is long: the
    // turns the journeys before added follow the seeds).
    var orderSeen = exists("Fais le tour de l'atelier")
    var swipes = 0
    while (!orderSeen && swipes < 6) {
      Rehearsal.device.executeShellCommand("input swipe 540 900 540 2200 300")
      SystemClock.sleep(700)
      orderSeen = exists("Fais le tour de l'atelier")
      swipes += 1
    }
    check(orderSeen) { "the order of the seed never showed in its transcript" }
    until("the answer of the scenario in the transcript") { exists("Le releve du jardin est la.") }
    // The line of its tool: the name and the input, as the console of the Mac writes them.
    until("the line of the tool in the transcript") {
      rule.onAllNodesWithText("search", substring = true).fetchSemanticsNodes().isNotEmpty()
    }
  }

  /**
   * The screen goes home, a turn ends behind it, and a notification on the channel of the
   * sessions tells it; tapped, it opens the application on that session.
   */
  @Test
  fun receivesANotificationWithTheScreenOff() {
    ensurePaired()
    // The permission of the notifications is granted through UiDevice, so the dialog of
    // the system never stands between the switch and the test.
    Rehearsal.device.executeShellCommand("pm grant $TARGET_PACKAGE android.permission.POST_NOTIFICATIONS")
    openSettings()
    // The switch of the watch: the one beside "Surveiller en continu".
    // The switch stands a little under the fold: the column of the settings scrolls it
    // into view (the scroll also drives the frames), then UiDevice taps it: the switch of
    // Compose carries no widget class, the a11y tree holds it as a checkable view.
    rule.onNodeWithText(Rehearsal.str(R.string.settings_link_keep)).performScrollTo()
    val keepSwitch = Rehearsal.device.findObject(
      By.clazz("android.view.View").checkable(true),
    )
    check(keepSwitch != null) { "no checkable switch on the settings page" }
    keepSwitch.click()
    val manager = Rehearsal.targetContext.getSystemService(NotificationManager::class.java)
    until("the service of the watch under its notification") {
      manager.activeNotifications.any { Rehearsal.channelOf(it) == NoticeChannels.LINK }
    }
    Rehearsal.device.pressHome()
    // A turn ends behind the closed screen: a session the test starts on the first ear,
    // whose turn fails at once (the word of the scenario), so the news is told.
    val jardin = Rehearsal.projectIdByName("Jardin")
    val id = Rehearsal.createSession(jardin, "Repetition de la notification", "Echoue sur demande")
    Rehearsal.untilSessionStatus(id, "error")
    until("the notification of the ended session on the channel sessions") {
      manager.activeNotifications.any { Rehearsal.channelOf(it) == NoticeChannels.SESSIONS }
    }
    // The shade opened by UiDevice, the notification tapped.
    Rehearsal.device.openNotification()
    until("the notification in the shade") {
      Rehearsal.device.hasObject(By.textContains("Repetition de la notification"))
    }
    Rehearsal.device.findObject(By.textContains("Repetition de la notification")).click()
    until("the application back in front") {
      Rehearsal.device.currentPackageName == TARGET_PACKAGE
    }
    until("the page of the session open after the tap") { exists("Repetition de la notification") }
  }

  /** The tab Tasks, "Veille du matin", Run now: one run more in its list. */
  @Test
  fun runsATaskNow() {
    ensurePaired()
    goToTab(R.string.tab_tasks)
    until("the task of the morning in the list") { exists("Veille du matin") }
    rule.onNodeWithText("Veille du matin").performClick()
    until("the page of the task") { exists(Rehearsal.str(R.string.action_run_now)) }
    until("the runs of the task read") {
      exists(Rehearsal.str(R.string.task_no_runs)) || exists(Rehearsal.str(R.string.run_status_completed))
    }
    // The count of runs before the click, read from the daemon: a run of a suite before
    // (a daemon shared by two runs) counts too.
    val schedules = JSONObject(
      Rehearsal.daemonGet("${RehearsalArgs.mainBase}/api/schedules"),
    ).getJSONArray("schedules")
    var before = 0
    for (index in 0 until schedules.length()) {
      val one = schedules.getJSONObject(index)
      if (one.optString("title") == "Veille du matin") before = one.optInt("runCount")
    }
    rule.onNodeWithText(Rehearsal.str(R.string.action_run_now)).performClick()
    until("one run more counted") { exists(Rehearsal.str(R.string.task_runs_count, before + 1)) }
    // The run the daemon recorded stands in the list, completed by the scenario.
    until("the run completed in the list") { exists(Rehearsal.str(R.string.run_status_completed)) }
  }

  /** The new order page: the project "Jardin", the order, Start: a page of session opens. */
  @Test
  fun startsANewOrder() {
    ensurePaired()
    goToTab(R.string.tab_sessions)
    rule.onNodeWithContentDescription(Rehearsal.str(R.string.sessions_new_order)).performClick()
    until("the page of the new order") { exists(Rehearsal.str(R.string.new_order_title)) }
    // The first project of the list stands in the field: the menu opens, the garden is chosen.
    rule.onNodeWithText("Atelier").performClick()
    until("the menu of the projects open") { exists("Jardin") }
    rule.onNodeWithText("Jardin").performClick()
    until("the garden chosen in the field") { !exists("Atelier") }
    rule.onNodeWithText(Rehearsal.str(R.string.new_order_hint)).performTextInput("Releve les nouveautes")
    rule.onNodeWithText(Rehearsal.str(R.string.new_order_start)).performClick()
    until("the page of the session the order opened") { exists("Releve les nouveautes") }
    until("the answer of the scenario in the new session") { exists("Le releve du jardin est la.") }
  }

  /** The session that runs long: Stop, and its state leaves Running. A turn that ended
   * while the suite ran (the scenario holds three minutes) is started again by the test. */
  @Test
  fun stopsTheLongSession() {
    ensurePaired()
    val long = Rehearsal.sessionIdByTitle("Surveillance du jardin")
      ?: throw AssertionError("the seed session that runs long is not on the daemon")
    if (Rehearsal.sessionStatus(long) != "running") {
      Rehearsal.sendMessage(long, "Surveille longtemps le jardin")
      Rehearsal.untilSessionStatus(long, "running")
    }
    goToTab(R.string.tab_sessions)
    // The row of the seed stands low in the list (the daemon orders the newest first):
    // the list is swiped until the row is composed.
    var rowSeen = exists("Surveillance du jardin")
    var swipes = 0
    while (!rowSeen && swipes < 6) {
      val width = Rehearsal.device.displayWidth
      val height = Rehearsal.device.displayHeight
      Rehearsal.device.executeShellCommand(
        "input swipe ${width / 2} ${height * 3 / 4} ${width / 2} ${height / 4} 300",
      )
      SystemClock.sleep(700)
      rowSeen = exists("Surveillance du jardin")
      swipes += 1
    }
    check(rowSeen) { "the row of the session that runs long never showed on the list" }
    rule.onNodeWithText("Surveillance du jardin").performClick()
    until("the Stop of the running session") { exists(Rehearsal.str(R.string.action_stop)) }
    rule.onNodeWithText(Rehearsal.str(R.string.action_stop)).performClick()
    until("the state of the session out of Running") {
      !exists(Rehearsal.str(R.string.state_running)) && !exists(Rehearsal.str(R.string.action_stop))
    }
  }

  /** The tab Assistant, the order, Send: the reply of the rehearsal is drawn. */
  @Test
  fun talksToTheAssistant() {
    ensurePaired()
    goToTab(R.string.tab_assistant)
    rule.onNodeWithText(Rehearsal.str(R.string.assistant_hint)).performTextInput("Quelle heure est-il")
    rule.onNodeWithText(Rehearsal.str(R.string.action_send)).performClick()
    until("the reply of the rehearsal") { exists("Voici la reponse de la repetition") }
  }
}
