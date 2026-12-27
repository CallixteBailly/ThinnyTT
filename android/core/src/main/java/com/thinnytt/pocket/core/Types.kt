package com.thinnytt.pocket.core

import java.time.Instant

/**
 * The types of the console as the phone reads them. Every decoder is lenient, as [Glance] is: a
 * missing field reads its empty value, a field of another type reads as missing, never a crash.
 * The daemon adds fields freely; it never drops one the phone reads (the contract test of the
 * daemon watches for that).
 */

/** One session as the lists of the phone show it (`SessionRecord` of the daemon). */
data class SessionSummary(
  val id: String,
  val title: String,
  val agent: String,
  val projectId: String,
  val projectName: String,
  /** The state as the daemon spells it: "idle", "running", "waiting_approval", "completed", "error", "archived". */
  val status: String,
  /** The last summary of the session: what the daemon kept of its last turn. */
  val summary: String,
  /** What the session is doing right now, in the words of its agent. */
  val progress: String,
  val model: String,
  /** "managed" or "discovered". */
  val origin: String,
  /** The mother of a subagent; empty for a main session. */
  val parentSessionId: String,
  /** When the owner closed the session; null while it is open. */
  val closedAt: Instant?,
  val lastActivityAt: Instant?,
  val statusSince: Instant?,
  val createdAt: Instant?,
  val costUsd: Double,
  val lastTurnMs: Long,
) {
  val isRunning: Boolean get() = status == "running"
  val isWaiting: Boolean get() = status == "waiting_approval"
  val isFailed: Boolean get() = status == "error"
  val isDone: Boolean get() = status == "completed"
  val isIdle: Boolean get() = status == "idle"

  /** A session is open while the owner has not closed or archived it. */
  val isOpen: Boolean get() = closedAt == null && status != "archived"

  /** A subagent hangs under a mother session: the lists of the phone hide it by default. */
  val isSubagent: Boolean get() = parentSessionId.isNotEmpty()

  /** The line of a list: the title, then the project when there is one. */
  val line: String get() = if (projectName.isEmpty()) title else "$title - $projectName"

  companion object {
    fun decode(values: Map<String, Any?>): SessionSummary {
      val reader = GlanceReader(values)
      return SessionSummary(
        id = reader.string("id"),
        title = reader.string("title"),
        agent = reader.string("agentType"),
        projectId = reader.string("projectId"),
        projectName = reader.string("projectName"),
        status = reader.string("status"),
        summary = reader.string("lastSummary"),
        progress = reader.string("progressText"),
        model = reader.string("model"),
        origin = reader.string("origin"),
        parentSessionId = reader.string("parentSessionId"),
        closedAt = reader.date("closedAt"),
        lastActivityAt = reader.date("lastActivityAt"),
        statusSince = reader.date("statusSince"),
        createdAt = reader.date("createdAt"),
        costUsd = reader.decimal("costUsd"),
        lastTurnMs = reader.whole("lastTurnMs"),
      )
    }
  }
}

/**
 * One message of a transcript (`SessionMessage` of the daemon): text, reasoning, a tool call or
 * its result, an error. The store omits the kind of a plain text, so an absent kind is the text
 * itself.
 */
