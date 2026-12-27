package com.thinnytt.pocket.app

import com.thinnytt.pocket.core.Approval
import com.thinnytt.pocket.core.ScheduleRun
import com.thinnytt.pocket.core.SessionSummary

/**
 * The notifier of the tests: every call is kept as a line a test reads, in the order the
 * model made them.
 */
class RecordingNotifier : Notifier {

  /** The lines so far: "turnEnded <id>", "approvalWaiting <id>", "taskRunFailed <id>", "message <title>". */
  val told = ArrayList<String>()

  override fun turnEnded(session: SessionSummary) {
    told.add("turnEnded ${session.id}")
  }

  override fun approvalWaiting(approval: Approval, sessionTitle: String) {
    told.add("approvalWaiting ${approval.id}")
  }

  override fun taskRunFailed(run: ScheduleRun, title: String) {
    told.add("taskRunFailed ${run.id}")
  }

  override fun message(title: String, body: String) {
    told.add("message $title")
  }

  override fun approvalAnswered(approvalId: String) {
    told.add("approvalAnswered $approvalId")
  }
}
