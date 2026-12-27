package com.thinnytt.pocket.app

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.junit4.v2.createEmptyComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ActivityScenario
import com.thinnytt.pocket.core.Approval
import com.thinnytt.pocket.core.DaemonEvent
import com.thinnytt.pocket.core.Json
import com.thinnytt.pocket.core.SessionSummary
import java.time.Instant
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test

/**
 * The sessions on screen: the list of the tab with its filters, the page of a session with
 * its transcript, its composer and its actions, the approval answered from the page, the
 * new order that starts a session, the deletion that asks first, and the stream that draws
 * as it comes. The activity is launched in [openSessionsApp], on the fakes of [PhoneTest],
 * with the routes of the specimens planned before the reads of the activity.
 */
class SessionsFlowTest : PhoneTest() {

  companion object {

    /**
     * The identifier the specimens give the session of the page: the second row of the
     * list of sessions.json, whose ids read as distinct placeholders now ("Veille du
     * matin" holds "<id>", "Veille du jardin" holds this one).
     */
    private const val ID = "<id-5>"

    /**
     * The route of the detail of the session of the specimens, as the transport plans it:
     * the match of a planned reply runs on the raw path of the URL, still encoded.
     */
    private const val DETAIL_ROUTE = "/api/sessions/%3Cid-5%3E"

    /**
     * The same route as the tests count it: the path the transport keeps for a call is the
     * one `URI` returns, and `URI` reads it decoded.
     */
    private val DETAIL_PATH = "/api/sessions/" + ID
  }

  @get:Rule
  val compose: ComposeTestRule = createEmptyComposeRule()

  /** The application this test opened, closed when the test ends. */
  private var scenario: ActivityScenario<MainActivity>? = null

  /** The state of the application under test, built in [openSessionsApp]. */
  private lateinit var state: PocketState

  @Before
  fun openSessionsApp() {
    // The order matters: the transport takes the first planned prefix that matches, and the
    // route of the detail carries the same prefix as the route of the list. The routes the
    // tests fail on purpose (the projects of the new order) are planned by these tests.
    transport.reply("GET", "/api/glance", 200, Specimens.glance())
    transport.reply("GET", DETAIL_ROUTE, 200, Specimens.sessionDetail())
    transport.reply("GET", "/api/sessions", 200, Specimens.sessions())
    // The state reads the tasks after the glance and the sessions (plan 5): their two routes
    // are planned here too. A test that fails the projects on purpose plans its answer in
    // front of these (ScriptedTransport.replyFirst).
    transport.reply("GET", "/api/schedules", 200, Specimens.schedules())
    transport.reply("GET", "/api/projects", 200, Specimens.projects())
    state = pairedState()
    scenario = ActivityScenario.launch(MainActivity::class.java)
    awaitCalls("GET", "/api/glance", 1)
    // The state reads the tasks right after the glance (plan 5): the setup waits for their
    // reads too, so a test that plans an answer for one of the routes does it while the
    // reads of the start are over, never against a call still in flight.
    awaitCalls("GET", "/api/schedules", 1)
    awaitCalls("GET", "/api/projects", 1)
    compose.settle()
  }

  @After
  fun closeScenario() {
    scenario?.close()
    scenario = null
  }

  @Test
  fun theSessionsTabListsTheSessions() {
    openList()
    compose.onNodeWithText("Veille du matin").assertIsDisplayed()
    compose.onNodeWithText("Veille du jardin").assertIsDisplayed()
    // A session at work arrives by the link; the chip of the running ones keeps it alone.
    link.push(DaemonEvent.SessionUpdated(aSession("s-3", "Nouveautes du projet", "running", "Atelier")))
    compose.settle()
    val running = context.getString(R.string.sessions_filter_running)
    // The chip and the state word of the row carry the same words: the chip is composed first.
    compose.onAllNodesWithText(running)[0].performClick()
    compose.settle()
    compose.onNodeWithText("Nouveautes du projet").assertIsDisplayed()
    compose.onAllNodesWithText("Veille du matin").assertCountEquals(0)
  }

