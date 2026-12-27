package com.thinnytt.pocket.app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import com.thinnytt.pocket.core.Approval
import com.thinnytt.pocket.core.ScheduleRun
import com.thinnytt.pocket.core.SessionSummary

/** The value of the extra `page` of a notice whose tap opens the page of a session. */
const val PAGE_SESSION = "session"

/** The value of the extra `page` of an intent whose tap opens the new order. */
const val PAGE_NEW_ORDER = "new_order"

/** The value of the extra `page` of an intent whose tap opens the tab of the sessions. */
const val PAGE_SESSIONS = "sessions"

/** The value of the extra `page` of an intent whose tap opens the tab of the tasks. */
const val PAGE_TASKS = "tasks"

/** The key of the notice of an approval: one alone per approval, shared by the rules and by the receiver that cancels it. */
fun approvalKey(approvalId: String): String = "$approvalId|approval"

/** A notification to post. */
data class Notice(
  /** What tells the same news apart: `sessionId|kind`. */
  val key: String,
  val channel: String,
  val title: String,
  /** One line. Never a transcript, never the text of a tool. */
  val body: String,
  /** The page the tap opens: "session" with [sessionId], or null. */
  val page: String? = null,
  val sessionId: String? = null,
  /** Set for an approval: the notification carries the actions Allow and Deny. */
  val approvalId: String? = null,
)

/**
 * The words of a notification, given by the application: the rules stay pure. The two words
 * of a title ([sessionTitleFallback], [approvalTitle]) come from the resources as well: the
 * rules name a session and an approval without holding a Context of their own.
 */
interface NoticeWords {
  fun sessionEnded(title: String): String
  fun sessionFailed(title: String): String
  fun approvalWaiting(tool: String, sessionTitle: String): String
  fun taskFailed(title: String): String

  /** The title of a session without one: `notice_session_title_fallback`. */
  fun sessionTitleFallback(): String

  /** The title of an approval notice: `notice_approval_title`. */
  fun approvalTitle(): String
}

/**
 * The decision to notify, pure: the same key is told once. The keys told are kept in memory,
 * the last [limit] of them. Guarded: the models call from their coroutines, and two calls at
 * once must neither double-tell a key nor corrupt the set.
 */
class NoticeRules(private val words: NoticeWords, private val limit: Int = 256) {

  /** The keys told so far, in their order of arrival. */
  private val toldKeys = LinkedHashSet<String>()

  /** The messages told so far: each one is a news of its own, never deduped. */
  private var messages = 0

  /** How many keys are told now, for the tests. */
  val told: Int
    get() = synchronized(toldKeys) { toldKeys.size }

  /**
   * A turn that ended: told once per session, on the channel of the sessions. The tap opens
   * the session. The title is the title of the session, its project when the title is blank,
   * or the word of a session without one.
   */
  fun turnEnded(session: SessionSummary): Notice? {
    if (!session.isDone && !session.isFailed) {
      return null
    }
    val key = "${session.id}|ended"
    if (!remember(key)) {
      return null
    }
    val title = session.title.ifBlank { session.projectName.ifBlank { words.sessionTitleFallback() } }
    val body = if (session.isFailed) words.sessionFailed(title) else words.sessionEnded(title)
    return Notice(key, NoticeChannels.SESSIONS, title, body, page = PAGE_SESSION, sessionId = session.id)
  }

  /**
   * An approval that waits: told once, with the name of the tool and the title of the
   * session, and nothing of the description or of the payload of the tool. A session that
   * is not in the list yet carries the fallback word, never a blank where its title should
   * be.
   */
  fun approvalWaiting(approval: Approval, sessionTitle: String): Notice? {
    val key = approvalKey(approval.id)
    if (!remember(key)) {
      return null
    }
    return Notice(
      key,
      NoticeChannels.APPROVALS,
      words.approvalTitle(),
      words.approvalWaiting(approval.toolName, sessionTitle.ifBlank { words.sessionTitleFallback() }),
      page = PAGE_SESSION,
      sessionId = approval.sessionId,
      approvalId = approval.id,
    )
  }

  /** A run of a task that failed: told once per run, with the title of the task alone. */
  fun taskRunFailed(run: ScheduleRun, title: String): Notice? {
    val key = "${run.id}|task"
    if (!remember(key)) {
      return null
    }
    return Notice(key, NoticeChannels.TASKS, title, words.taskFailed(title))
  }

  /**
   * A message of the daemon: told every time, each one is a news of its own. The counter
   * moves under the same lock as the keys: two messages at once would otherwise share a key
   * and a notification id, and one would replace the other.
   */
  fun message(title: String, body: String): Notice {
    synchronized(toldKeys) {
      messages += 1
      return Notice("message|$messages", NoticeChannels.LINK, title, body)
    }
  }

  /** Records a key: true when it was not told yet. Guarded, and bounded to the last [limit]. */
  private fun remember(key: String): Boolean {
    synchronized(toldKeys) {
      if (!toldKeys.add(key)) {
        return false
      }
      while (toldKeys.size > limit) {
        toldKeys.remove(toldKeys.first())
      }
      return true
    }
  }
}

/** The four channels of the notifications of the application. */
object NoticeChannels {
  const val SESSIONS = "sessions"
  const val APPROVALS = "approvals"
  const val TASKS = "tasks"
  const val LINK = "link"

  /** Creates the four channels once. Their importance: APPROVALS high (a sound), the others low (no sound). */
  fun create(context: Context) {
    val manager = context.getSystemService(NotificationManager::class.java)
    manager.createNotificationChannel(
      NotificationChannel(SESSIONS, context.getString(R.string.channel_sessions), NotificationManager.IMPORTANCE_LOW),
    )
    manager.createNotificationChannel(
      NotificationChannel(APPROVALS, context.getString(R.string.channel_approvals), NotificationManager.IMPORTANCE_HIGH),
    )
    manager.createNotificationChannel(
      NotificationChannel(TASKS, context.getString(R.string.channel_tasks), NotificationManager.IMPORTANCE_LOW),
    )
    manager.createNotificationChannel(
      NotificationChannel(LINK, context.getString(R.string.channel_link), NotificationManager.IMPORTANCE_LOW),
    )
  }
}
