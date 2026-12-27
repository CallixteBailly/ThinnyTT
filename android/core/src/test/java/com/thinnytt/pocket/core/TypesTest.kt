package com.thinnytt.pocket.core

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The specimens the daemon wrote (packages/daemon/tests/pocket-contract.test.ts): read by the real decoders. */
class TypesTest {

  private fun specimenText(name: String): String {
    val file = File("src/test/resources/daemon/$name")
    assertTrue("the specimen $name is missing: run the contract test of the daemon", file.exists())
    return file.readText()
  }

  private fun values(name: String): Map<String, Any?> = Json.parse(specimenText(name)) as Map<String, Any?>

  private fun list(name: String, key: String): List<Map<String, Any?>> = GlanceReader(values(name)).list(key)

  @Test
  fun theSessionsOfTheSpecimenDecode() {
    val sessions = list("sessions.json", "sessions").map { SessionSummary.decode(it) }
    assertTrue(sessions.isNotEmpty())
    val garden = sessions.first { it.title == "Veille du jardin" }
    assertEquals("claude", garden.agent)
    assertEquals("Jardin", garden.projectName)
    assertFalse(garden.isSubagent)
    assertFalse(garden.isRunning)
    assertTrue(sessions.none { it.title.isEmpty() })
    assertTrue(sessions.all { it.id.isNotEmpty() })
    // The normalizer gives every distinct identifier its own placeholder: the two rows of
    // the list carry their own id, so a key on a row of the screen keeps its own session.
    assertEquals(sessions.size, sessions.map { it.id }.toSet().size)
  }

  @Test
  fun theDetailDecodesItsMessagesOfEveryKind() {
    val detail = SessionDetail.decode(values("session-detail.json")) ?: throw AssertionError("no session in the specimen")
    assertEquals("Veille du jardin", detail.session.title)
    assertTrue(detail.messages.any { it.isUser })
    assertTrue(detail.messages.any { it.isAssistantText })
    assertTrue(detail.messages.any { it.isThinking })
    val call = detail.messages.first { it.isToolCall }
    val result = detail.messages.first { it.isToolResult }
    // The daemon writes one identifier per row: the toolCallId of the call and the one of
    // its result are two values of the detail (the shared "<id>" of the first specimens
    // masked it), and both stay readable beside the distinct id of every message.
    assertTrue(call.toolCallId.isNotEmpty())
    assertTrue(result.toolCallId.isNotEmpty())
    assertTrue(call.toolCallId != result.toolCallId)
    assertEquals(detail.messages.size, detail.messages.map { it.id }.toSet().size)
    assertEquals("search", call.toolName)
    assertEquals("success", result.toolStatus)
    // The daemon keeps the final state on the row of the call itself: the capture came after
    // the tool ended, so the call reads "success" and not "running".
    assertEquals("success", call.toolStatus)
    assertTrue(detail.messages.all { it.sessionId == detail.session.id })
    // The scenario of the contract is served without a model, so the usage counts no turn:
    // what the test proves is that the block reads whole, whatever the count is.
    assertEquals(0, detail.usage.turns)
  }

  @Test
  fun theSnapshotCarriesTheApprovals() {
    val snapshot = DaemonEvent.decode("""{"type":"snapshot","payload":${specimenText("snapshot.json")}}""")
    val carried = snapshot as DaemonEvent.Snapshot
    // The capture follows the scenario, so the first frame carries what the scenario left
    // behind: the two sessions it ran, the two approvals it decided (both allowed, none
    // pending), the two messages of the thread of the assistant, the project and the task
    // it used.
    assertEquals(2, carried.sessions.size)
    assertTrue(carried.sessions.all { it.projectName == "Jardin" })
    assertEquals(2, carried.approvals.size)
    assertTrue(carried.approvals.all { it.status == "allowed" })
    assertEquals(0, carried.approvals.count { it.isPending })
    assertEquals(2, carried.assistantMessages.size)
    assertTrue(carried.projects.any { it.name == "Jardin" })
    assertEquals(1, carried.schedules.size)
    assertEquals("Veille du matin", carried.schedules.single().title)
  }

  @Test
  fun theSchedulesAndTheirRunsDecode() {
    val schedules = list("schedules.json", "schedules").map { Schedule.decode(it) }
    val morning = schedules.first { it.title == "Veille du matin" }
    assertEquals("daily", morning.timingKind)
    assertEquals("08:00", morning.time)
    assertEquals("claude", morning.agent)
    assertTrue(morning.enabled)
    assertEquals(1, morning.runCount)
    val runs = list("schedule-runs.json", "runs").map { ScheduleRun.decode(it) }
    // One answer of the daemon is one document, and one document is one registry of
    // placeholders: the id of the run and the id of its schedule are two distinct values
    // of schedule-runs.json, whatever the schedules.json document gave its schedule.
    assertEquals("<id>", runs.single().id)
    assertEquals("<id-2>", runs.single().scheduleId)
    assertEquals("completed", runs.single().status)
  }

