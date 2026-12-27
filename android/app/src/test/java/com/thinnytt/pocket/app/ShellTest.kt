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
import com.thinnytt.pocket.core.Approval
import com.thinnytt.pocket.core.DaemonEvent
import com.thinnytt.pocket.core.Glance
import com.thinnytt.pocket.core.Json
import java.time.Instant
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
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

  /** The state the tests read, built by [openPairedApp]. */
  private var state: PocketState? = null

  @After
  fun closeScenario() {
    scenario?.close()
    scenario = null
    state = null
  }

  /**
   * The lists the state asks for beside every successful read of the glance: the sessions
   * (see [SessionsModel.refresh]) and the tasks with their projects (see [TasksModel.refresh]
   * and [PocketState.refresh]). Without them the scripted transport throws and the read
   * mislabels the failure in [PocketState.glanceError].
   */
  private fun sessionsReply() {
    transport.reply("GET", "/api/sessions", 200, Specimens.sessions())
    transport.reply("GET", "/api/schedules", 200, Specimens.schedules())
    transport.reply("GET", "/api/projects", 200, Specimens.projects())
  }

  /** The paired state on screen, with the glance of the specimen read once. */
  private fun openPairedApp() {
    transport.reply("GET", "/api/glance", 200, Specimens.glance())
    sessionsReply()
    state = pairedState()
    scenario = ActivityScenario.launch(MainActivity::class.java)
    awaitCalls("GET", "/api/glance", 1)
    compose.settle()
  }

  @Test
  fun theHomeShowsTheApprovalsThatWait() {
    // The read of the transcript that follows a decision (see SessionsModel.resolve) is
    // planned before the list: the route of the detail carries the same prefix as the list.
    transport.reply("GET", "/api/sessions/%3Cid%3E", 200, Specimens.sessionDetail())
    transport.reply(
      "POST",
      "/api/approvals/a-home-1/resolve",
      200,
      """{"approval":{"id":"a-home-1","sessionId":"<id>","agentType":"claude","toolName":"edit","description":"Edit le fichier du niveau","payloadJson":"{}","status":"denied"}}""",
    )
    openPairedApp()
    link.push(DaemonEvent.ApprovalCreated(anApproval("a-home-1", "edit")))
    compose.settle()
    compose.onNodeWithText("edit").assertIsDisplayed()
    compose.onNodeWithText(context.getString(R.string.approval_deny)).performClick()
    compose.settle()
    awaitCalls("POST", "/api/approvals/a-home-1/resolve", 1)
    val body = Json.parse(transport.callsTo("POST", "/api/approvals/a-home-1/resolve").single().body)
    assertEquals("deny", (body as Map<*, *>)["decision"])
  }

  @Test
  fun aFailedResolveFromTheHomeIsSaid() {
    transport.reply("POST", "/api/approvals/a-home-1/resolve", 500, "{\"error\":\"boom\"}")
    openPairedApp()
    link.push(DaemonEvent.ApprovalCreated(anApproval("a-home-1", "edit")))
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.approval_deny)).performClick()
    compose.settle()
    awaitCalls("POST", "/api/approvals/a-home-1/resolve", 1)
    compose.waitUntil(5_000) { state?.sessions?.error != null }
    compose.settle()
    // The refusal of the decision is said where the owner stands, under the block of the
    // approvals, and never silent.
    compose.onNodeWithText(context.getString(R.string.error_rejected, 500, "boom")).assertIsDisplayed()
  }

  /** One approval that waits, for the session of the specimens, as the home receives it. */
  private fun anApproval(id: String, tool: String): Approval {
    return Approval(
      id = id,
      sessionId = "<id>",
      agent = "claude",
      toolName = tool,
      description = "Edit le fichier du niveau",
      payloadJson = "{}",
      status = "pending",
      createdAt = null,
    )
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

  @Test
  fun aPairedDeviceReadsWhileItsFirstGlanceIsHeld() {
    val held = HeldTransport(transport, 200, Specimens.glance())
    transport.reply("GET", "/api/glance", 200, Specimens.glance())
    sessionsReply()
    val state = pairedState(transport = held)
    scenario = ActivityScenario.launch(MainActivity::class.java)
    assertTrue(held.entered.await(5, TimeUnit.SECONDS))
    compose.settle()
    // A paired device with nothing read yet reads as reading, never as not paired: the
    // label stands twice (the section of the home and the button of the read).
    compose.onAllNodesWithText(context.getString(R.string.home_not_paired)).assertCountEquals(0)
    compose.onAllNodesWithText(context.getString(R.string.glance_reading)).assertCountEquals(2)
    held.releaseHeld()
    assertTrue(held.finished.await(5, TimeUnit.SECONDS))
    val until = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(5_000)
    while (state.glance == null) {
      assertTrue("the held read did not land its glance in 5000 ms", System.nanoTime() < until)
      Thread.sleep(5)
    }
    compose.settle()
    val counts = Glance.decode(Specimens.glance())!!.countsText(glanceLanguage())
    compose.onNodeWithText(counts).assertIsDisplayed()
    compose.onAllNodesWithText(context.getString(R.string.home_not_paired)).assertCountEquals(0)
  }
}
