package com.thinnytt.pocket.app

import com.thinnytt.pocket.core.DaemonClient
import com.thinnytt.pocket.core.DaemonError
import com.thinnytt.pocket.core.DaemonEvent
import com.thinnytt.pocket.core.GlanceReader
import com.thinnytt.pocket.core.Json
import com.thinnytt.pocket.core.Project
import com.thinnytt.pocket.core.Schedule
import com.thinnytt.pocket.core.ScheduleRun
import com.thinnytt.pocket.core.model.DaemonAccess
import java.time.Instant
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The model of the scheduled tasks: the two lists it reads, the switch and the run that go
 * to the daemon, the runs read per task, the events that keep everything fresh without a
 * read, and the failure of a run that is told. Every test steps the clock of `runTest` on
 * the eager dispatcher of [PhoneTest]; [PhoneTest.awaitCalls] keeps the reads of the pool of
 * the core inside the steps.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class TasksModelTest : PhoneTest() {

  companion object {

    /** The identifier the specimens of the daemon carry. */
    private const val ID = "<id>"

    /** The routes of the specimen task, as the transport plans them: still encoded. */
    private const val ENABLED_ROUTE = "/api/schedules/%3Cid%3E/enabled"
    private const val RUN_ROUTE = "/api/schedules/%3Cid%3E/run"
    private const val RUNS_ROUTE = "/api/schedules/%3Cid%3E/runs"

    /** The same routes, as the tests count them: `URI` reads the paths decoded. */
    private val ENABLED_PATH = "/api/schedules/$ID/enabled"
    private val RUN_PATH = "/api/schedules/$ID/run"
    private val RUNS_PATH = "/api/schedules/$ID/runs"
  }

  private val notifier = RecordingNotifier()

  /** The access of the test: the client built on the scripted transport, a refusal said by a flag. */
  private val access = object : DaemonAccess {
    var revoked = false
    override fun client(): DaemonClient = DaemonClient(BASE, store, transport)
    override suspend fun revoked() {
      revoked = true
      model.clear()
    }
  }

  private lateinit var model: TasksModel

  /** The words of an error of the daemon, as this test writes them: the message itself. */
  private fun wordsOf(error: DaemonError): String = error.message ?: ""

  /** The model of the test, built on the access over the scripted transport. */
  private fun theModel(): TasksModel {
    runBlocking { store.write(TOKEN, BASE) }
    model = TasksModel(access, notifier, ::wordsOf)
    return model
  }

  /** The schedules of the specimen, decoded. */
  private fun theSchedules(): List<Schedule> {
    return GlanceReader(Json.parse(Specimens.schedules()) as Map<String, Any?>)
      .list("schedules").map { Schedule.decode(it) }
  }

  /** The projects of the specimen, decoded. */
  private fun theProjects(): List<Project> {
    return GlanceReader(Json.parse(Specimens.projects()) as Map<String, Any?>)
      .list("projects").map { Project.decode(it) }
  }

  /** The runs of the specimen, decoded. */
  private fun theRuns(): List<ScheduleRun> {
    return GlanceReader(Json.parse(Specimens.scheduleRuns()) as Map<String, Any?>)
      .list("runs").map { ScheduleRun.decode(it) }
  }

  /** A snapshot that carries the lists given, and nothing else. */
  private fun aSnapshot(schedules: List<Schedule> = emptyList(), projects: List<Project> = emptyList()): DaemonEvent.Snapshot {
    return DaemonEvent.Snapshot(
      sessions = emptyList(),
      approvals = emptyList(),
      assistantMessages = emptyList(),
      projects = projects,
      schedules = schedules,
    )
  }

  /** One task of the tests, at work on the garden of the examples. */
  private fun aSchedule(id: String, enabled: Boolean = true): Schedule {
    return Schedule(
      id = id,
      title = "Veille du matin",
      prompt = "Releve les nouveautes du projet",
      agent = "claude",
      projectId = "p-jardin",
      enabled = enabled,
      timingKind = "daily",
      time = "08:00",
      everyMinutes = 0,
      weekdays = emptyList(),
      lastRunAt = Instant.parse("2026-01-01T00:00:00Z"),
      nextRunAt = Instant.parse("2026-01-01T00:00:00Z"),
      runCount = 1,
      lastSessionId = "",
      folderMissing = false,
    )
  }

  /** One project of the tests. */
  private fun aProject(id: String): Project {
    return Project(id, "Jardin", "claude", "")
  }

  /** One run of the tests. */
  private fun aRun(id: String, scheduleId: String, status: String = "completed"): ScheduleRun {
    return ScheduleRun(
      id = id,
      scheduleId = scheduleId,
      sessionId = "s-1",
      status = status,
      reason = "",
      error = "",
      createdAt = Instant.parse("2026-01-01T00:00:00Z"),
      endedAt = Instant.parse("2026-01-01T00:00:00Z"),
    )
  }

  @Test
  fun theTasksAndTheirProjectsAreRead() = runTest(dispatcher) {
    transport.reply("GET", "/api/schedules", 200, Specimens.schedules())
    transport.reply("GET", "/api/projects", 200, Specimens.projects())
    val model = theModel()
    model.refresh()
    awaitCalls("GET", "/api/schedules", 1)
    awaitCalls("GET", "/api/projects", 1)
    runCurrent()
    assertEquals(theSchedules(), model.schedules)
    assertEquals(theProjects(), model.projects)
    assertEquals(1, model.schedules.size)
    assertEquals(1, model.projects.size)
    // Two reads, one per list, and no third.
    assertEquals(1, transport.callsTo("GET", "/api/schedules").size)
    assertEquals(1, transport.callsTo("GET", "/api/projects").size)
  }

  @Test
  fun theSwitchIsSentAsTheDaemonReadsIt() = runTest(dispatcher) {
    transport.reply(
      "POST",
      ENABLED_ROUTE,
      200,
      """{"schedule":{"id":"<id>","title":"Veille du matin","prompt":"Releve les nouveautes du projet",""" +
        """"agentType":"claude","projectId":"<id>","enabled":false,"timing":{"kind":"daily","time":"08:00"},""" +
        """"lastRunAt":"2026-01-01T00:00:00.000Z","nextRunAt":"2026-01-01T00:00:00.000Z","runCount":1,""" +
        """"lastSessionId":"<id>","folderMissing":false}}""",
    )
    val model = theModel()
    model.apply(aSnapshot(schedules = theSchedules()))
    model.setEnabled(ID, false)
    awaitCalls("POST", ENABLED_PATH, 1)
    runCurrent()
    val call = transport.callsTo("POST", ENABLED_PATH).single()
    // The body speaks the switch the way the daemon reads it.
    assertTrue(call.body.contains("\"enabled\":false"))
    assertEquals("Bearer $TOKEN", call.headers["Authorization"])
    // The list follows the answer of the daemon: the task stands off now.
    assertFalse(model.schedules.single().enabled)
    assertFalse(model.busy.contains(ID))
  }

  @Test
  fun runNowPostsAndKeepsTheRun() = runTest(dispatcher) {
    transport.reply("GET", RUNS_ROUTE, 200, Specimens.scheduleRuns())
    transport.reply(
      "POST",
      RUN_ROUTE,
      200,
      """{"run":{"id":"run-now","scheduleId":"<id>","sessionId":"<id>","status":"completed",""" +
        """"createdAt":"2026-01-01T00:00:00.000Z","endedAt":"2026-01-01T00:00:00.000Z"}}""",
    )
    val model = theModel()
    // The runs were read once, then a run asked for now comes back and stands first.
    model.loadRuns(ID)
    awaitCalls("GET", RUNS_PATH, 1)
    runCurrent()
    assertEquals(theRuns(), model.runs[ID])
    model.runNow(ID)
    awaitCalls("POST", RUN_PATH, 1)
    runCurrent()
    val call = transport.callsTo("POST", RUN_PATH).single()
    assertEquals("Bearer $TOKEN", call.headers["Authorization"])
    val runs = model.runs[ID]!!
    assertEquals("run-now", runs.first().id)
    assertEquals(theRuns(), runs.drop(1))
    assertFalse(model.busy.contains(ID))
  }

  @Test
  fun theRunsAreReadWhenAsked() = runTest(dispatcher) {
    transport.reply("GET", RUNS_ROUTE, 200, Specimens.scheduleRuns())
    val model = theModel()
    model.loadRuns(ID)
    awaitCalls("GET", RUNS_PATH, 1)
    runCurrent()
    assertEquals(theRuns(), model.runs[ID])
    assertEquals(1, model.runs[ID]!!.size)
  }

  @Test
  fun theRunNowAnswerAndItsEventStayOneRun() = runTest(dispatcher) {
    // The daemon answers the run now and tells the same run on the link, in no fixed order:
    // whatever lands first, one run is shown once.
    val run = aRun("r-1", ID)
    transport.reply(
      "POST",
      RUN_ROUTE,
      200,
      """{"run":{"id":"r-1","scheduleId":"<id>","sessionId":"s-1","status":"completed",""" +
        """"createdAt":"2026-01-01T00:00:00.000Z","endedAt":"2026-01-01T00:00:00.000Z"}}""",
    )
    val model = theModel()
    // The event landed first: the answer of the run now adds no second row.
    model.apply(DaemonEvent.ScheduleRunRecorded(run))
    model.runNow(ID)
    awaitCalls("POST", RUN_PATH, 1)
    runCurrent()
    assertEquals(listOf(run), model.runs[ID])
    // The answer landed first: the event replaces the row instead of doubling it, and a
    // recorded update of the same run (a status that moved) takes the place of the old one.
    val failed = aRun("r-2", ID, status = "failed")
    // The transport takes the first answer planned for a route: this one stands in front.
    transport.replyFirst(
      "POST",
      RUN_ROUTE,
      200,
      """{"run":{"id":"r-2","scheduleId":"<id>","sessionId":"s-1","status":"running",""" +
        """"createdAt":"2026-01-01T00:00:00.000Z","endedAt":"2026-01-01T00:00:00.000Z"}}""",
    )
    model.runNow(ID)
    awaitCalls("POST", RUN_PATH, 2)
    runCurrent()
    assertEquals(listOf("r-2", "r-1"), model.runs[ID]!!.map { it.id })
    model.apply(DaemonEvent.ScheduleRunRecorded(failed))
    assertEquals(listOf("r-2", "r-1"), model.runs[ID]!!.map { it.id })
    assertEquals("failed", model.runs[ID]!!.first().status)
    assertEquals(listOf("taskRunFailed r-2"), notifier.told)
  }

  @Test
  fun theEventsUpsertAndRemoveWithoutARead() = runTest(dispatcher) {
    val model = theModel()
    // A task that was never seen joins the list; a second update of the same one replaces
    // its row, and the list never grows.
    model.apply(DaemonEvent.ScheduleUpdated(aSchedule("t-1")))
    assertEquals(listOf("t-1"), model.schedules.map { it.id })
    model.apply(DaemonEvent.ScheduleUpdated(aSchedule("t-1", enabled = false)))
    assertEquals(1, model.schedules.size)
    assertFalse(model.schedules.single().enabled)
    model.apply(DaemonEvent.ScheduleUpdated(aSchedule("t-2")))
    assertEquals(listOf("t-1", "t-2"), model.schedules.map { it.id })
    // A deletion takes the task, and the runs it held go with it.
    model.runs["t-2"] = listOf(aRun("r-1", "t-2"))
    val before = transport.calls().size
    model.apply(DaemonEvent.ScheduleDeleted("t-2"))
    assertEquals(listOf("t-1"), model.schedules.map { it.id })
    assertNull(model.runs["t-2"])
    // Not one call was made by the events: the daemon tells, the phone does not ask.
    assertEquals(before, transport.calls().size)
  }

  @Test
  fun aFailedRunIsToldAndACompletedOneIsNot() = runTest(dispatcher) {
    val model = theModel()
    model.apply(DaemonEvent.ScheduleUpdated(aSchedule("t-1")))
    val failed = aRun("r-1", "t-1", status = "failed")
    model.apply(DaemonEvent.ScheduleRunRecorded(failed))
    assertEquals(listOf("taskRunFailed r-1"), notifier.told)
    assertEquals(listOf(failed), model.runs["t-1"])
    val completed = aRun("r-2", "t-1", status = "completed")
    model.apply(DaemonEvent.ScheduleRunRecorded(completed))
    // A run that was delivered is not a failure to be told.
    assertEquals(1, notifier.told.size)
    assertEquals(listOf(completed, failed), model.runs["t-1"])
    // A snapshot replaces the two lists and says nothing to the owner.
    model.apply(aSnapshot(schedules = listOf(aSchedule("t-9")), projects = listOf(aProject("p-1"))))
    assertEquals(listOf("t-9"), model.schedules.map { it.id })
    assertEquals(listOf("p-1"), model.projects.map { it.id })
    assertEquals(1, notifier.told.size)
  }

  @Test
  fun aRefusalIsHandedToTheApplication() = runTest(dispatcher) {
    transport.reply("GET", "/api/schedules", 401, "{\"error\":\"token revoked\"}")
    transport.reply("GET", "/api/projects", 401, "{\"error\":\"token revoked\"}")
    val model = theModel()
    model.refresh()
    awaitCalls("GET", "/api/schedules", 1)
    runCurrent()
    assertTrue(access.revoked)
    assertTrue(model.schedules.isEmpty())
    assertTrue(model.projects.isEmpty())
    // The refusal goes to the application, not to the line of the error.
    assertNull(model.error)
  }

  @Test
  fun aSnapshotKeepsOnlyTheRunsAndTheActionsOfItsOwnTasks() = runTest(dispatcher) {
    val model = theModel()
    model.apply(DaemonEvent.ScheduleUpdated(aSchedule("t-1")))
    model.runs["t-1"] = listOf(aRun("r-1", "t-1"))
    model.runs["t-2"] = listOf(aRun("r-2", "t-2"))
    model.busy.add("t-2")
    // The snapshot no longer carries t-2: the runs it held and the mark of its action
    // leave with it, the ones of t-1 stay.
    model.apply(aSnapshot(schedules = listOf(aSchedule("t-1"))))
    assertEquals(listOf("t-1"), model.runs.keys.toList())
    assertTrue(model.busy.isEmpty())
  }
}
