package com.thinnytt.pocket.app

import com.thinnytt.pocket.core.DaemonEvent
import com.thinnytt.pocket.core.Glance
import com.thinnytt.pocket.core.PairingLink
import com.thinnytt.pocket.core.SessionSummary
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The state of the phone: what it opens on, the reads of the glance, the link, the pages
 * over the tabs, and what a refusal or an unpairing forgets. Each test steps the clock of
 * `runTest` on a cold dispatcher; [PhoneTest.awaitCalls] keeps the reads of the pool of the
 * core inside the steps. The state is closed at the end of every body: `runTest` waits for
 * its scheduler to go idle before it returns, and a polling loop that only the @After would
 * cancel keeps feeding it tasks forever.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class PocketStateTest : PhoneTest() {

  private fun glanceReply() {
    transport.reply("GET", "/api/glance", 200, Specimens.glance())
  }

  @Test
  fun aPairedDeviceOpensOnTheHomeAndReadsTheGlance() = runTest {
    glanceReply()
    val state = pairedState(dispatcher = StandardTestDispatcher(testScheduler))
    runCurrent()
    awaitCalls("GET", "/api/glance", 1)
    runCurrent()
    assertEquals(Screen.Main, state.screen)
    assertEquals(PocketTab.HOME, state.tab)
    assertEquals(Glance.decode(Specimens.glance()), state.glance)
    assertEquals(1, transport.callsTo("GET", "/api/glance").size)
    state.close()
  }

  @Test
  fun theReadsComeBackEveryFifteenSecondsWhileTheLinkIsDown() = runTest {
    glanceReply()
    val state = pairedState(dispatcher = StandardTestDispatcher(testScheduler))
    state.onResume()
    runCurrent()
    awaitCalls("GET", "/api/glance", 1)
    runCurrent()
    assertEquals(1, transport.callsTo("GET", "/api/glance").size)
    advanceTimeBy(15_000)
    runCurrent()
    awaitCalls("GET", "/api/glance", 2)
    runCurrent()
    assertEquals(2, transport.callsTo("GET", "/api/glance").size)
    link.openAll()
    advanceTimeBy(30_000)
    runCurrent()
    assertEquals(2, transport.callsTo("GET", "/api/glance").size)
    state.close()
  }

  @Test
  fun aLinkThatIsUpReReadsTheGlanceOnceForABurstOfEvents() = runTest {
    glanceReply()
    val state = pairedState(dispatcher = StandardTestDispatcher(testScheduler))
    state.onResume()
    runCurrent()
    awaitCalls("GET", "/api/glance", 1)
    runCurrent()
    link.openAll()
    repeat(3) { link.push(DaemonEvent.SessionUpdated(aSession())) }
    runCurrent()
    advanceTimeBy(3_000)
    runCurrent()
    awaitCalls("GET", "/api/glance", 2)
    runCurrent()
    assertEquals(2, transport.callsTo("GET", "/api/glance").size)
    state.close()
  }

  @Test
  fun aRefusalForgetsTheTokenAndReturnsToThePairing() = runTest {
    transport.reply("GET", "/api/glance", 401, "{\"error\":\"token revoked\"}")
    val state = pairedState(dispatcher = StandardTestDispatcher(testScheduler))
    // The link opens before the read, so the test sees its socket closed by the refusal.
    state.startLink()
    runCurrent()
    awaitCalls("GET", "/api/glance", 1)
    runCurrent()
    assertNull(store.readActiveBase())
    assertNull(store.read(BASE))
    assertEquals(Screen.Pairing, state.screen)
    assertNotNull(state.glanceError)
    assertTrue(link.sockets.all { socket -> socket.closed })
    state.close()
  }

  @Test
  fun pagesOpenOverTheTabsAndComeBackStacked() = runTest {
    glanceReply()
    val state = pairedState(dispatcher = StandardTestDispatcher(testScheduler))
    runCurrent()
    state.open(Page.SessionPage("a"))
    state.open(Page.SettingsPage)
    assertEquals(2, state.stack.size)
    assertEquals(Page.SettingsPage, state.top)
    assertTrue(state.back())
    assertEquals(Page.SessionPage("a"), state.top)
    assertTrue(state.back())
    assertFalse(state.back())
    state.open(Page.TaskPage("b"))
    state.selectTab(PocketTab.TASKS)
    assertTrue(state.stack.isEmpty())
    assertEquals(PocketTab.TASKS, state.tab)
    state.close()
  }

  @Test
  fun theWatchKeepsTheLinkWhenTheApplicationGoesAway() = runTest {
    glanceReply()
    val state = pairedState(dispatcher = StandardTestDispatcher(testScheduler))
    runCurrent()
    awaitCalls("GET", "/api/glance", 1)
    runCurrent()
    state.prefs.setKeepLink(true)
    state.onResume()
    runCurrent()
    link.openAll()
    state.onPause()
    assertFalse(link.sockets.all { socket -> socket.closed })
    state.prefs.setKeepLink(false)
    state.onResume()
    runCurrent()
    state.onPause()
    assertTrue(link.sockets.all { socket -> socket.closed })
    assertFalse(state.resumed)
    state.close()
  }

  @Test
  fun unpairForgetsEverythingAndReturnsToThePairing() = runTest {
    glanceReply()
    val state = pairedState(dispatcher = StandardTestDispatcher(testScheduler))
    runCurrent()
    awaitCalls("GET", "/api/glance", 1)
    runCurrent()
    state.prefs.setKeepLink(true)
    state.onResume()
    runCurrent()
    state.unpair()
    runCurrent()
    assertNull(store.readActiveBase())
    assertNull(store.read(BASE))
    assertFalse(state.prefs.keepLink)
    assertTrue(link.sockets.all { socket -> socket.closed })
    assertEquals(Screen.Pairing, state.screen)
    assertNull(state.pairedAddress)
    assertNull(state.deviceName)
    state.close()
  }

  @Test
  fun aPairingLinkPairsTheDevice() = runTest {
    transport.reply(
      "POST",
      "/pair",
      200,
      "{\"deviceToken\":\"$TOKEN\",\"device\":{\"name\":\"Kitchen\"}}",
    )
    glanceReply()
    val state = unpairedState(dispatcher = StandardTestDispatcher(testScheduler))
    runCurrent()
    val parts = PairingLink.parse("thinnytt://pair?base=http%3A%2F%2F127.0.0.1%3A47322&code=123456&name=Kitchen")
    assertNotNull(parts)
    state.pairWithLink(parts!!)
    runCurrent()
    awaitCalls("POST", "/pair", 1)
    runCurrent()
    assertEquals(Screen.Main, state.screen)
    assertEquals("Kitchen", state.deviceName)
    state.close()
  }

  @Test
  fun aRefusedLinkForgetsTheToken() = runTest {
    glanceReply()
    val state = pairedState(dispatcher = StandardTestDispatcher(testScheduler))
    state.onResume()
    runCurrent()
    awaitCalls("GET", "/api/glance", 1)
    runCurrent()
    link.refuse(401)
    runCurrent()
    assertEquals(Screen.Pairing, state.screen)
    assertNull(store.readActiveBase())
    assertNull(store.read(BASE))
    state.close()
  }

  /** One session of the tests, at work on the garden of the examples. */
  private fun aSession(): SessionSummary {
    return SessionSummary(
      id = "session-a",
      title = "Veille du jardin",
      agent = "claude",
      projectId = "project-jardin",
      projectName = "Jardin",
      status = "running",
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
}
