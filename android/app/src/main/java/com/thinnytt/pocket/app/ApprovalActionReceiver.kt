package com.thinnytt.pocket.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.thinnytt.pocket.core.ApprovalDecision
import com.thinnytt.pocket.core.DaemonError
import kotlinx.coroutines.launch

/**
 * The Allow and Deny actions of an approval notification: the decision reaches the daemon
 * from the notification alone, while the application stays closed. One call, run on the
 * scope of the state (the lane of the models, never a scope beside it), then the
 * notification of the approval leaves. When the daemon answers 404 or 409, the approval was
 * answered already: the notification leaves and nothing is said. When the daemon cannot be
 * reached or refuses otherwise, the failure is told in words and the stale notification is
 * replaced by them. The body of the answer never reaches the words.
 */
class ApprovalActionReceiver : BroadcastReceiver() {

  override fun onReceive(context: Context, intent: Intent) {
    val decision = when (intent.action) {
      ACTION_ALLOW -> ApprovalDecision.ALLOW
      ACTION_DENY -> ApprovalDecision.DENY
      else -> return
    }
    val approvalId = intent.getStringExtra(EXTRA_APPROVAL_ID) ?: return
    // Null when the system did not deliver this broadcast (a direct call, as in the tests):
    // there is then nothing to finish. A null result finished would be an uncaught exception
    // on the lane of the state, reported to whatever test runs next.
    val pending = goAsync()
    val state = PocketState.of(context)
    state.scope.launch {
      try {
        decide(state, context, approvalId, decision)
      } finally {
        pending?.finish()
      }
    }
  }

  /** The decision itself: one call to the daemon, then the notification is cancelled or the failure is told in words. */
  private suspend fun decide(state: PocketState, context: Context, approvalId: String, decision: ApprovalDecision) {
    // The receiver posts without the rules of the decisions: it retires its own notice and
    // says one failure in its own words. A decision the owner just took is a news of its
    // own, and the dedupe of the keys never applies to it.
    val notifier = AndroidNotifier(context, AppPrefs.of(context)) { state.resumed }
    val key = approvalKey(approvalId)
    val client = state.client()
    if (client == null) {
      // No pairing any more: the decision cannot go anywhere. The words say it.
      tellFailure(notifier, context, approvalId)
      return
    }
    try {
      client.resolveApproval(approvalId, decision)
      // The decision went: the model learns it through the ApprovalResolved event of the
      // link, and the notification of the approval leaves the tray.
      notifier.cancel(key)
    } catch (rejected: DaemonError.Rejected) {
      if (rejected.status == 404 || rejected.status == 409) {
        // Answered already, on the Mac or from another surface: nothing is said.
        notifier.cancel(key)
      } else {
        tellFailure(notifier, context, approvalId)
      }
    } catch (refused: DaemonError.Refused) {
      // The token no longer opens anything: the device is handed back, like the screens
      // hand it back. The stale notice goes, and nothing else is said.
      notifier.cancel(key)
      state.revoked()
    } catch (failure: DaemonError) {
      tellFailure(notifier, context, approvalId)
    }
  }

  /**
   * Says a decision that did not go: the stale notice goes first, and the words stand in
   * its place (same key, same id), whatever the front or the kind: the answer the owner
   * took from a notification always gets its words. The body of the answer never does.
   */
  private fun tellFailure(notifier: AndroidNotifier, context: Context, approvalId: String) {
    notifier.cancel(approvalKey(approvalId))
    notifier.postUnguarded(
      Notice(
        key = approvalKey(approvalId),
        channel = NoticeChannels.APPROVALS,
        title = context.getString(R.string.notice_approval_title),
        body = context.getString(R.string.notice_action_failed),
      ),
    )
  }

  companion object {

    /** The action of the intent that answers an approval with a allow. */
    const val ACTION_ALLOW = "com.thinnytt.pocket.app.APPROVAL_ALLOW"

    /** The action of the intent that answers an approval with a deny. */
    const val ACTION_DENY = "com.thinnytt.pocket.app.APPROVAL_DENY"

    /** The name of the extra that carries the identifier of the approval to answer. */
    const val EXTRA_APPROVAL_ID = "approvalId"

    /** The name of the extra that carries the identifier of the session of the approval. */
    const val EXTRA_SESSION_ID = "sessionId"
  }
}
