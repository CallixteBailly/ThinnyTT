package com.thinnytt.pocket.wear

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.junit4.v2.createEmptyComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.test.core.app.ActivityScenario
import com.thinnytt.pocket.core.Approval
import com.thinnytt.pocket.core.DaemonEvent
import com.thinnytt.pocket.core.Glance
import com.thinnytt.pocket.core.Json
import com.thinnytt.pocket.core.SessionSummary
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

/**
 * The flows of the watch on screen: the home that lists the approvals then the sessions,
 * the page of a session with its last messages and its stop, and the page of an approval
 * answered from the wrist. Each test builds its state on the fakes before it opens the
 * activity: `WearState.install` puts it in the place of the one of the process, so the
 * activity reads the fakes too. The dispatcher of the base is overridden with the eager
 * one: no test steps a clock, the state runs as the reads come back.
 */
class WearFlowTest : WearTest() {

  override val dispatcher = UnconfinedTestDispatcher()

  @get:Rule
  val compose: ComposeTestRule = createEmptyComposeRule()

  /** The application this test opened, closed when the test ends. */
  private var scenario: ActivityScenario<MainActivity>? = null

  /** The state the tests read, built by [openPairedApp]. */
  private var state: WearState? = null

  @After
  fun closeScenario() {
    scenario?.close()
    scenario = null
    state = null
  }

  private fun glanceReply() {
    transport.reply("GET", "/api/glance", 200, Specimens.glance())
  }

  /**
   * The list of the sessions the state asks for beside every successful read of the
   * glance. Planned after the route of a detail: the prefix of the list would take the
   * calls of the transcript if it stood first.
   */
  private fun sessionsReply() {
    transport.reply("GET", "/api/sessions", 200, Specimens.sessions())
  }

  /** The paired state on screen, with the glance of the specimen and its sessions read once. */
  private fun openPairedApp() {
    state = pairedState()
    scenario = ActivityScenario.launch(MainActivity::class.java)
    awaitCalls("GET", "/api/glance", 1)
    compose.settle()
  }

  /** One session of the tests, at work on the garden of the examples, with its own title. */
  private fun aRunningSession(): SessionSummary {
    return SessionSummary(
      id = "watch-session",
      title = "Arrosage du jardin",
      agent = "claude",
      projectId = "project-jardin",
      projectName = "Jardin",
      status = "running",
      summary = "",
      progress = "",
      model = "",
      origin = "managed",
      parentSessionId = "",
      closedAt = null,
      lastActivityAt = null,
      statusSince = null,
      createdAt = null,
      costUsd = 0.0,
      lastTurnMs = 0,
    )
  }

  /** One approval that waits, for the session of the tests by default. */
  private fun anApproval(id: String = "watch-approval", sessionId: String = "watch-session"): Approval {
    return Approval(
      id = id,
      sessionId = sessionId,
      agent = "claude",
      toolName = "Bash",
      description = "Le portail demande un ordre",
      payloadJson = "{}",
      status = "pending",
      createdAt = null,
    )
  }

  /**
   * The messages of the transcript of the tests: the order of the user, the reasoning of
   * the assistant (never drawn on a watch), the answer of the assistant, and one tool
   * call reduced to its line.
   */
  private val someMessages =
    """{"id":"m-1","role":"user","content":"Ouvre le portail du jardin"},""" +
      """{"id":"m-2","role":"assistant","kind":"thinking","content":"Le capteur est pres du portail"},""" +
      """{"id":"m-3","role":"assistant","content":"Le portail est ouvert"},""" +
      """{"id":"m-4","role":"assistant","kind":"tool_call","toolName":"Bash","toolStatus":"success"}"""

  /** One transcript of the tests, with the messages of [someMessages] by default. */
  private fun aDetailBody(messages: String = someMessages): String {
    val head = """{"session":{"id":"watch-session","title":"Arrosage du jardin",""" +
      """"agentType":"claude","status":"running","origin":"managed"},"messages":["""
    return head + messages + "]}"
  }