  @Test
  fun theProjectsDecode() {
    val projects = list("projects.json", "projects").map { Project.decode(it) }
    assertEquals("Jardin", projects.single().name)
    assertEquals("claude", projects.single().defaultAgent)
  }

  @Test
  fun everyFrameOfTheLinkDecodesToItsEvent() {
    val frames = Json.parse(specimenText("ws-events.json")) as List<Map<String, Any?>>
    assertTrue(frames.size >= 10)
    val events = frames.map { DaemonEvent.decode(Json.write(it)) }
    assertEquals(frames.map { it["type"] }, events.map { typeOf(it) })
    val notify = events.filterIsInstance<DaemonEvent.Notify>().single()
    assertEquals("ThinnyTT", notify.title)
    // The first piece of live text of the specimen is the reasoning of the agent; the pieces
    // told by the contract itself come at the end.
    val delta = events.filterIsInstance<DaemonEvent.StreamDelta>().first()
    assertEquals("Le capteur repond par le fichier du matin.", delta.delta)
    assertFalse(delta.done)
    assertTrue(delta.thinking)
    // The specimen carries the resets of the buffer too: a piece marked reset starts the
    // text of the stream over.
    assertTrue(events.filterIsInstance<DaemonEvent.StreamDelta>().any { it.reset })
    // The link carries the order of the owner and the reply of the assistant: the last one is
    // the reply, with one action the assistant took.
    val told = events.filterIsInstance<DaemonEvent.AssistantMessageArrived>().last()
    assertEquals("assistant", told.message.role)
    assertEquals(1, told.message.actions.size)
    assertEquals(
      "État : 2 session(s) ouverte(s) (0 en cours), 1 routine(s) active(s), \$0.00 dépensés ce mois, 0 souvenir(s), 0 règle(s).",
      told.message.text,
    )
    assertTrue(events.filterIsInstance<DaemonEvent.ApprovalResolved>().isNotEmpty())
  }

  @Test
  fun theAssistantReplyDecodes() {
    val reply = AssistantReply.decode(values("assistant-reply.json")) ?: throw AssertionError("no reply")
    assertEquals(
      "État : 2 session(s) ouverte(s) (0 en cours), 1 routine(s) active(s), \$0.00 dépensés ce mois, 0 souvenir(s), 0 règle(s).",
      reply.replyText,
    )
    assertEquals("fr", reply.language)
    assertNotNull(reply.message)
  }

  @Test
  fun aSnapshotBuiltByHandCarriesEveryList() {
    // The captured specimen holds no approval that still waits: this frame assembled by hand
    // from the other specimens proves a snapshot reads whole too when one approval is still
    // pending among the decided ones.
    val payload = mapOf(
      "sessions" to values("sessions.json")["sessions"],
      "approvals" to listOf(
        mapOf(
          "id" to "a-1", "sessionId" to "s-1", "agentType" to "claude", "toolName" to "Bash",
          "description" to "Lire le capteur du jardin", "payloadJson" to "{\"command\":\"cat niveau.txt\"}",
          "status" to "pending", "createdAt" to "2026-01-01T00:00:00.000Z",
        ),
        mapOf(
          "id" to "a-2", "sessionId" to "s-1", "agentType" to "claude", "toolName" to "Bash",
          "description" to "Ecrire le releve", "payloadJson" to "{}",
          "status" to "allowed", "createdAt" to "2026-01-01T00:00:00.000Z",
        ),
      ),
      "assistantMessages" to listOf(values("assistant-message.json")),
      "projects" to values("projects.json")["projects"],
      "schedules" to values("schedules.json")["schedules"],
    )
    val carried = DaemonEvent.decode(Json.write(mapOf("type" to "snapshot", "payload" to payload))) as DaemonEvent.Snapshot
    assertEquals(2, carried.sessions.size)
    assertEquals(2, carried.approvals.size)
    assertEquals(1, carried.approvals.count { it.isPending })
    assertEquals(1, carried.assistantMessages.size)
    assertEquals(1, carried.projects.size)
    assertEquals(1, carried.schedules.size)
    assertEquals("Veille du matin", carried.schedules.single().title)
  }