data class ChatMessage(
  val id: String,
  val sessionId: String,
  /** "user", "assistant", "system" or "tool". */
  val role: String,
  /** "text", "thinking", "tool_call", "tool_result" or "error"; empty for a plain text. */
  val kind: String,
  val content: String,
  val toolName: String,
  /** What the tool was asked, as the agent wrote it. */
  val toolInput: String,
  /** "running" on a tool call, "success" or "failed" on its result. */
  val toolStatus: String,
  /** A short tool output or error message. */
  val toolOutput: String,
  /** Shared by a tool call and its tool result. */
  val toolCallId: String,
  /** The files read, edited or written by the tool. */
  val filePaths: List<String>,
  val durationMs: Long,
  val createdAt: Instant?,
) {
  val isUser: Boolean get() = role == "user"
  val isAssistantText: Boolean get() = role == "assistant" && (kind.isEmpty() || kind == "text")
  val isThinking: Boolean get() = kind == "thinking"
  val isToolCall: Boolean get() = kind == "tool_call"
  val isToolResult: Boolean get() = kind == "tool_result"
  val isToolFailed: Boolean get() = isToolResult && toolStatus == "failed"
  val isError: Boolean get() = kind == "error"

  companion object {
    fun decode(values: Map<String, Any?>): ChatMessage {
      val reader = GlanceReader(values)
      return ChatMessage(
        id = reader.string("id"),
        sessionId = reader.string("sessionId"),
        role = reader.string("role"),
        kind = reader.string("kind"),
        content = reader.string("content"),
        toolName = reader.string("toolName"),
        toolInput = reader.string("toolInput"),
        toolStatus = reader.string("toolStatus"),
        toolOutput = reader.string("toolOutput"),
        toolCallId = reader.string("toolCallId"),
        filePaths = reader.strings("filePaths"),
        durationMs = reader.whole("durationMs"),
        createdAt = reader.date("createdAt"),
      )
    }
  }
}

/** An approval that waits for the owner, or was decided (`ApprovalRequest` of the daemon). */
data class Approval(
  val id: String,
  val sessionId: String,
  val agent: String,
  val toolName: String,
  /** What the agent asks to do, in its words. */
  val description: String,
  /** What the tool would receive, as the daemon keeps it. */
  val payloadJson: String,
  /** "pending", "allowed" or "denied". */
  val status: String,
  val createdAt: Instant?,
) {
  val isPending: Boolean get() = status == "pending"

  companion object {
    fun decode(values: Map<String, Any?>): Approval {
      val reader = GlanceReader(values)
      return Approval(
        id = reader.string("id"),
        sessionId = reader.string("sessionId"),
        agent = reader.string("agentType"),
        toolName = reader.string("toolName"),
        description = reader.string("description"),
        payloadJson = reader.string("payloadJson"),
        status = reader.string("status"),
        createdAt = reader.date("createdAt"),
      )
    }
  }
}

/** The usage of a session: turns, tokens and cost. */
data class Usage(
  val turns: Int,
  val inputTokens: Long,
  val outputTokens: Long,
  val costUsd: Double,
)

/** A session whole, as `GET /api/sessions/:id` answers it. */
data class SessionDetail(
  val session: SessionSummary,
  val messages: List<ChatMessage>,
  val usage: Usage,
  /** The title of the mother of a subagent; empty for a main session. */
  val parentTitle: String,
) {
  companion object {
    /** Null when the body carries no session. */
    fun decode(values: Map<String, Any?>): SessionDetail? {
      val reader = GlanceReader(values)
      val session = reader.objectValue("session")?.let { SessionSummary.decode(it) } ?: return null
      val usage = GlanceReader(reader.objectValue("usage") ?: emptyMap())
      return SessionDetail(
        session = session,
        messages = reader.list("messages").map { ChatMessage.decode(it) },
        usage = Usage(usage.count("turns"), usage.whole("inputTokens"), usage.whole("outputTokens"), usage.decimal("costUsd")),
        parentTitle = reader.objectValue("parent")?.let { GlanceReader(it).string("title") } ?: "",
      )
    }
  }
}

/**
 * A scheduled task (`ScheduleRecord` of the daemon). The daemon spells four timings: a `once`
 * with its moment, an `every` with its minutes, a `daily` and a `weekly` with their local time,
 * the weekly with its ISO weekdays (1 is Monday, 7 is Sunday). The fields another timing does
 * not carry read empty.
 */
