package com.thinnytt.pocket.core.script

import com.thinnytt.pocket.core.Approval
import com.thinnytt.pocket.core.AssistantAction
import com.thinnytt.pocket.core.AssistantMessage
import com.thinnytt.pocket.core.ChatMessage
import com.thinnytt.pocket.core.DaemonEvent
import com.thinnytt.pocket.core.DaemonLink
import com.thinnytt.pocket.core.LinkListener
import com.thinnytt.pocket.core.LinkState
import com.thinnytt.pocket.core.Project
import com.thinnytt.pocket.core.Schedule
import com.thinnytt.pocket.core.ScheduleRun
import com.thinnytt.pocket.core.SessionSummary
import java.time.Instant
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private const val BASE = "https://home.example.net:47321"
private const val TOKEN = "token-of-a-test"

/** A session of test, sparse: the decoders read a missing field as its empty value. */
private fun aSession(id: String, title: String, status: String): SessionSummary {
  return SessionSummary(
    id = id,
    title = title,
    agent = "claude",
    projectId = "p-jardin",
    projectName = "Jardin",
    status = status,
    summary = "Running: Releve les niveaux",
    progress = "",
    model = "",
    origin = "managed",
    parentSessionId = "",
    closedAt = null,
    lastActivityAt = Instant.parse("2026-01-01T00:00:00.000Z"),
    statusSince = Instant.parse("2026-01-01T00:00:00.000Z"),
    createdAt = Instant.parse("2026-01-01T00:00:00.000Z"),
    costUsd = 0.0,
    lastTurnMs = 0,
  )
}

@OptIn(ExperimentalCoroutinesApi::class)
class ScriptedLinkTest {

  // MARK: The frames of the script reach a real link

  @Test
  fun aRealLinkReadsTheFramesOfTheScriptInOrder() = runTest {
    val factory = ScriptedLink()
    val store = MemoryPairedStore()
    store.write(TOKEN, BASE)
    val link = DaemonLink(BASE, store, factory, firstDelayMs = 0, sleeper = {})
    val events = ArrayList<DaemonEvent>()
    link.onEvent = { event -> events.add(event) }
    link.start(this)
    runCurrent()
    // One socket was opened, with the token in its header, at the address of the daemon.
    assertEquals(1, factory.opens)
    assertEquals("wss://home.example.net:47321/ws", factory.sockets[0].url)
    assertEquals("Bearer $TOKEN", factory.sockets[0].headers["Authorization"])
    factory.openAll()
    assertEquals(LinkState.CONNECTED, link.state.value)
    factory.push(DaemonEvent.SessionUpdated(aSession("s-1", "Veille du jardin", "running")))
    factory.push(DaemonEvent.Notify("ThinnyTT", "Message d'essai"))
    assertEquals(2, events.size)
    val updated = events[0] as DaemonEvent.SessionUpdated
    assertEquals("s-1", updated.session.id)
    assertEquals("Veille du jardin", updated.session.title)
    assertEquals("running", updated.session.status)
    val notify = events[1] as DaemonEvent.Notify
    assertEquals("ThinnyTT", notify.title)
    assertEquals("Message d'essai", notify.body)
    link.stop()
  }

  // MARK: The drop and the stop

  @Test
  fun aDropReopensWithTheTokenAgain() = runTest {
    val factory = ScriptedLink()
    val store = MemoryPairedStore()
    store.write(TOKEN, BASE)
    val link = DaemonLink(BASE, store, factory, firstDelayMs = 0, sleeper = {})
    link.start(this)
    runCurrent()
    factory.drop()
    runCurrent()
    // A second socket opened for the same address, its header carrying the token again.
    assertEquals(2, factory.opens)
    assertEquals("Bearer $TOKEN", factory.sockets[1].headers["Authorization"])
    assertTrue("the first socket is closed", factory.sockets[0].closed)
    link.stop()
  }

  @Test
  fun aPushAfterADropReachesTheLiveSocketAlone() = runTest {
    val factory = ScriptedLink()
    val store = MemoryPairedStore()
    store.write(TOKEN, BASE)
    val link = DaemonLink(BASE, store, factory, firstDelayMs = 0, sleeper = {})
    val events = ArrayList<DaemonEvent>()
    link.onEvent = { event -> events.add(event) }
    link.start(this)
    runCurrent()
    // The first socket drops: the link reopens on a second socket and closes the dead one.
    factory.drop()
    runCurrent()
    assertEquals(2, factory.opens)
    assertTrue("the dead socket is closed", factory.sockets[0].closed)
    factory.push(DaemonEvent.Notify("ThinnyTT", "Message d'essai"))
    // The listener of the dead socket must stay silent: one frame, one event.
    assertEquals("the dead listener stays silent", 1, events.size)
    assertEquals("Message d'essai", (events[0] as DaemonEvent.Notify).body)
    link.stop()
  }

