package com.thinnytt.pocket.app

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import com.thinnytt.pocket.core.HttpPayload
import com.thinnytt.pocket.core.HttpTransport
import com.thinnytt.pocket.core.Json
import com.thinnytt.pocket.core.TransportException
import com.thinnytt.pocket.core.TransportFailure
import com.thinnytt.pocket.core.script.ScriptedTransport
import java.net.URL
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.Shadows.shadowOf

/**
 * The Allow and Deny actions of an approval notification: the decision reaches the daemon
 * from the notification alone. The answer that was given already is silent; a daemon that
 * cannot be reached is said in words, never with the body of the answer.
 */
class ApprovalActionReceiverTest : PhoneTest() {

  @Test
  fun allowFromTheNotificationReachesTheDaemon() {
    NoticeChannels.create(context)
    val manager = context.getSystemService(NotificationManager::class.java)
    transport.reply("POST", "/api/approvals/a-1/resolve", 200, resolvedApproval())
    closingState({ pairedState() }) { _ ->
      // The notification of the approval stands in the tray; the action answers it away.
      AndroidNotifier(context, AppPrefs.of(context), inFront = { false })
        .approvalWaiting(anApproval("a-1", "s-1"), "Veille du jardin")
      awaitTray(manager, 1)
      ApprovalActionReceiver().onReceive(context, actionIntent(ApprovalActionReceiver.ACTION_ALLOW, "a-1"))
      awaitCalls("POST", "/api/approvals/a-1/resolve", 1)
      val body = Json.parse(transport.callsTo("POST", "/api/approvals/a-1/resolve").single().body)
      assertEquals("allow", (body as Map<*, *>)["decision"])
      // The decision went: the notification of the approval leaves the tray.
      awaitTray(manager, 0)
    }
  }

  @Test
  fun anApprovalAlreadyAnsweredIsSilent() {
    NoticeChannels.create(context)
    val manager = context.getSystemService(NotificationManager::class.java)
    transport.reply("POST", "/api/approvals/a-1/resolve", 409, "{\"error\":\"already answered\"}")
    closingState({ pairedState() }) { _ ->
      AndroidNotifier(context, AppPrefs.of(context), inFront = { false })
        .approvalWaiting(anApproval("a-1", "s-1"), "Veille du jardin")
      awaitTray(manager, 1)
      ApprovalActionReceiver().onReceive(context, actionIntent(ApprovalActionReceiver.ACTION_ALLOW, "a-1"))
      awaitCalls("POST", "/api/approvals/a-1/resolve", 1)
      // The approval was answered already: the notification leaves and nothing is posted.
      settlePool()
      assertEquals(0, shadowOf(manager).allNotifications.size)
    }
  }

  @Test
  fun aDaemonUnreachableIsSaidInWords() {
    NoticeChannels.create(context)
    val manager = context.getSystemService(NotificationManager::class.java)
    closingState({ pairedState(transport = UnreachableResolve(transport)) }) { _ ->
      ApprovalActionReceiver().onReceive(context, actionIntent(ApprovalActionReceiver.ACTION_ALLOW, "a-1"))
      awaitTray(manager, 1)
      val notification = shadowOf(manager).allNotifications.single()
      assertEquals(NoticeChannels.APPROVALS, notification.channelId)
      assertEquals(context.getString(R.string.notice_approval_title), notification.extras.getString(android.app.Notification.EXTRA_TITLE))
      assertEquals(context.getString(R.string.notice_action_failed), notification.extras.getString(android.app.Notification.EXTRA_TEXT))
    }
  }

  /** The intent an action of the notification sends to the receiver. */
  private fun actionIntent(action: String, approvalId: String): Intent {
    return Intent(context, ApprovalActionReceiver::class.java)
      .setAction(action)
      .putExtra(ApprovalActionReceiver.EXTRA_APPROVAL_ID, approvalId)
  }

  /** Waits, in real time, until the tray of the notifications holds [count] of them. */
  private fun awaitTray(manager: NotificationManager, count: Int) {
    val until = System.currentTimeMillis() + AWAIT
    while (shadowOf(manager).allNotifications.size != count) {
      assertTrue(
        "the tray holds ${shadowOf(manager).allNotifications.size} notification(s) ($count wanted) in $AWAIT ms",
        System.currentTimeMillis() < until,
      )
      Thread.sleep(5)
    }
  }

  /** One approval of the tests, of the garden of the examples. */
  private fun anApproval(id: String, sessionId: String): com.thinnytt.pocket.core.Approval {
    return com.thinnytt.pocket.core.Approval(
      id = id,
      sessionId = sessionId,
      agent = "claude",
      toolName = "Bash",
      description = "Lire le capteur du jardin",
      payloadJson = "{}",
      status = "pending",
      createdAt = null,
    )
  }

  /** The answer of the daemon to a decision it accepted. */
  private fun resolvedApproval(): String {
    return """{"approval":{"id":"a-1","sessionId":"s-1","agentType":"claude","toolName":"Bash","description":"Lire le capteur du jardin","payloadJson":"{}","status":"allowed"}}"""
  }

  /** How long [awaitTray] waits before the test says so. */
  private companion object {
    const val AWAIT = 5_000L
  }
}

/**
 * The transport of a daemon that cannot be reached on the resolve of an approval: the call
 * never got an answer. The calls the script planned go through as usual.
 */
private class UnreachableResolve(private val script: ScriptedTransport) : HttpTransport {

  override fun execute(method: String, url: URL, headers: Map<String, String>, body: ByteArray?): HttpPayload {
    if (method == "POST" && url.path.startsWith("/api/approvals/")) {
      throw TransportException(TransportFailure.NO_NETWORK)
    }
    return script.execute(method, url, headers, body)
  }
}