  @Test
  fun aSessionOpensWholeWithItsTranscript() {
    openList()
    compose.onNodeWithText("Veille du jardin").performClick()
    compose.settle()
    // The page of the session is composed before anything else is said about it.
    compose.onNodeWithContentDescription(context.getString(R.string.page_back)).assertIsDisplayed()
    compose.waitUntil(5_000) { state.sessions.details[ID] != null }
    awaitCalls("GET", DETAIL_PATH, 1)
    compose.settle()
    compose.onNodeWithText("Veille du jardin").assertIsDisplayed()
    compose.onNodeWithText("Releve les niveaux du jardin").assertIsDisplayed()
    compose.onNodeWithText("Je releve les niveaux du jardin.").assertIsDisplayed()
    // The line of the tool call names the tool beside its input.
    compose.onNodeWithText("search", substring = true).assertIsDisplayed()
    scenario!!.onActivity { activity -> activity.onBackPressedDispatcher.onBackPressed() }
    compose.settle()
    compose.onNodeWithText("Veille du matin").assertIsDisplayed()
  }

  @Test
  fun anApprovalIsAllowedFromThePage() {
    transport.reply(
      "POST",
      "/api/approvals/a-1/resolve",
      200,
      """{"approval":{"id":"a-1","sessionId":"<id-5>","agentType":"claude","toolName":"edit","description":"Edit le fichier du niveau","payloadJson":"{}","status":"allowed"}}""",
    )
    openList()
    compose.onNodeWithText("Veille du jardin").performClick()
    compose.settle()
    awaitCalls("GET", DETAIL_PATH, 1)
    compose.waitUntil(5_000) { state.sessions.details[ID] != null }
    compose.settle()
    link.push(DaemonEvent.ApprovalCreated(anApproval("a-1", "edit")))
    compose.settle()
    compose.onNodeWithText("edit").assertIsDisplayed()
    compose.onNodeWithText(context.getString(R.string.approval_allow)).performClick()
    compose.settle()
    awaitCalls("POST", "/api/approvals/a-1/resolve", 1)
    compose.waitUntil(5_000) { state.sessions.approvals.isEmpty() }
    compose.settle()
    val body = Json.parse(transport.callsTo("POST", "/api/approvals/a-1/resolve").single().body)
    assertEquals("allow", (body as Map<*, *>)["decision"])
    assertTrue(state.sessions.approvals.isEmpty())
  }

  @Test
  fun theCardsKeepTheirOwnState() {
    openList()
    compose.onNodeWithText("Veille du jardin").performClick()
    compose.settle()
    awaitCalls("GET", DETAIL_PATH, 1)
    compose.waitUntil(5_000) { state.sessions.details[ID] != null }
    compose.settle()
    link.push(DaemonEvent.ApprovalCreated(anApproval("a-1", "edit")))
    link.push(DaemonEvent.ApprovalCreated(anApproval("a-2", "bash")))
    compose.settle()
    // The first card unfolds and takes a note.
    compose.onAllNodesWithText(context.getString(R.string.approval_details))[0].performClick()
    compose.settle()
    compose.onAllNodesWithText(context.getString(R.string.approval_note_hint))[0].performTextInput("ma note")
    compose.settle()
    // The first approval is resolved: the second card stays folded and carries no note.
    link.push(DaemonEvent.ApprovalResolved(anApproval("a-1", "edit").copy(status = "allowed")))
    compose.settle()
    compose.onAllNodesWithText("ma note").assertCountEquals(0)
    compose.onAllNodesWithText(context.getString(R.string.approval_details)).assertCountEquals(1)
    compose.onAllNodesWithText("{}").assertCountEquals(0)
  }