  @Test
  fun theHomeListsTheApprovalsFirstThenTheSessions() {
    glanceReply()
    sessionsReply()
    openPairedApp()
    link.push(DaemonEvent.SessionUpdated(aRunningSession()))
    link.push(DaemonEvent.ApprovalCreated(anApproval()))
    compose.settle()
    val approvalItem = context.getString(R.string.wear_approval_item, "Bash", "Arrosage du jardin")
    compose.onNodeWithText(approvalItem).assertExists()
    // The approvals stand above the sessions, and the session at work above the ones at
    // rest: the heights of the drawn rows say so.
    val approvalTop = compose.topOf(approvalItem)
    val atWorkTop = compose.topOf("Arrosage du jardin")
    val atRestTop = compose.topOf("Veille du matin")
    assertTrue("the approval of the tool is not drawn above the sessions", approvalTop < atRestTop)
    assertTrue("the session at work is not drawn above the ones at rest", atWorkTop < atRestTop)
    // The line of the link closes the list: at the end of the list, brought in view with
    // two swipes.
    compose.onNodeWithText("Arrosage du jardin").performTouchInput { swipeUp(); swipeUp() }
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.wear_link_down)).assertExists()
  }

  @Test
  fun aSessionOpensWithItsMessagesAndStops() {
    // The route of the detail stands before the list: the prefix of the list would take
    // the calls of the transcript if it stood first.
    transport.reply("GET", "/api/sessions/watch-session", 200, aDetailBody())
    transport.reply(
      "POST",
      "/api/sessions/watch-session/cancel",
      200,
      """{"session":{"id":"watch-session","title":"Arrosage du jardin",""" +
        """"agentType":"claude","status":"completed","origin":"managed"}}""",
    )
    glanceReply()
    sessionsReply()
    openPairedApp()
    link.push(DaemonEvent.SessionUpdated(aRunningSession()))
    compose.settle()
    compose.onNodeWithText("Arrosage du jardin").performClick()
    compose.settle()
    awaitCalls("GET", "/api/sessions/watch-session", 1)
    compose.settle()
    // The order of the user, the answer of the assistant, the line of the tool: and the
    // reasoning of the assistant is never drawn on a watch.
    compose.onNodeWithText("Ouvre le portail du jardin").assertExists()
    compose.onNodeWithText("Le portail est ouvert").assertExists()
    compose.onNodeWithText(context.getString(R.string.wear_tool_item, "Bash")).assertExists()
    compose.onAllNodesWithText("Le capteur est pres du portail").assertCountEquals(0)
    // The session at work shows the stop of the foot edge: a click asks the daemon once.
    compose.onNodeWithText(context.getString(R.string.wear_stop)).performClick()
    compose.settle()
    awaitCalls("POST", "/api/sessions/watch-session/cancel", 1)
    assertEquals(1, transport.callsTo("POST", "/api/sessions/watch-session/cancel").size)
  }

  @Test
  fun anApprovalIsAllowedFromTheWrist() {
    transport.reply(
      "POST",
      "/api/approvals/watch-approval/resolve",
      200,
      """{"approval":{"id":"watch-approval","sessionId":"watch-session",""" +
        """"agentType":"claude","toolName":"Bash","status":"allowed"}}""",
    )
    // The read of the transcript that follows a decision is planned before the list: the
    // prefix of the list would take it if it stood first.
    transport.reply("GET", "/api/sessions/watch-session", 200, aDetailBody())
    glanceReply()
    sessionsReply()
    openPairedApp()
    link.push(DaemonEvent.SessionUpdated(aRunningSession()))
    link.push(DaemonEvent.ApprovalCreated(anApproval()))
    compose.settle()
    val approvalItem = context.getString(R.string.wear_approval_item, "Bash", "Arrosage du jardin")
    compose.onNodeWithText(approvalItem).performClick()
    compose.settle()
    // The page of the approval: the tool, its description, and the two buttons.
    compose.onNodeWithText("Bash").assertExists()
    compose.onNodeWithText("Le portail demande un ordre").assertExists()
    compose.onNodeWithText(context.getString(R.string.wear_approval_allow)).performClick()
    compose.settle()
    awaitCalls("POST", "/api/approvals/watch-approval/resolve", 1)
    val body = Json.parse(transport.callsTo("POST", "/api/approvals/watch-approval/resolve").single().body)
    assertEquals("allow", (body as Map<*, *>)["decision"])
    awaitCalls("GET", "/api/sessions/watch-session", 1)
    compose.settle()
    // The home again: the counts, and nothing of the answered approval.
    val counts = Glance.decode(Specimens.glance())!!.countsText(glanceLanguage())
    compose.onNodeWithText(counts).assertExists()
    compose.onAllNodesWithText("Le portail demande un ordre").assertCountEquals(0)
  }

  @Test
  fun aFailedResolveSaysSoOnThePageOfTheApproval() {
    // The daemon answers 500: the words of the failure must stand on the page, and the
    // approval stays to be answered again.
    transport.reply("POST", "/api/approvals/watch-approval/resolve", 500, "{\"error\":\"boom\"}")
    glanceReply()
    sessionsReply()
    openPairedApp()
    link.push(DaemonEvent.SessionUpdated(aRunningSession()))
    link.push(DaemonEvent.ApprovalCreated(anApproval()))
    compose.settle()
    val approvalItem = context.getString(R.string.wear_approval_item, "Bash", "Arrosage du jardin")
    compose.onNodeWithText(approvalItem).performClick()
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.wear_approval_allow)).performClick()
    compose.settle()
    awaitCalls("POST", "/api/approvals/watch-approval/resolve", 1)
    compose.waitUntil(5_000) { state?.sessions?.error != null }
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.error_rejected, 500, "boom")).assertExists()
    // The approval is not a false success: the tool, its description and the buttons stand.
    compose.onNodeWithText("Bash").assertExists()
    compose.onNodeWithText("Le portail demande un ordre").assertExists()
    compose.onNodeWithText(context.getString(R.string.wear_approval_allow)).assertExists()
  }

  @Test
  fun aFailedCancelSaysSoOnThePageOfTheSession() {
    transport.reply("GET", "/api/sessions/watch-session", 200, aDetailBody())
    transport.reply("POST", "/api/sessions/watch-session/cancel", 500, "{\"error\":\"boom\"}")
    glanceReply()
    sessionsReply()
    openPairedApp()
    link.push(DaemonEvent.SessionUpdated(aRunningSession()))
    compose.settle()
    compose.onNodeWithText("Arrosage du jardin").performClick()
    compose.settle()
    awaitCalls("GET", "/api/sessions/watch-session", 1)
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.wear_stop)).performClick()
    compose.settle()
    awaitCalls("POST", "/api/sessions/watch-session/cancel", 1)
    compose.waitUntil(5_000) { state?.sessions?.error != null }
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.error_rejected, 500, "boom")).assertExists()
    // The session still runs: the stop stands, and the words are not a false success.
    compose.onNodeWithText(context.getString(R.string.wear_stop)).assertExists()
  }

  @Test
  fun anApprovalWithoutItsSessionNamesTheSessionById() {
    glanceReply()
    sessionsReply()
    openPairedApp()
    // The session of the approval is no longer in the list: the row names the session by
    // its identifier, never by nothing.
    link.push(DaemonEvent.ApprovalCreated(anApproval(sessionId = "watch-gone")))
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.wear_approval_item, "Bash", "watch-gone")).assertExists()
  }

  @Test
  fun aReadWithNoMessageSaysSoOnThePageOfTheSession() {
    transport.reply("GET", "/api/sessions/watch-session", 200, aDetailBody(messages = "[]"))
    glanceReply()
    sessionsReply()
    openPairedApp()
    link.push(DaemonEvent.SessionUpdated(aRunningSession()))
    compose.settle()
    compose.onNodeWithText("Arrosage du jardin").performClick()
    compose.settle()
    awaitCalls("GET", "/api/sessions/watch-session", 1)
    compose.settle()
    // A transcript read and empty draws the same word as a transcript never read.
    compose.onNodeWithText(context.getString(R.string.wear_messages_none)).assertExists()
  }

  @Test
  fun aFailedReadOfTheGlanceSaysSoOnTheHome() {
    // The read of the glance fails: the words of the failure stand on the home, beside
    // the sessions the model holds.
    transport.reply("GET", "/api/glance", 500, "{\"error\":\"boom\"}")
    openPairedApp()
    compose.waitUntil(5_000) { state?.glanceError != null }
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.error_rejected, 500, "boom")).assertExists()
    // Nothing was read: the home says it holds no session.
    compose.onNodeWithText(context.getString(R.string.wear_no_sessions)).assertExists()
  }

  /** The height of the top edge of a drawn text in the window: the row drawn above another has the smaller one. */
  private fun ComposeTestRule.topOf(text: String): Float {
    return onNodeWithText(text).fetchSemanticsNode().boundsInRoot.top
  }
}
