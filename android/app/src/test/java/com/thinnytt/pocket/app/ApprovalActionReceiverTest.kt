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
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.Shadows.shadowOf

/**
 * The Allow and Deny actions of an approval notification: the decision reaches the daemon
 * from the notification alone. The answer that was given already is silent; a token the
 * daemon refuses hands the device back; a daemon that cannot be reached is said in words,
 * never with the body of the answer, and the words stand whatever the front.
 */
class ApprovalActionReceiverTest : PhoneTest() {

  /** The lists the state asks for beside every successful read of the glance. */
  private fun sessionsReply() {
    transport.reply("GET", "/api/sessions", 200, Specimens.sessions())
    transport.reply("GET", "/api/schedules", 200, Specimens.schedules())
    transport.reply("GET", "/api/projects", 200, Specimens.projects())
  }

  @Test
  fun allowFromTheNotificationReachesTheDaemon() {
    NoticeChannels.create(context)
    val manager = context.getSystemService(NotificationManager::class.java)
    transport.reply("POST", "/api/approvals/a-1/resolve", 200, resolvedApproval())
    closingState({ pairedState() }) { _ ->
      // The notification of the approval stands in the tray; the action answers it away.
      AndroidNotifier(context, AppPrefs.of(context), inFront = { false })
        .approvalWaiting(anApproval("a-1", "s-1"), "Veille du jardin")
      assertEquals(1, shadowOf(manager).allNotifications.size)
      ApprovalActionReceiver().onReceive(context, actionIntent(ApprovalActionReceiver.ACTION_ALLOW, "a-1"))
      awaitCalls("POST", "/api/approvals/a-1/resolve", 1)
      settlePool()
      val body = Json.parse(transport.callsTo("POST", "/api/approvals/a-1/resolve").single().body)
      assertEquals("allow", (body as Map<*, *>)["decision"])
      // The decision went: the notification of the approval leaves the tray.
      assertEquals(0, shadowOf(manager).allNotifications.size)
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
      assertEquals(1, shadowOf(manager).allNotifications.size)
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
    val unreachable = UnreachableResolve(transport)
    closingState({ pairedState(transport = unreachable) }) { _ ->
      ApprovalActionReceiver().onReceive(context, actionIntent(ApprovalActionReceiver.ACTION_ALLOW, "a-1"))
      awaitAttempt(unreachable)
      settlePool()
      assertEquals(1, shadowOf(manager).allNotifications.size)
      val notification = shadowOf(manager).allNotifications.single()
      assertEquals(NoticeChannels.APPROVALS, notification.channelId)
      assertEquals(context.getString(R.string.notice_approval_title), notification.extras.getString(android.app.Notification.EXTRA_TITLE))
      assertEquals(context.getString(R.string.notice_action_failed), notification.extras.getString(android.app.Notification.EXTRA_TEXT))
    }
  }

  @Test
  fun aDecisionThatFailsWhileTheApplicationIsInFrontStillSaysIt() {
    NoticeChannels.create(context)
    val manager = context.getSystemService(NotificationManager::class.java)
    transport.reply("GET", "/api/glance", 200, Specimens.glance())
    sessionsReply()
    val unreachable = UnreachableResolve(transport)
    closingState({ pairedState(transport = unreachable) }) { state ->
      state.onResume()
      ApprovalActionReceiver().onReceive(context, actionIntent(ApprovalActionReceiver.ACTION_ALLOW, "a-1"))
      awaitAttempt(unreachable)
      settlePool()
      // The words of a decision that failed are not dropped with the application in front:
      // the stale notice was cancelled, and the answer the owner took gets its words.
      assertEquals(1, shadowOf(manager).allNotifications.size)
      assertEquals(NoticeChannels.APPROVALS, shadowOf(manager).allNotifications.single().channelId)
    }
  }

  @Test
  fun aRefusedTokenHandsTheDeviceBackWithoutWords() {
    NoticeChannels.create(context)
    val manager = context.getSystemService(NotificationManager::class.java)
    transport.reply("POST", "/api/approvals/a-1/resolve", 401, "{\"error\":\"token revoked\"}")
    closingState({ pairedState() }) { state ->
      AndroidNotifier(context, AppPrefs.of(context), inFront = { false })
        .approvalWaiting(anApproval("a-1", "s-1"), "Veille du jardin")
      assertEquals(1, shadowOf(manager).allNotifications.size)
      ApprovalActionReceiver().onReceive(context, actionIntent(ApprovalActionReceiver.ACTION_ALLOW, "a-1"))
      awaitCalls("POST", "/api/approvals/a-1/resolve", 1)
      settlePool()
      // The device is handed back, like the screens hand it back: the pairing is forgotten,
      // the stale notice went, and no failure notice stands in its place.
      runBlocking {
        assertNull(store.readActiveBase())
        assertNull(store.read(BASE))
      }
      assertEquals(Screen.Pairing, state.screen)
      assertEquals(0, shadowOf(manager).allNotifications.size)
    }
  }

  /** The intent an action of the notification sends to the receiver. */
  private fun actionIntent(action: String, approvalId: String): Intent {
    return Intent(context, ApprovalActionReceiver::class.java)
      .setAction(action)
      .putExtra(ApprovalActionReceiver.EXTRA_APPROVAL_ID, approvalId)
  }

  /** Waits, in real time, until the resolve of an approval was attempted on [unreachable]. */
  private fun awaitAttempt(unreachable: UnreachableResolve) {
    val until = System.currentTimeMillis() + AWAIT
    while (unreachable.attempts.get() < 1) {
      assertTrue("the resolve was not attempted in $AWAIT ms", System.currentTimeMillis() < until)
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

  /** How long [awaitAttempt] waits before the test says so. */
  private companion object {
    const val AWAIT = 5_000L
  }
}

/**
 * The transport of a daemon that cannot be reached on the resolve of an approval: the call
 * never got an answer. The calls the script planned go through as usual. The attempts are
 * counted: the observable a test waits on, since the call itself never lands anywhere.
 */
private class UnreachableResolve(private val script: ScriptedTransport) : HttpTransport {

  /** How many times the resolve was attempted. */
  val attempts = AtomicInteger(0)

  override fun execute(method: String, url: URL, headers: Map<String, String>, body: ByteArray?): HttpPayload {
    if (method == "POST" && url.path.startsWith("/api/approvals/")) {
      attempts.incrementAndGet()
      throw TransportException(TransportFailure.NO_NETWORK)
    }
    return script.execute(method, url, headers, body)
  }
}