  @Test
  fun everyTimingOfATaskDecodesItsFields() {
    val once = Schedule.decode(
      Json.parse("""{"id":"t-1","title":"Une fois","timing":{"kind":"once","at":"2026-01-01T00:00:00.000Z"}}""") as Map<String, Any?>,
    )
    assertEquals("once", once.timingKind)
    assertEquals("", once.time)
    assertEquals(0L, once.everyMinutes)
    assertTrue(once.weekdays.isEmpty())
    val every = Schedule.decode(
      Json.parse("""{"id":"t-2","title":"Chaque heure","timing":{"kind":"every","everyMinutes":60}}""") as Map<String, Any?>,
    )
    assertEquals("every", every.timingKind)
    assertEquals(60L, every.everyMinutes)
    assertEquals("", every.time)
    assertTrue(every.weekdays.isEmpty())
    val weekly = Schedule.decode(
      Json.parse("""{"id":"t-3","title":"Le lundi matin","timing":{"kind":"weekly","weekdays":[1],"time":"08:00"}}""") as Map<String, Any?>,
    )
    assertEquals("weekly", weekly.timingKind)
    assertEquals(listOf(1), weekly.weekdays)
    assertEquals("08:00", weekly.time)
  }

  @Test
  fun aRunCarriesItsReasonWhenTheDaemonWritesOne() {
    val manual = ScheduleRun.decode(
      Json.parse("""{"id":"r-1","scheduleId":"t-1","status":"completed","reason":"manual","createdAt":"2026-01-01T00:00:00.000Z"}""") as Map<String, Any?>,
    )
    assertEquals("manual", manual.reason)
    val missed = ScheduleRun.decode(
      Json.parse("""{"id":"r-2","scheduleId":"t-1","status":"skipped","reason":"missed"}""") as Map<String, Any?>,
    )
    assertEquals("missed", missed.reason)
    assertEquals("skipped", missed.status)
  }

  @Test
  fun aMessageWithoutKindReadsAsTheTextOfTheAssistant() {
    // The store omits the kind of a plain text: the absence is the text itself.
    val message = ChatMessage.decode(
      Json.parse("""{"id":"m-1","sessionId":"s-1","role":"assistant","content":"Releve fait : 12 cm."}""") as Map<String, Any?>,
    )
    assertEquals("", message.kind)
    assertTrue(message.isAssistantText)
  }

  @Test
  fun aMissingFieldReadsItsEmptyValueNeverACrash() {
    val session = SessionSummary.decode(mapOf("id" to "s-1"))
    assertEquals("", session.title)
    assertEquals(0.0, session.costUsd, 0.0)
    assertFalse(session.isRunning)
    assertTrue(session.isOpen)
    val message = ChatMessage.decode(mapOf("content" to "x"))
    assertEquals("", message.kind)
    assertTrue(message.filePaths.isEmpty())
    assertTrue(message.isAssistantText.not())
    val schedule = Schedule.decode(mapOf("timing" to mapOf("kind" to "every", "everyMinutes" to 30L)))
    assertEquals("every", schedule.timingKind)
    assertEquals(30L, schedule.everyMinutes)
    assertTrue(schedule.weekdays.isEmpty())
    val weekly = Schedule.decode(mapOf("timing" to mapOf("kind" to "weekly", "weekdays" to listOf(1L, 3L), "time" to "08:00")))
    assertEquals(listOf(1, 3), weekly.weekdays)
    assertNull(SessionDetail.decode(mapOf("messages" to emptyList<Any?>())))
  }

  private fun typeOf(event: DaemonEvent): String = when (event) {
    is DaemonEvent.Snapshot -> "snapshot"
    is DaemonEvent.SessionUpdated -> "session.updated"
    is DaemonEvent.SessionDeleted -> "session.deleted"
    is DaemonEvent.SessionMessage -> "session.message"
    is DaemonEvent.StreamDelta -> "session.stream_delta"
    is DaemonEvent.ApprovalCreated -> "approval.created"
    is DaemonEvent.ApprovalResolved -> "approval.resolved"
    is DaemonEvent.ScheduleUpdated -> "schedule.updated"
    is DaemonEvent.ScheduleDeleted -> "schedule.deleted"
    is DaemonEvent.ScheduleRunRecorded -> "schedule.run_recorded"
    is DaemonEvent.ProjectUpdated -> "project.updated"
    is DaemonEvent.ProjectDeleted -> "project.deleted"
    is DaemonEvent.AssistantMessageArrived -> "assistant.message"
    is DaemonEvent.AssistantReplyDelta -> "assistant.reply_delta"
    is DaemonEvent.AssistantSpeak -> "assistant.speak"
    is DaemonEvent.Notify -> "notify"
    is DaemonEvent.Other -> event.type
  }
}