data class Schedule(
  val id: String,
  val title: String,
  val prompt: String,
  val agent: String,
  val projectId: String,
  val enabled: Boolean,
  /** "once", "every", "daily" or "weekly". */
  val timingKind: String,
  /** The local time of a daily or weekly task ("HH:mm"). */
  val time: String,
  val everyMinutes: Long,
  /** The ISO weekdays of a weekly task (1 is Monday, 7 is Sunday). */
  val weekdays: List<Int>,
  val lastRunAt: Instant?,
  val nextRunAt: Instant?,
  val runCount: Int,
  val lastSessionId: String,
  val folderMissing: Boolean,
) {
  companion object {
    fun decode(values: Map<String, Any?>): Schedule {
      val reader = GlanceReader(values)
      val timing = GlanceReader(reader.objectValue("timing") ?: emptyMap())
      return Schedule(
        id = reader.string("id"),
        title = reader.string("title"),
        prompt = reader.string("prompt"),
        agent = reader.string("agentType"),
        projectId = reader.string("projectId"),
        enabled = reader.flag("enabled"),
        timingKind = timing.string("kind"),
        time = timing.string("time"),
        everyMinutes = timing.whole("everyMinutes"),
        weekdays = timing.anyList("weekdays").filterIsInstance<Number>().map { it.toInt() },
        lastRunAt = reader.date("lastRunAt"),
        nextRunAt = reader.date("nextRunAt"),
        runCount = reader.count("runCount"),
        lastSessionId = reader.string("lastSessionId"),
        folderMissing = reader.flag("folderMissing"),
      )
    }
  }
}

/**
 * One run of a scheduled task (`ScheduleRun` of the daemon): delivered, skipped or failed.
 * "completed" says the order was delivered, not that the work ended. The reason ("manual",
 * "missed") tells why it left or did not; the daemon writes none on an ordinary run.
 */
data class ScheduleRun(
  val id: String,
  val scheduleId: String,
  val sessionId: String,
  /** "completed", "skipped" or "failed". "completed" says the order was delivered, not that the work ended. */
  val status: String,
  val reason: String,
  val error: String,
  val createdAt: Instant?,
  val endedAt: Instant?,
) {
  companion object {
    fun decode(values: Map<String, Any?>): ScheduleRun {
      val reader = GlanceReader(values)
      return ScheduleRun(
        id = reader.string("id"),
        scheduleId = reader.string("scheduleId"),
        sessionId = reader.string("sessionId"),
        status = reader.string("status"),
        reason = reader.string("reason"),
        error = reader.string("error"),
        createdAt = reader.date("createdAt"),
        endedAt = reader.date("endedAt"),
      )
    }
  }
}

/** A project as a new order picks it (`ProjectRecord` of the daemon). */
data class Project(
  val id: String,
  val name: String,
  val defaultAgent: String,
  val gitBranch: String,
) {
  companion object {
    fun decode(values: Map<String, Any?>): Project {
      val reader = GlanceReader(values)
      return Project(reader.string("id"), reader.string("name"), reader.string("defaultAgent"), reader.string("gitBranch"))
    }
  }
}

/** One action the assistant took for a reply (`AssistantActionResult` of the daemon). */
data class AssistantAction(val tool: String, val ok: Boolean, val summary: String, val sessionId: String) {
  companion object {
    fun decode(values: Map<String, Any?>): AssistantAction {
      val reader = GlanceReader(values)
      return AssistantAction(reader.string("tool"), reader.flag("ok"), reader.string("summary"), reader.string("sessionId"))
    }
  }
}

/** One message of the thread of the assistant (`AssistantMessage` of the daemon). */
data class AssistantMessage(
  val id: String,
  /** "user" or "assistant". */
  val role: String,
  val text: String,
  /** What the voice reads aloud, when the daemon wrote it apart. */
  val speechText: String,
  val createdAt: Instant?,
  val actions: List<AssistantAction>,
) {
  val isUser: Boolean get() = role == "user"

  companion object {
    fun decode(values: Map<String, Any?>): AssistantMessage {
      val reader = GlanceReader(values)
      return AssistantMessage(
        id = reader.string("id"),
        role = reader.string("role"),
        text = reader.string("text"),
        speechText = reader.string("speechText"),
        createdAt = reader.date("createdAt"),
        actions = reader.list("actions").map { AssistantAction.decode(it) },
      )
    }
  }
}

