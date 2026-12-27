package com.thinnytt.pocket.app

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.junit4.v2.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ActivityScenario
import com.thinnytt.pocket.core.Json
import com.thinnytt.pocket.core.Moments
import java.time.ZoneId
import java.util.Locale
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test

/**
 * The tasks on screen: the tab that lists them with their timing, the switch that turns one
 * off, the page that runs one now and opens the session of a run, and the line of the home
 * that opens the task that runs next. The activity is launched in [openTasksApp], on the
 * fakes of [PhoneTest], with the routes of the specimens planned before the reads of the
 * activity.
 */
class TasksFlowTest : PhoneTest() {

  companion object {

    /**
     * The identifier the specimens give the task of the list (the route of its runs and of
     * its switch reads percent-encoded, the one the transport keeps for a call reads
     * decoded). The glance of the test names it as the task that runs next, so the home
     * opens the page of the task the schedules carry.
     */
    private const val ID = "<id>"

    /** The identifier the specimen run carries for its session. */
    private const val RUN_SESSION_ID = "<id-3>"

    /** The routes as the transport plans them, still encoded. */
    private const val RUNS_ROUTE = "/api/schedules/%3Cid%3E/runs"
    private const val ENABLED_ROUTE = "/api/schedules/%3Cid%3E/enabled"
    private const val RUN_ROUTE = "/api/schedules/%3Cid%3E/run"
    private const val RUN_SESSION_ROUTE = "/api/sessions/%3Cid-3%3E"

    /** The same routes as the tests count them, decoded. */
    private const val RUNS_PATH = "/api/schedules/$ID/runs"
    private const val ENABLED_PATH = "/api/schedules/$ID/enabled"
    private const val RUN_PATH = "/api/schedules/$ID/run"
    private const val RUN_SESSION_PATH = "/api/sessions/$RUN_SESSION_ID"
  }

  @get:Rule
  val compose: ComposeTestRule = createEmptyComposeRule()

  /** The application this test opened, closed when the test ends. */
  private var scenario: ActivityScenario<MainActivity>? = null

  /** The state of the application under test, built in [openTasksApp]. */
  private lateinit var state: PocketState

  @Before
  fun openTasksApp() {
    // The order matters: the transport takes the first planned prefix that matches, and the
    // route of a detail or of the runs carries the same prefix as the route of a list. The
    // glance of the test stands in front: the next run of the specimens carries <id-2>, a
    // task the schedules of the specimens do not carry (two documents, two registries of
    // placeholders), and the home must open the task of the list.
    transport.replyFirst("GET", "/api/glance", 200, glanceWithTheTaskOfTheSchedules())
    transport.reply("GET", "/api/glance", 200, Specimens.glance())
    transport.reply("GET", RUN_SESSION_ROUTE, 200, Specimens.sessionDetail())
    transport.reply("GET", "/api/sessions", 200, Specimens.sessions())
    transport.reply("GET", RUNS_ROUTE, 200, Specimens.scheduleRuns())
    transport.reply("GET", "/api/schedules", 200, Specimens.schedules())
    transport.reply("GET", "/api/projects", 200, Specimens.projects())
    state = pairedState()
    scenario = ActivityScenario.launch(MainActivity::class.java)
    awaitCalls("GET", "/api/glance", 1)
    compose.settle()
  }

  @After
  fun closeScenario() {
    scenario?.close()
    scenario = null
  }

  @Test
  fun theTasksTabListsTheTasksOfTheDaemon() {
    openTasks()
    // The title of the specimen task, its timing of a daily task, and the moment it runs
    // next.
    compose.onNodeWithText("Veille du matin").assertIsDisplayed()
    val task = state.tasks.schedules.single()
    compose.onNodeWithText(ScheduleWords.timing(task, Locale.getDefault())).assertIsDisplayed()
    val next = Moments.text(task.nextRunAt, ZoneId.systemDefault(), Locale.getDefault())
    compose.onNodeWithText(context.getString(R.string.task_next_run, next)).assertIsDisplayed()
  }

