package com.thinnytt.pocket.app

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.thinnytt.pocket.core.Approval
import com.thinnytt.pocket.core.ScheduleRun
import com.thinnytt.pocket.core.SessionSummary

/** The name of the extra of a content intent that says which page to open. */
const val EXTRA_PAGE = "page"

/** The name of the extra of a content intent that says which session to open. */
const val EXTRA_ID = "id"

/** The words of a notice, read from the resources of the application. */
private class ResourceNoticeWords(private val context: Context) : NoticeWords {
  override fun sessionEnded(title: String): String = context.getString(R.string.notice_session_ended, title)
  override fun sessionFailed(title: String): String = context.getString(R.string.notice_session_failed, title)
  override fun approvalWaiting(tool: String, sessionTitle: String): String {
    return context.getString(R.string.notice_approval_text, tool, sessionTitle)
  }

  override fun taskFailed(title: String): String = context.getString(R.string.notice_task_failed, title)
  override fun sessionTitleFallback(): String = context.getString(R.string.notice_session_title_fallback)
  override fun approvalTitle(): String = context.getString(R.string.notice_approval_title)
}

/**
 * Posts what the rules answer, unless the application is in front or the kind is off in the
 * preferences. The builder receives the words of the notice alone: never the token of the
 * device, never a transcript, never the text of a tool.
 */
class AndroidNotifier(
  context: Context,
  private val prefs: AppPrefs,
  /** True while the activity is resumed. */
  private val inFront: () -> Boolean,
) : Notifier {

  /** The context of the process: a notice outlives the screen that told it. */
  private val appContext: Context = context.applicationContext

  private val rules = NoticeRules(ResourceNoticeWords(appContext))

  override fun turnEnded(session: SessionSummary) {
    post(rules.turnEnded(session) ?: return)
  }

  override fun approvalWaiting(approval: Approval, sessionTitle: String) {
    post(rules.approvalWaiting(approval, sessionTitle) ?: return)
  }

  override fun taskRunFailed(run: ScheduleRun, title: String) {
    post(rules.taskRunFailed(run, title) ?: return)
  }

  override fun message(title: String, body: String) {
    post(rules.message(title, body))
  }

  override fun approvalAnswered(approvalId: String) {
    cancel(approvalKey(approvalId))
  }

  /** Posts one notice, unless the application is in front or its kind is off. */
  fun post(notice: Notice) {
    if (inFront() || !kindOn(notice.channel)) {
      return
    }
    postUnguarded(notice)
  }

  /**
   * Posts a notice without the guards of [post]: the answer of an action the owner took from
   * a notification always gets its words, whatever the front or the kind. The builder
   * receives the words of the notice alone, as [post] does: never the token of the device.
   */
  fun postUnguarded(notice: Notice) {
    val intent = Intent(appContext, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
    notice.page?.let { intent.putExtra(EXTRA_PAGE, it) }
    notice.sessionId?.let { intent.putExtra(EXTRA_ID, it) }
    val content = PendingIntent.getActivity(
      appContext,
      notice.key.hashCode(),
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val notification = NotificationCompat.Builder(appContext, notice.channel)
      .setSmallIcon(R.drawable.ic_launcher)
      .setContentTitle(notice.title)
      .setContentText(notice.body)
      .setContentIntent(content)
      // An approval carries the two actions: Allow and Deny, sent to the receiver. The name
      // of the tool, the payload and the description never reach the actions.
      .apply {
        if (notice.approvalId != null) {
          addAction(0, appContext.getString(R.string.approval_allow), actionIntent(ApprovalActionReceiver.ACTION_ALLOW, notice))
          addAction(0, appContext.getString(R.string.approval_deny), actionIntent(ApprovalActionReceiver.ACTION_DENY, notice))
        }
      }
      .setAutoCancel(true)
      .build()
    try {
      NotificationManagerCompat.from(appContext).notify(notice.key.hashCode(), notification)
    } catch (failure: SecurityException) {
      // The owner refused the notifications (Android 13 and later): the notice is dropped,
      // never a crash. He can turn them on again in the settings of the system.
      Log.w("AndroidNotifier", "the notifications are refused on this device")
    }
  }

  /** Removes the notification of a key: the approval was answered from the notification. */
  fun cancel(key: String) {
    NotificationManagerCompat.from(appContext).cancel(key.hashCode())
  }

  /** The intent of one action of an approval: the receiver answers the daemon with it. */
  private fun actionIntent(action: String, notice: Notice): PendingIntent {
    val intent = Intent(appContext, ApprovalActionReceiver::class.java)
      .setAction(action)
      .putExtra(ApprovalActionReceiver.EXTRA_APPROVAL_ID, notice.approvalId)
      .putExtra(ApprovalActionReceiver.EXTRA_SESSION_ID, notice.sessionId)
    return PendingIntent.getBroadcast(
      appContext,
      notice.key.hashCode(),
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
  }

  /** True when the kind of the channel is on in the preferences; the link has no switch. */
  private fun kindOn(channel: String): Boolean {
    return when (channel) {
      NoticeChannels.SESSIONS -> prefs.notifySessions
      NoticeChannels.APPROVALS -> prefs.notifyApprovals
      NoticeChannels.TASKS -> prefs.notifyTasks
      else -> true
    }
  }
}