/** The answer of `POST /api/assistant/message`. */
data class AssistantReply(
  val speakId: String,
  val messageId: String,
  val replyText: String,
  val speechText: String,
  val language: String,
  val message: AssistantMessage?,
) {
  companion object {
    /** Null when the body carries no text. */
    fun decode(values: Map<String, Any?>): AssistantReply? {
      val reader = GlanceReader(values)
      val text = reader.text("replyText") ?: return null
      return AssistantReply(
        speakId = reader.string("speakId"),
        messageId = reader.string("messageId"),
        replyText = text,
        speechText = reader.string("speechText"),
        language = reader.string("language"),
        message = reader.objectValue("message")?.let { AssistantMessage.decode(it) },
      )
    }
  }
}

/** What a new order carries: the order, and what the owner picked. */
data class NewOrder(
  val prompt: String,
  val projectId: String?,
  val agentType: String?,
  val title: String?,
) {
  /** The body of `POST /api/sessions`: what was picked alone, so the daemon fills the rest with its defaults. */
  val body: Map<String, Any?>
    get() = mapOf("prompt" to prompt) +
      (projectId?.let { mapOf("projectId" to it) } ?: emptyMap()) +
      (agentType?.let { mapOf("agentType" to it) } ?: emptyMap()) +
      (title?.takeIf { it.isNotBlank() }?.let { mapOf("title" to it.trim()) } ?: emptyMap())
}

/** What the owner answers to an approval. */
enum class ApprovalDecision(val word: String) {
  ALLOW("allow"),
  DENY("deny"),
}

/**
 * A frame of the daemon, decoded. Every frame is `{ type, payload }`; a frame of a type nobody
 * reads here, or one that is not JSON, reads as [DaemonEvent.Other] and is never a failure. It
 * lives in this file because the tests of the console decode the frames of the link already;
 * the task of the link builds its socket beside it.
 */
sealed class DaemonEvent {
  data class Snapshot(
    val sessions: List<SessionSummary>,
    val approvals: List<Approval>,
    val assistantMessages: List<AssistantMessage>,
    val projects: List<Project>,
    val schedules: List<Schedule>,
  ) : DaemonEvent()

  data class SessionUpdated(val session: SessionSummary) : DaemonEvent()
  data class SessionDeleted(val id: String) : DaemonEvent()
  data class SessionMessage(val sessionId: String, val message: ChatMessage) : DaemonEvent()

  /** A piece of the live text of a session at work; `thinking` says it is reasoning. `done` and `reset` empty the buffer. */
  data class StreamDelta(val sessionId: String, val delta: String, val done: Boolean, val thinking: Boolean, val reset: Boolean) : DaemonEvent()

  data class ApprovalCreated(val approval: Approval) : DaemonEvent()
  data class ApprovalResolved(val approval: Approval) : DaemonEvent()
  data class ScheduleUpdated(val schedule: Schedule) : DaemonEvent()
  data class ScheduleDeleted(val id: String) : DaemonEvent()
  data class ScheduleRunRecorded(val run: ScheduleRun) : DaemonEvent()
  data class ProjectUpdated(val project: Project) : DaemonEvent()
  data class ProjectDeleted(val id: String) : DaemonEvent()
  data class AssistantMessageArrived(val message: AssistantMessage) : DaemonEvent()

  /** A piece of the reply of the assistant as it leaves the model; `reset` starts the buffer over. */
  data class AssistantReplyDelta(val delta: String, val reset: Boolean) : DaemonEvent()

  /** The reply whole, with what the voice reads aloud. */
  data class AssistantSpeak(val speakId: String, val speechText: String) : DaemonEvent()

  /** A message the daemon sent to this phone alone. */
  data class Notify(val title: String, val body: String) : DaemonEvent()

  data class Other(val type: String) : DaemonEvent()

