package com.thinnytt.pocket.app

import android.app.Application
import android.app.Notification
import android.content.Intent
import com.thinnytt.pocket.core.LinkState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.Robolectric
import org.robolectric.Shadows.shadowOf

/**
 * The service of the watch: it starts the link of the state of the process and says it in one
 * persistent notification, the action of the notification ends the watch, and a stop by the
 * system takes the bare link down. The state under the service is the one the test installed,
 * on the fakes of [PhoneTest].
 */
class PocketLinkServiceTest : PhoneTest() {

  /** The lists the state asks for beside every successful read of the glance. */
  private fun sessionsReply() {
    transport.reply("GET", "/api/sessions", 200, Specimens.sessions())
    transport.reply("GET", "/api/schedules", 200, Specimens.schedules())
    transport.reply("GET", "/api/projects", 200, Specimens.projects())
  }

  @Test
  fun theServiceHoldsTheLinkAndSaysSo() {
    closingState({ pairedState() }) { state ->
      val controller = Robolectric.buildService(PocketLinkService::class.java).create()
      try {
        controller.startCommand(0, 1)
        // The service opened the link of the installed state: the scripted link answers,
        // and the state reads it as connected.
        link.openAll()
        assertEquals(LinkState.CONNECTED, state.linkState)
        val shadow = shadowOf(controller.get())
        assertEquals(PocketLinkService.ID, shadow.lastForegroundNotificationId)
        val notification = shadow.lastForegroundNotification!!
        assertEquals(NoticeChannels.LINK, notification.channelId)
        assertEquals(context.getString(R.string.service_watching), notification.extras.getString(Notification.EXTRA_TEXT))
        // The notification of the service does not leave the tray on its own.
        assertTrue(notification.flags and Notification.FLAG_ONGOING_EVENT != 0)
      } finally {
        controller.destroy()
      }
    }
  }

  @Test
  fun stopEndsTheWatch() {
    closingState({ pairedState() }) { _ ->
      val controller = Robolectric.buildService(PocketLinkService::class.java).create()
      try {
        controller.startCommand(0, 1)
        link.openAll()
        val service = controller.get()
        service.onStartCommand(
          Intent(service, PocketLinkService::class.java).setAction(PocketLinkService.ACTION_STOP),
          0,
          2,
        )
        assertFalse(AppPrefs.of(context).keepLink)
        assertTrue(shadowOf(service).isStoppedBySelf)
        // The application is not in front: the link stops with the watch.
        assertTrue(link.sockets.all { socket -> socket.closed })
      } finally {
        controller.destroy()
      }
    }
  }

  @Test
  fun watchTurnsThePreferenceAndTheLinkTogether() {
    closingState({ pairedState() }) { state ->
      state.watch(true)
      assertTrue(AppPrefs.of(context).keepLink)
      link.openAll()
      assertEquals(LinkState.CONNECTED, state.linkState)
      state.watch(false)
      assertFalse(AppPrefs.of(context).keepLink)
      assertTrue(link.sockets.all { socket -> socket.closed })
      assertEquals(LinkState.OFF, state.linkState)
    }
  }

  @Test
  fun theWatchWithoutAPairingDoesNothing() {
    closingState({ unpairedState() }) { state ->
      state.watch(true)
      // Nothing can be watched: no preference, no service, no link.
      assertFalse(AppPrefs.of(context).keepLink)
      assertNull(shadowOf(context as Application).peekNextStartedService())
      assertEquals(LinkState.OFF, state.linkState)
    }
  }

  @Test
  fun onDestroyStopsTheLinkOfAClosedApplication() {
    closingState({ pairedState() }) { state ->
      state.prefs.setKeepLink(true)
      val controller = Robolectric.buildService(PocketLinkService::class.java).create()
      controller.startCommand(0, 1)
      link.openAll()
      assertEquals(LinkState.CONNECTED, state.linkState)
      controller.destroy()
      // A stop by the system: the bare link does not survive the service.
      assertTrue(link.sockets.all { socket -> socket.closed })
      // The preference stays as it is: a stop by the system cannot be told from a stop by
      // the owner, and the application re-aligns the service on its next resume.
      assertTrue(AppPrefs.of(context).keepLink)
    }
  }

  @Test
  fun onDestroyLeavesTheLinkOfAnApplicationInFront() {
    transport.reply("GET", "/api/glance", 200, Specimens.glance())
    sessionsReply()
    closingState({ pairedState() }) { state ->
      state.onResume()
      val controller = Robolectric.buildService(PocketLinkService::class.java).create()
      controller.startCommand(0, 1)
      link.openAll()
      assertEquals(LinkState.CONNECTED, state.linkState)
      controller.destroy()
      // The application is in front: it keeps its link, the service leaves it alone.
      assertFalse(link.sockets.all { socket -> socket.closed })
    }
  }

  @Test
  fun aResumeWithTheWatchOnStartsTheServiceAgain() {
    transport.reply("GET", "/api/glance", 200, Specimens.glance())
    sessionsReply()
    closingState({ pairedState() }) { state ->
      state.prefs.setKeepLink(true)
      state.onResume()
      val started = shadowOf(context as Application).getNextStartedService()
      assertEquals(PocketLinkService::class.java.name, started.component?.className)
    }
  }
}