  @Test
  fun aStopClosesTheSocket() = runTest {
    val factory = ScriptedLink()
    val store = MemoryPairedStore()
    store.write(TOKEN, BASE)
    val link = DaemonLink(BASE, store, factory, firstDelayMs = 0, sleeper = {})
    link.start(this)
    runCurrent()
    link.stop()
    assertEquals(1, factory.opens)
    assertTrue("the stop closes the socket", factory.sockets[0].closed)
    assertEquals(LinkState.OFF, link.state.value)
  }

  // MARK: The table of the frames

  @Test
  fun everyEventReadsBackTheSameThroughItsFrame() {
    val factory = ScriptedLink()
    val frames = ArrayList<String>()
    factory.open(
      "wss://home.example.net:47321/ws",
      emptyMap(),
      object : LinkListener {
        override fun onOpen() {}
        override fun onText(text: String) {
          frames.add(text)
        }
        override fun onClosed() {}
        override fun onLost(status: Int?) {}
      },
    )
    val when0 = Instant.parse("2026-01-01T00:00:00.000Z")
    val session = aSession("s-1", "Veille du jardin", "running")
    val approval = Approval("a-1", "s-1", "claude", "Bash", "Lire le capteur", "{\"command\":\"cat\"}", "pending", when0)
    val approvalResolved = approval.copy(status = "allowed")
    val chatMessage = ChatMessage(
      id = "m-1",
      sessionId = "s-1",
      role = "assistant",
      kind = "text",
      content = "Releve fait : 12 cm.",
      toolName = "",
      toolInput = "",
      toolStatus = "",
      toolOutput = "",
      toolCallId = "",
      filePaths = emptyList(),
      durationMs = 0,
      createdAt = when0,
    )
    val schedule = Schedule(
      id = "t-1",
      title = "Veille du matin",
      prompt = "Releve les nouveautes",
      agent = "claude",
      projectId = "p-1",
      enabled = true,
      timingKind = "daily",
      time = "08:00",
      everyMinutes = 0,
      weekdays = listOf(1, 7),
      lastRunAt = when0,
      nextRunAt = when0,
      runCount = 2,
      lastSessionId = "s-1",
      folderMissing = false,
    )
    val run = ScheduleRun("r-1", "t-1", "s-1", "completed", "", "", when0, when0)
    val project = Project("p-1", "Jardin", "claude", "main")
    val assistantMessage = AssistantMessage("m-2", "assistant", "Releve fait", "Releve fait", when0, listOf(AssistantAction("list_sessions", true, "2 open", "")))
    // Every event but Other (which throws), through frame() and decode().
    val events = listOf<DaemonEvent>(
      DaemonEvent.Snapshot(
        sessions = listOf(session),
        approvals = listOf(approval),
        assistantMessages = listOf(assistantMessage),
        projects = listOf(project),
        schedules = listOf(schedule),
      ),
      DaemonEvent.SessionUpdated(session),
      DaemonEvent.SessionDeleted("s-1"),
      DaemonEvent.SessionMessage("s-1", chatMessage),
      DaemonEvent.StreamDelta("s-1", "Rele", done = false, thinking = true, reset = false),
      DaemonEvent.ApprovalCreated(approval),
      DaemonEvent.ApprovalResolved(approvalResolved),
      DaemonEvent.ScheduleUpdated(schedule),
      DaemonEvent.ScheduleDeleted("t-1"),
      DaemonEvent.ScheduleRunRecorded(run),
      DaemonEvent.ProjectUpdated(project),
      DaemonEvent.ProjectDeleted("p-1"),
      DaemonEvent.AssistantMessageArrived(assistantMessage),
      DaemonEvent.AssistantReplyDelta("Le jardin", reset = true),
      DaemonEvent.AssistantSpeak("sp-1", "Releve fait"),
      DaemonEvent.Notify("ThinnyTT", "Message d'essai"),
    )
    events.forEach { event -> factory.push(event) }
    assertEquals(16, frames.size)
    assertEquals(events, frames.map { frame -> DaemonEvent.decode(frame) })
  }
}