  /**
   * The frame the daemon would send for this event, so the tests push it back into a link
   * (`ScriptedLink.push`). Every field the decoders read is written back under the key the
   * daemon uses, so the frame reads again to the same event. An event of [Other] throws
   * instead: a test does not send a frame of a type nobody reads.
   */
  fun frame(): String {
    return when (this) {
      is Snapshot -> frameOf(
        "snapshot",
        mapOf(
          "sessions" to sessions.map { it.encode() },
          "approvals" to approvals.map { it.encode() },
          "assistantMessages" to assistantMessages.map { it.encode() },
          "projects" to projects.map { it.encode() },
          "schedules" to schedules.map { it.encode() },
        ),
      )
      is SessionUpdated -> frameOf("session.updated", session.encode())
      is SessionDeleted -> frameOf("session.deleted", mapOf("id" to id))
      is SessionMessage -> frameOf("session.message", message.encode())
      is StreamDelta -> {
        val payload = LinkedHashMap<String, Any?>()
        payload["sessionId"] = sessionId
        payload["delta"] = delta
        payload["done"] = done
        if (thinking) {
          payload["kind"] = "thinking"
        }
        if (reset) {
          payload["reset"] = true
        }
        frameOf("session.stream_delta", payload)
      }
      is ApprovalCreated -> frameOf("approval.created", approval.encode())
      is ApprovalResolved -> frameOf("approval.resolved", approval.encode())
      is ScheduleUpdated -> frameOf("schedule.updated", schedule.encode())
      is ScheduleDeleted -> frameOf("schedule.deleted", mapOf("id" to id))
      is ScheduleRunRecorded -> frameOf("schedule.run_recorded", run.encode())
      is ProjectUpdated -> frameOf("project.updated", project.encode())
      is ProjectDeleted -> frameOf("project.deleted", mapOf("id" to id))
      is AssistantMessageArrived -> frameOf("assistant.message", message.encode())
      is AssistantReplyDelta -> {
        val payload = LinkedHashMap<String, Any?>()
        payload["delta"] = delta
        if (reset) {
          payload["reset"] = true
        }
        frameOf("assistant.reply_delta", payload)
      }
      is AssistantSpeak -> frameOf("assistant.speak", mapOf("speakId" to speakId, "speechText" to speechText))
      is Notify -> frameOf("notify", mapOf("title" to title, "body" to body))
      is Other -> throw IllegalStateException("a test does not send a frame of the type \"$type\"")
    }
  }

  companion object {
    /** Decodes one frame. A frame that is not JSON, or without a type, reads as `Other("unreadable")`. */
    @Suppress("UNCHECKED_CAST")
    fun decode(text: String): DaemonEvent {
      val parsed = Json.parseOrNull(text) as? Map<String, Any?> ?: return Other("unreadable")
      val type = parsed["type"] as? String ?: return Other("unreadable")
      return decode(type, parsed["payload"])
    }

    @Suppress("UNCHECKED_CAST")
    private fun decode(type: String, payload: Any?): DaemonEvent {
      val values = payload as? Map<String, Any?>
      val reader = GlanceReader(values ?: emptyMap())
      return when (type) {
        "snapshot" -> values?.let {
          Snapshot(
            sessions = reader.list("sessions").map { SessionSummary.decode(it) },
            approvals = reader.list("approvals").map { Approval.decode(it) },
            assistantMessages = reader.list("assistantMessages").map { AssistantMessage.decode(it) },
            projects = reader.list("projects").map { Project.decode(it) },
            schedules = reader.list("schedules").map { Schedule.decode(it) },
          )
        } ?: Other(type)
        "session.updated" -> values?.let { SessionUpdated(SessionSummary.decode(it)) } ?: Other(type)
        "session.deleted" -> SessionDeleted(reader.string("id"))
        "session.message" -> values?.let { SessionMessage(GlanceReader(it).string("sessionId"), ChatMessage.decode(it)) } ?: Other(type)
        "session.stream_delta" -> StreamDelta(
          sessionId = reader.string("sessionId"),
          delta = reader.string("delta"),
          done = reader.flag("done"),
          thinking = reader.string("kind") == "thinking",
          reset = reader.flag("reset"),
        )
        "approval.created" -> values?.let { ApprovalCreated(Approval.decode(it)) } ?: Other(type)
        "approval.resolved" -> values?.let { ApprovalResolved(Approval.decode(it)) } ?: Other(type)
        "schedule.updated" -> values?.let { ScheduleUpdated(Schedule.decode(it)) } ?: Other(type)
        "schedule.deleted" -> ScheduleDeleted(reader.string("id"))
        "schedule.run_recorded" -> values?.let { ScheduleRunRecorded(ScheduleRun.decode(it)) } ?: Other(type)
        "project.updated" -> values?.let { ProjectUpdated(Project.decode(it)) } ?: Other(type)
        "project.deleted" -> ProjectDeleted(reader.string("id"))
        "assistant.message" -> values?.let { AssistantMessageArrived(AssistantMessage.decode(it)) } ?: Other(type)
        "assistant.reply_delta" -> AssistantReplyDelta(reader.string("delta"), reader.flag("reset"))
        "assistant.speak" -> AssistantSpeak(reader.string("speakId"), reader.string("speechText"))
        "notify" -> Notify(reader.string("title"), reader.string("body"))
        else -> Other(type)
      }
    }
  }
}

