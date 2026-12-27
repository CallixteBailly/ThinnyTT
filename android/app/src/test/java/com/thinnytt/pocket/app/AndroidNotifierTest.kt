package com.thinnytt.pocket.app

import android.app.NotificationManager
import com.thinnytt.pocket.core.Approval
import com.thinnytt.pocket.core.SessionSummary
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Test
import org.robolectric.Shadows.shadowOf

/** What the notifier of the device posts: the channels, the intent of a tap, the guards. */
class AndroidNotifierTest : PhoneTest() {

  @Test
  fun theFourChannelsExistWithTheirImportance() {
    NoticeChannels.create(context)
    val manager = context.getSystemService(NotificationManager::class.java)
    val wanted = mapOf(
      NoticeChannels.SESSIONS to R.string.channel_sessions,
      NoticeChannels.APPROVALS to R.string.channel_approvals,
      NoticeChannels.TASKS to R.string.channel_tasks,
      NoticeChannels.LINK to R.string.channel_link,
    )
    val importance = mapOf(
      NoticeChannels.SESSIONS to NotificationManager.IMPORTANCE_LOW,
      NoticeChannels.APPROVALS to NotificationManager.IMPORTANCE_HIGH,
      NoticeChannels.TASKS to NotificationManager.IMPORTANCE_LOW,
      NoticeChannels.LINK to NotificationManager.IMPORTANCE_LOW,
    )
    for ((id, name) in wanted) {
      val channel = manager.getNotificationChannel(id)
      assertNotNull("the channel $id is missing", channel)
      assertEquals(context.getString(name), channel!!.name)
      assertEquals(importance.getValue(id), channel.importance)
    }
  }

  @Test
  fun aTurnThatEndsIsPostedOnItsChannel() {
    NoticeChannels.create(context)
    val manager = context.getSystemService(NotificationManager::class.java)
    notifier(front = false).turnEnded(aSession("s-1", "completed"))
    val posted = shadowOf(manager).allNotifications
    assertEquals(1, posted.size)
    val notification = posted.single()
    assertEquals(NoticeChannels.SESSIONS, notification.channelId)
    // The tap opens the session: the extras of the content intent carry the page and the id.
    val intent = shadowOf(notification.contentIntent).savedIntent
    assertEquals("session", intent.getStringExtra(EXTRA_PAGE))
    assertEquals("s-1", intent.getStringExtra(EXTRA_ID))
  }

  @Test
  fun nothingIsPostedWhileTheApplicationIsInFront() {
    NoticeChannels.create(context)
    val manager = context.getSystemService(NotificationManager::class.java)
    notifier(front = true).turnEnded(aSession("s-1", "completed"))
    assertEquals(0, shadowOf(manager).allNotifications.size)
  }

  @Test
  fun nothingIsPostedWhenTheKindIsOff() {
    NoticeChannels.create(context)
    val manager = context.getSystemService(NotificationManager::class.java)
    val prefs = AppPrefs.of(context)
    prefs.setNotifyApprovals(false)
    AndroidNotifier(context, prefs, inFront = { false }).approvalWaiting(anApproval("a-1", "s-1"), "Veille du jardin")
    assertEquals(0, shadowOf(manager).allNotifications.size)
  }

  @Test
  fun cancelRemovesTheNotification() {
    NoticeChannels.create(context)
    val manager = context.getSystemService(NotificationManager::class.java)
    val shadow = shadowOf(manager)
    val notifier = notifier(front = false)
    notifier.turnEnded(aSession("s-1", "completed"))
    assertEquals(1, shadow.allNotifications.size)
    notifier.cancel("s-1|ended")
    assertEquals(0, shadow.allNotifications.size)
  }

  /** The notifier of the tests: the application never in front unless [front] says so. */
  private fun notifier(front: Boolean): AndroidNotifier {
    return AndroidNotifier(context, AppPrefs.of(context), inFront = { front })
  }

  /** One session of the tests, in the garden of the examples. */
  private fun aSession(id: String, status: String): SessionSummary {
    return SessionSummary(
      id = id,
      title = "Veille du jardin",
      agent = "claude",
      projectId = "project-jardin",
      projectName = "Jardin",
      status = status,
      summary = "",
      progress = "",
      model = "",
      origin = "managed",
      parentSessionId = "",
      closedAt = null,
      lastActivityAt = null,
      statusSince = null,
      createdAt = null,
      costUsd = 0.0,
      lastTurnMs = 0,
    )
  }

  /** One approval that waits, of the tests. */
  private fun anApproval(id: String, sessionId: String): Approval {
    return Approval(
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
}
