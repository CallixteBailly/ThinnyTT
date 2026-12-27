package com.thinnytt.pocket.app

import com.thinnytt.pocket.core.Approval
import com.thinnytt.pocket.core.ScheduleRun
import com.thinnytt.pocket.core.SessionSummary
import com.thinnytt.pocket.core.model.SessionListener

/** What the models tell when something the owner may want to know happens. The application decides what to post. It carries the [SessionListener] the model of the sessions asks for. */
interface Notifier : SessionListener {

  /** A session ended its turn. */
  override fun turnEnded(session: SessionSummary)

  /** An approval waits for the owner, in the session named [sessionTitle]. */
  override fun approvalWaiting(approval: Approval, sessionTitle: String)

  /** A run of the task named [title] failed. */
  fun taskRunFailed(run: ScheduleRun, title: String)

  /** A message the daemon sent to this phone alone. */
  fun message(title: String, body: String)

  /** An approval was answered (from the page, from the tray, or on the Mac): its notification does not outlive it. */
  override fun approvalAnswered(approvalId: String)

  companion object {

    /** A notifier that says nothing: the default of the application and of the tests. */
    val NONE: Notifier = object : Notifier {
      override fun turnEnded(session: SessionSummary) {}
      override fun approvalWaiting(approval: Approval, sessionTitle: String) {}
      override fun taskRunFailed(run: ScheduleRun, title: String) {}
      override fun message(title: String, body: String) {}
      override fun approvalAnswered(approvalId: String) {}
    }
  }
}
