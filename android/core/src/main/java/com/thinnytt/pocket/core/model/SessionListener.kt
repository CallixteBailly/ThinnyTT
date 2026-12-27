package com.thinnytt.pocket.core.model

import com.thinnytt.pocket.core.Approval
import com.thinnytt.pocket.core.SessionSummary

/** What the model of the sessions tells when something the owner may want to know happens. */
interface SessionListener {

  /** A session ended its turn. */
  fun turnEnded(session: SessionSummary)

  /** An approval waits for the owner, in the session named [sessionTitle]. */
  fun approvalWaiting(approval: Approval, sessionTitle: String)

  /** An approval was answered, from any surface: a notification it raised does not outlive it. */
  fun approvalAnswered(approvalId: String)
}