/**
 * One frame: the type and its payload, written as the daemon writes them.
 */
private fun frameOf(type: String, payload: Any?): String {
  return Json.write(linkedMapOf("type" to type, "payload" to payload))
}

// The writers of the records a frame carries. Each one writes back exactly the keys its
// decoder reads, so a frame built by [DaemonEvent.frame] decodes to the same event.

private fun SessionSummary.encode(): Map<String, Any?> = linkedMapOf(
  "id" to id,
  "title" to title,
  "agentType" to agent,
  "projectId" to projectId,
  "projectName" to projectName,
  "status" to status,
  "lastSummary" to summary,
  "progressText" to progress,
  "model" to model,
  "origin" to origin,
  "parentSessionId" to parentSessionId,
  "closedAt" to closedAt,
  "lastActivityAt" to lastActivityAt,
  "statusSince" to statusSince,
  "createdAt" to createdAt,
  "costUsd" to costUsd,
  "lastTurnMs" to lastTurnMs,
)

private fun ChatMessage.encode(): Map<String, Any?> = linkedMapOf(
  "id" to id,
  "sessionId" to sessionId,
  "role" to role,
  "kind" to kind,
  "content" to content,
  "toolName" to toolName,
  "toolInput" to toolInput,
  "toolStatus" to toolStatus,
  "toolOutput" to toolOutput,
  "toolCallId" to toolCallId,
  "filePaths" to filePaths,
  "durationMs" to durationMs,
  "createdAt" to createdAt,
)

private fun Approval.encode(): Map<String, Any?> = linkedMapOf(
  "id" to id,
  "sessionId" to sessionId,
  "agentType" to agent,
  "toolName" to toolName,
  "description" to description,
  "payloadJson" to payloadJson,
  "status" to status,
  "createdAt" to createdAt,
)

private fun Schedule.encode(): Map<String, Any?> = linkedMapOf(
  "id" to id,
  "title" to title,
  "prompt" to prompt,
  "agentType" to agent,
  "projectId" to projectId,
  "enabled" to enabled,
  "timing" to linkedMapOf(
    "kind" to timingKind,
    "time" to time,
    "everyMinutes" to everyMinutes,
    "weekdays" to weekdays,
  ),
  "lastRunAt" to lastRunAt,
  "nextRunAt" to nextRunAt,
  "runCount" to runCount,
  "lastSessionId" to lastSessionId,
  "folderMissing" to folderMissing,
)

private fun ScheduleRun.encode(): Map<String, Any?> = linkedMapOf(
  "id" to id,
  "scheduleId" to scheduleId,
  "sessionId" to sessionId,
  "status" to status,
  "reason" to reason,
  "error" to error,
  "createdAt" to createdAt,
  "endedAt" to endedAt,
)

private fun Project.encode(): Map<String, Any?> = linkedMapOf(
  "id" to id,
  "name" to name,
  "defaultAgent" to defaultAgent,
  "gitBranch" to gitBranch,
)

private fun AssistantAction.encode(): Map<String, Any?> = linkedMapOf(
  "tool" to tool,
  "ok" to ok,
  "summary" to summary,
  "sessionId" to sessionId,
)

private fun AssistantMessage.encode(): Map<String, Any?> = linkedMapOf(
  "id" to id,
  "role" to role,
  "text" to text,
  "speechText" to speechText,
  "createdAt" to createdAt,
  "actions" to actions.map { it.encode() },
)