  @Test
  fun theUnfoldedPayloadStaysBounded() {
    val payload = (1..40).joinToString("\n") { line -> "ligne $line du payload" }
    openList()
    compose.onNodeWithText("Veille du jardin").performClick()
    compose.settle()
    awaitCalls("GET", DETAIL_PATH, 1)
    compose.waitUntil(5_000) { state.sessions.details[ID] != null }
    compose.settle()
    link.push(DaemonEvent.ApprovalCreated(anApproval("a-1", "bash").copy(payloadJson = payload)))
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.approval_details)).performClick()
    compose.settle()
    // Eight lines of small text stand far under the bound a payload of forty unfolded
    // lines would blow through.
    val node = compose.onAllNodesWithText(payload).fetchSemanticsNodes()[0]
    assertTrue("the unfolded payload stays bounded (height ${node.boundsInRoot.height})", node.boundsInRoot.height < 1000.0)
  }

  @Test
  fun anOrderTypedIsSent() {
    transport.reply("POST", DETAIL_ROUTE + "/messages", 200, Specimens.sessionDetail())
    openList()
    compose.onNodeWithText("Veille du jardin").performClick()
    compose.settle()
    awaitCalls("GET", DETAIL_PATH, 1)
    compose.waitUntil(5_000) { state.sessions.details[ID] != null }
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.session_order_hint)).performTextInput("Arrose le jardin")
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.action_send)).performClick()
    compose.settle()
    awaitCalls("POST", DETAIL_PATH + "/messages", 1)
    compose.settle()
    val body = Json.parse(transport.callsTo("POST", DETAIL_PATH + "/messages").single().body)
    assertEquals("Arrose le jardin", (body as Map<*, *>)["prompt"])
    // The composer is empty again once the daemon took the order: the field empties on the
    // answer, not on the click. The call is counted when it leaves, and on a slow machine
    // (the runner of the continuous integration) the answer lands after that count: an
    // assertion read at once failed there, so the test waits for the field to be empty.
    compose.waitUntil(5_000) { compose.onAllNodesWithText("Arrose le jardin").fetchSemanticsNodes().isEmpty() }
  }

  @Test
  fun aNewOrderStartsASession() {
    transport.reply("GET", "/api/projects", 200, Specimens.projects())
    // The daemon answers the order with the session of the row: its detail is the one the
    // setup planned, and the page opens on the identifier the list carries.
    transport.reply(
      "POST",
      "/api/sessions",
      200,
      """{"session":{"id":"<id-5>","title":"Nouvelle releve","agentType":"claude","status":"idle"}}""",
    )
    openList()
    compose.onNodeWithContentDescription(context.getString(R.string.sessions_new_order)).performClick()
    compose.settle()
    awaitCalls("GET", "/api/projects", 1)
    // The read of the projects crossed the pool of the core: the state is what the test
    // waits for, then the composition catches up with the field of the project.
    compose.waitUntil(5_000) { state.sessions.projects.isNotEmpty() }
    compose.settle()
    compose.onNodeWithText("Jardin").assertIsDisplayed()
    compose.onNodeWithText(context.getString(R.string.new_order_hint)).performTextInput("Plante des tomates")
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.new_order_start)).performClick()
    compose.settle()
    awaitCalls("POST", "/api/sessions", 1)
    compose.waitUntil(5_000) { state.sessions.details[ID] != null }
    compose.settle()
    val body = Json.parse(transport.callsTo("POST", "/api/sessions").single().body)
    assertEquals("<id>", (body as Map<*, *>)["projectId"])
    assertEquals("Plante des tomates", (body as Map<*, *>)["prompt"])
    // The page of the new session is open over the tab of the sessions.
    compose.settle()
    compose.onNodeWithText("Veille du jardin").assertIsDisplayed()
  }

  @Test
  fun anOrderThatFailsStaysInTheComposer() {
    transport.reply("POST", DETAIL_ROUTE + "/messages", 500, "{\"error\":\"boom\"}")
    openList()
    compose.onNodeWithText("Veille du jardin").performClick()
    compose.settle()
    awaitCalls("GET", DETAIL_PATH, 1)
    compose.waitUntil(5_000) { state.sessions.details[ID] != null }
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.session_order_hint)).performTextInput("Arrose le jardin")
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.action_send)).performClick()
    compose.settle()
    awaitCalls("POST", DETAIL_PATH + "/messages", 1)
    compose.waitUntil(5_000) { state.sessions.error != null }
    compose.settle()
    // The order the daemon did not take is still in the field, under the words of the
    // failure, ready to be sent again.
    compose.onAllNodesWithText("Arrose le jardin").assertCountEquals(1)
  }

  @Test
  fun aFailureOfTheProjectsIsSaidWithoutACrash() {
    // The failure is said in front of the 200 the setup planned: the first planned answer
    // takes the call.
    transport.replyFirst("GET", "/api/projects", 500, "{\"error\":\"boom\"}")
    openList()
    compose.onNodeWithContentDescription(context.getString(R.string.sessions_new_order)).performClick()
    compose.settle()
    awaitCalls("GET", "/api/projects", 1)
    compose.waitUntil(5_000) { state.sessions.error != null }
    compose.settle()
    // The page stands, and the failure is the words of the model, never a crash.
    compose.onNodeWithText(context.getString(R.string.new_order_title)).assertIsDisplayed()
    assertNotNull(state.sessions.error)
  }

  @Test
  fun aFailedCreateIsSaidAndTheTextStays() {
    transport.reply("GET", "/api/projects", 200, Specimens.projects())
    transport.reply("POST", "/api/sessions", 500, "{\"error\":\"boom\"}")
    openList()
    compose.onNodeWithContentDescription(context.getString(R.string.sessions_new_order)).performClick()
    compose.settle()
    awaitCalls("GET", "/api/projects", 1)
    compose.waitUntil(5_000) { state.sessions.projects.isNotEmpty() }
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.new_order_hint)).performTextInput("Plante des tomates")
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.new_order_start)).performClick()
    compose.settle()
    awaitCalls("POST", "/api/sessions", 1)
    compose.waitUntil(5_000) { state.sessions.error != null }
    compose.settle()
    val words = context.getString(R.string.error_rejected, 500, "boom")
    compose.onNodeWithText(words).assertIsDisplayed()
    // The order the daemon did not take is still in the field.
    compose.onAllNodesWithText("Plante des tomates").assertCountEquals(1)
  }

  @Test
  fun anArchiveThatFailsKeepsThePage() {
    transport.reply("POST", DETAIL_ROUTE + "/archive", 500, "{\"error\":\"boom\"}")
    openList()
    compose.onNodeWithText("Veille du jardin").performClick()
    compose.settle()
    awaitCalls("GET", DETAIL_PATH, 1)
    compose.waitUntil(5_000) { state.sessions.details[ID] != null }
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.action_archive)).performClick()
    compose.settle()
    awaitCalls("POST", DETAIL_PATH + "/archive", 1)
    compose.waitUntil(5_000) { state.sessions.error != null }
    compose.settle()
    // The archive was not taken: the page stands, with the words of the failure.
    compose.onNodeWithContentDescription(context.getString(R.string.page_back)).assertIsDisplayed()
    compose.onNodeWithText("Veille du jardin").assertIsDisplayed()
  }

  @Test
  fun aDeletionThatFailsKeepsThePage() {
    transport.reply("DELETE", DETAIL_ROUTE, 500, "{\"error\":\"boom\"}")
    openList()
    compose.onNodeWithText("Veille du jardin").performClick()
    compose.settle()
    awaitCalls("GET", DETAIL_PATH, 1)
    compose.waitUntil(5_000) { state.sessions.details[ID] != null }
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.action_delete)).performClick()
    compose.settle()
    compose.onAllNodesWithText(context.getString(R.string.action_delete))[1].performClick()
    compose.settle()
    awaitCalls("DELETE", DETAIL_PATH, 1)
    compose.waitUntil(5_000) { state.sessions.error != null }
    compose.settle()
    // The deletion was not taken: the page stands, and the session is still known.
    compose.onNodeWithContentDescription(context.getString(R.string.page_back)).assertIsDisplayed()
    assertNotNull(state.sessions.session(ID))
  }

  @Test
  fun aRefusalOfTheProjectsForgetsThePairingWithoutACrash() {
    // The refusal is said in front of the 200 the setup keeps for the reads of the tasks
    // (plan 5): the first planned answer takes the call, and the read of the projects of
    // the new order is the one refused.
    transport.replyFirst("GET", "/api/projects", 401, "{\"error\":\"token revoked\"}")
    openList()
    compose.onNodeWithContentDescription(context.getString(R.string.sessions_new_order)).performClick()
    compose.settle()
    awaitCalls("GET", "/api/projects", 1)
    compose.waitUntil(5_000) { state.screen == Screen.Pairing }
    compose.settle()
    // The device went back to its pairing, the token is forgotten, and nothing crashed.
    compose.onNodeWithText(context.getString(R.string.pairing_title)).assertIsDisplayed()
    runBlocking {
      assertNull(store.readActiveBase())
      assertNull(store.read(BASE))
    }
  }

  @Test
  fun deleteAsksBeforeItActs() {
    transport.reply("DELETE", DETAIL_ROUTE, 200, "{}")
    openList()
    compose.onNodeWithText("Veille du jardin").performClick()
    compose.settle()
    awaitCalls("GET", DETAIL_PATH, 1)
    compose.waitUntil(5_000) { state.sessions.details[ID] != null }
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.action_delete)).performClick()
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.session_delete_title)).assertIsDisplayed()
    // Nothing left the daemon while the question stood: the page of one session shows the
    // action once, and the question of the dialog shows it a second time.
    settlePool()
    compose.onAllNodesWithText(context.getString(R.string.action_delete)).assertCountEquals(2)
    compose.onAllNodesWithText(context.getString(R.string.action_delete))[1].performClick()
    compose.settle()
    awaitCalls("DELETE", DETAIL_PATH, 1)
    compose.waitUntil(5_000) { state.sessions.session(ID) == null }
    compose.settle()
    // The page of the session came back to the list: the deleted session left it, and the
    // other one stays, its identifier being its own.
    compose.settle()
    compose.onNodeWithText("Veille du matin").assertIsDisplayed()
    compose.onAllNodesWithText("Veille du jardin").assertCountEquals(0)
  }

  @Test
  fun theStreamDrawsAsItComes() {
    openList()
    compose.onNodeWithText("Veille du jardin").performClick()
    compose.settle()
    awaitCalls("GET", DETAIL_PATH, 1)
    compose.waitUntil(5_000) { state.sessions.details[ID] != null }
    compose.settle()
    link.push(DaemonEvent.StreamDelta(sessionId = ID, delta = "Bon", done = false, thinking = false, reset = true))
    compose.settle()
    link.push(DaemonEvent.StreamDelta(sessionId = ID, delta = "jour", done = false, thinking = false, reset = false))
    compose.waitUntil(5_000) { compose.onAllNodesWithText("Bonjour").fetchSemanticsNodes().isNotEmpty() }
    compose.settle()
    compose.onNodeWithText("Bonjour").assertIsDisplayed()
  }

  /** The sessions tab on screen, with the list of the daemon read. */
  private fun openList() {
    compose.onNodeWithText(context.getString(R.string.tab_sessions)).performClick()
    awaitCalls("GET", "/api/sessions", 1)
    compose.waitUntil(5_000) { state.sessions.sessions.isNotEmpty() }
    compose.settle()
  }

  /** One session of the link, as the tests of the state build them. */
  private fun aSession(id: String, title: String, status: String, project: String): SessionSummary {
    return SessionSummary(
      id = id,
      title = title,
      agent = "claude",
      projectId = "p-" + project.lowercase(),
      projectName = project,
      status = status,
      summary = "",
      progress = "",
      model = "",
      origin = "managed",
      parentSessionId = "",
      closedAt = null,
      lastActivityAt = Instant.parse("2026-01-01T00:00:00Z"),
      statusSince = null,
      createdAt = null,
      costUsd = 0.0,
      lastTurnMs = 0,
    )
  }

  /** One approval that waits, for the session of the specimens. */
  private fun anApproval(id: String, tool: String): Approval {
    return Approval(
      id = id,
      sessionId = ID,
      agent = "claude",
      toolName = tool,
      description = "Edit le fichier du niveau",
      payloadJson = "{}",
      status = "pending",
      createdAt = null,
    )
  }
}