  @Test
  fun theSwitchTurnsATaskOff() {
    transport.reply(
      "POST",
      ENABLED_ROUTE,
      200,
      """{"schedule":{"id":"<id>","title":"Veille du matin","prompt":"Releve les nouveautes du projet",""" +
        """"agentType":"claude","projectId":"<id-2>","enabled":false,"timing":{"kind":"daily","time":"08:00"},""" +
        """"lastRunAt":"2026-01-01T00:00:00.000Z","nextRunAt":"2026-01-01T00:00:00.000Z","runCount":1,""" +
        """"lastSessionId":"<id-4>","folderMissing":false}}""",
    )
    openTasks()
    compose.onNodeWithContentDescription(context.getString(R.string.task_enabled)).performClick()
    compose.settle()
    awaitCalls("POST", ENABLED_PATH, 1)
    compose.settle()
    // The body speaks the switch the way the daemon reads it.
    val body = transport.callsTo("POST", ENABLED_PATH).single().body
    assertTrue(body.contains("\"enabled\":false"))
  }

  @Test
  fun thePageRunsTheTaskNow() {
    transport.reply(
      "POST",
      RUN_ROUTE,
      200,
      """{"run":{"id":"run-now","scheduleId":"<id>","sessionId":"<id-3>","status":"completed",""" +
        """"createdAt":"2026-01-01T00:00:00.000Z","endedAt":"2026-01-01T00:00:00.000Z"}}""",
    )
    openTasks()
    compose.onNodeWithText("Veille du matin").performClick()
    compose.settle()
    // The page reads the runs when it opens.
    awaitCalls("GET", RUNS_PATH, 1)
    compose.waitUntil(5_000) { state.tasks.runs[ID]?.isNotEmpty() == true }
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.action_run_now)).performClick()
    compose.settle()
    awaitCalls("POST", RUN_PATH, 1)
    compose.settle()
  }

  @Test
  fun aRunWithASessionOpensIt() {
    openTasks()
    compose.onNodeWithText("Veille du matin").performClick()
    compose.settle()
    awaitCalls("GET", RUNS_PATH, 1)
    compose.waitUntil(5_000) { state.tasks.runs[ID]?.isNotEmpty() == true }
    compose.settle()
    // The run of the specimen carries a session: a tap on its row opens the page of the
    // session, whose title stands in the bar.
    compose.onNodeWithText(context.getString(R.string.run_status_completed)).performClick()
    compose.settle()
    awaitCalls("GET", RUN_SESSION_PATH, 1)
    compose.waitUntil(5_000) { state.sessions.details[RUN_SESSION_ID] != null }
    compose.settle()
    compose.onNodeWithText("Veille du jardin").assertIsDisplayed()
  }

  @Test
  fun theHomeOpensTheTaskThatRunsNext() {
    // The line of the next task on the home, from the glance the setup planned: its next
    // run carries the id of the task the schedules carry.
    val glance = state.glance!!
    val nextRun = glance.nextRun!!
    compose.onNodeWithText("${nextRun.title} - ${momentOf(nextRun.at)}").performClick()
    compose.settle()
    // The page of that task is open over the home: its title stands in the bar, and it
    // read its runs.
    awaitCalls("GET", RUNS_PATH, 1)
    compose.waitUntil(5_000) { state.tasks.runs[ID]?.isNotEmpty() == true }
    compose.settle()
    compose.onNodeWithText("Veille du matin").assertIsDisplayed()
    compose.onNodeWithContentDescription(context.getString(R.string.page_back)).assertIsDisplayed()
    compose.onNodeWithText(context.getString(R.string.task_runs_header)).assertIsDisplayed()
  }

  /** The tasks tab on screen, with the list of the daemon read. */
  private fun openTasks() {
    compose.onNodeWithText(context.getString(R.string.tab_tasks)).performClick()
    compose.waitUntil(5_000) { state.tasks.schedules.isNotEmpty() }
    compose.settle()
  }

  /** The moment of a date in the zone and the language of the device, as the screens write it. */
  private fun momentOf(at: java.time.Instant?): String {
    return Moments.text(at, ZoneId.systemDefault(), Locale.getDefault()) ?: "-"
  }

  /**
   * The glance of the specimens, whose next run carries the id of the task the schedules
   * of the specimens carry: the two documents hold two registries of placeholders, and the
   * page the home opens must be the page of a task the list knows. Only the id is
   * rewritten, the title and the moment stay the ones of the specimens.
   */
  private fun glanceWithTheTaskOfTheSchedules(): String {
    val glance = Json.parse(Specimens.glance()) as LinkedHashMap<String, Any?>
    val nextRun = glance["nextRun"] as LinkedHashMap<String, Any?>
    nextRun["id"] = ID
    return Json.write(glance)
  }
}
