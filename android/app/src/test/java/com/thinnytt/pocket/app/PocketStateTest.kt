package com.thinnytt.pocket.app

import com.thinnytt.pocket.core.Approval
import com.thinnytt.pocket.core.DaemonEvent
import com.thinnytt.pocket.core.LinkState
import com.thinnytt.pocket.core.Glance
import com.thinnytt.pocket.core.PairingLink
import com.thinnytt.pocket.core.PairingLinkParts
import com.thinnytt.pocket.core.SessionSummary
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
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
 * `runTest` on a cold dispatcher; [PhoneTest.awaitCalls] polls, on the observable the
 * assertions read, the reads that run on the pool of the core. Every body runs inside
 * [PhoneTest.closingState]: the state is closed even when an assertion fails, because the
 * epilogue of `runTest` spins on the scheduler that a polling loop left alive keeps
 * feeding, and the heap death of that spin hides the assertion that failed.
 */
class PocketStateTest : PhoneTest() {

  private val notifier = RecordingNotifier()

  private fun glanceReply() {
    transport.reply("GET", "/api/glance", 200, Specimens.glance())
  }

  /**
   * The lists the state asks for beside every successful read of the glance: the sessions
   * (see [SessionsModel.refresh]) and the tasks with their projects (see [TasksModel.refresh]
   * and [PocketState.refresh]). Without them the scripted transport throws, the catch-all of
   * the read takes it, and the words of a store error land in [PocketState.glanceError].
   */
  private fun sessionsReply() {
    transport.reply("GET", "/api/sessions", 200, Specimens.sessions())
    transport.reply("GET", "/api/schedules", 200, Specimens.schedules())
    transport.reply("GET", "/api/projects", 200, Specimens.projects())
  }

  private fun pairReply(name: String) {
    transport.reply("POST", "/pair", 200, "{\"deviceToken\":\"$TOKEN\",\"device\":{\"name\":\"$name\"}}")
  }

  private fun linkOfKitchen(): PairingLinkParts {
    val parts = PairingLink.parse("thinnytt://pair?base=http%3A%2F%2F127.0.0.1%3A47322&code=123456&name=Kitchen")
    assertNotNull(parts)
    return parts!!
  }

  @Test
  fun aPairedDeviceOpensOnTheHomeAndReadsOnlyWhenResumed() = runTest {
    glanceReply()
    sessionsReply()
    closingState({ pairedState(dispatcher = StandardTestDispatcher(testScheduler)) }) { state ->
      runCurrent()
      assertEquals(Screen.Main, state.screen)
      assertEquals(PocketTab.HOME, state.tab)
      // A start by the widget alone reads nothing: the pool of the core is given its
      // window, and no call comes.
      settlePool()
      assertNull(state.glance)
      assertEquals(0, transport.callsTo("GET", "/api/glance").size)
      state.onResume()
      awaitCalls("GET", "/api/glance", 1, done = { state.glance != null })
      assertEquals(Glance.decode(Specimens.glance()), state.glance)
      assertEquals(1, transport.callsTo("GET", "/api/glance").size)
    }
  }

  @Test
  fun theReadsComeBackEveryFifteenSecondsWhileTheLinkIsDown() = runTest {
    glanceReply()
    sessionsReply()
    closingState({ pairedState(dispatcher = StandardTestDispatcher(testScheduler)) }) { state ->
      state.onResume()
      // The read must be over (the read of the sessions that follows the glance too) before
      // the clock moves: a refresh still in flight makes the tick of the polling a no-op,
      // and the second read of the test would never come.
      awaitCalls("GET", "/api/glance", 1, done = { state.glance != null && !state.busy })
      assertEquals(1, transport.callsTo("GET", "/api/glance").size)
      advanceTimeBy(15_000)
      runCurrent()
      awaitCalls("GET", "/api/glance", 2, done = { !state.busy })
      assertEquals(2, transport.callsTo("GET", "/api/glance").size)
      link.openAll()
      advanceTimeBy(30_000)
      runCurrent()
      assertEquals(2, transport.callsTo("GET", "/api/glance").size)
    }
  }

  @Test
  fun aLinkThatIsUpReReadsTheGlanceOnceForABurstOfEvents() = runTest {
    glanceReply()
    sessionsReply()
    closingState({ pairedState(dispatcher = StandardTestDispatcher(testScheduler)) }) { state ->
      state.onResume()
      // The first read must be over (the read of the sessions that follows the glance too)
      // before the events: a refresh still in flight makes the debounced read a no-op.
      awaitCalls("GET", "/api/glance", 1, done = { state.glance != null && !state.busy })
      link.openAll()
      repeat(3) { link.push(DaemonEvent.SessionUpdated(aSession())) }
      runCurrent()
      advanceTimeBy(3_000)
      runCurrent()
      awaitCalls("GET", "/api/glance", 2, done = { !state.busy })
      assertEquals(2, transport.callsTo("GET", "/api/glance").size)
    }
  }

  @Test
  fun aRefusalForgetsTheTokenAndReturnsToThePairing() = runTest {
    transport.reply("GET", "/api/glance", 401, "{\"error\":\"token revoked\"}")
    closingState({ pairedState(dispatcher = StandardTestDispatcher(testScheduler)) }) { state ->
      // The link opens before the read, so the test sees its socket closed by the refusal.
      // The read itself needs the activity resumed (a start by the widget reads nothing).
      state.startLink()
      state.onResume()
      awaitCalls("GET", "/api/glance", 1, done = { state.screen == Screen.Pairing })
      assertNull(store.readActiveBase())
      assertNull(store.read(BASE))
      assertEquals(Screen.Pairing, state.screen)
      assertNotNull(state.glanceError)
      assertTrue(link.sockets.all { socket -> socket.closed })
    }
  }

  @Test
  fun aProcessOfTheWatchAloneReopensItsLink() = runTest {
    // The process of the service alone: the watch on, no activity resumed. The preference
    // is set before the state is built, as the disk holds it.
    AppPrefs.of(context).setKeepLink(true)
    closingState({ pairedState(dispatcher = StandardTestDispatcher(testScheduler)) }) { state ->
      runCurrent()
      assertEquals(Screen.Main, state.screen)
      // The address and the token are restored: the link opens on its own, with its loop
      // of polling, and the notification of the service watches a link that is really up.
      assertFalse(state.resumed)
      link.openAll()
      assertEquals(LinkState.CONNECTED, state.linkState)
    }
  }

  @Test
  fun pagesOpenOverTheTabsAndComeBackStacked() = runTest {
    closingState({ pairedState(dispatcher = StandardTestDispatcher(testScheduler)) }) { state ->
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
    }
  }

  @Test
  fun theWatchKeepsTheLinkWhenTheApplicationGoesAway() = runTest {
    glanceReply()
    sessionsReply()
    closingState({ pairedState(dispatcher = StandardTestDispatcher(testScheduler)) }) { state ->
      runCurrent()
      state.prefs.setKeepLink(true)
      state.onResume()
      awaitCalls("GET", "/api/glance", 1, done = { state.glance != null })
      link.openAll()
      state.onPause()
      assertFalse(link.sockets.all { socket -> socket.closed })
      state.prefs.setKeepLink(false)
      state.onResume()
      runCurrent()
      state.onPause()
      assertTrue(link.sockets.all { socket -> socket.closed })
      assertFalse(state.resumed)
    }
  }

  @Test
  fun unpairForgetsEverythingAndReturnsToThePairing() = runTest {
    glanceReply()
    sessionsReply()
    closingState({ pairedState(dispatcher = StandardTestDispatcher(testScheduler)) }) { state ->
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
    }
  }

  @Test
  fun aPairingLinkPairsTheDevice() = runTest {
    pairReply("Kitchen")
    glanceReply()
    sessionsReply()
    closingState({ unpairedState(dispatcher = StandardTestDispatcher(testScheduler)) }) { state ->
      runCurrent()
      state.pairWithLink(linkOfKitchen())
      awaitCalls("POST", "/pair", 1, done = { !state.busy })
      assertEquals(Screen.Main, state.screen)
      assertEquals("Kitchen", state.deviceName)
      assertEquals(BASE, state.pairingAddress)
      assertEquals("123456", state.pairingCode)
      assertEquals("Kitchen", state.pairingName)
    }
  }

  @Test
  fun aPairingLinkFillsTheFormWhenThePairingFails() = runTest {
    transport.reply("POST", "/pair", 401, "{\"error\":\"wrong code\"}")
    closingState({ unpairedState(dispatcher = StandardTestDispatcher(testScheduler)) }) { state ->
      runCurrent()
      state.pairWithLink(linkOfKitchen())
      awaitCalls("POST", "/pair", 1, done = { !state.busy })
      assertEquals(Screen.Pairing, state.screen)
      assertEquals(BASE, state.pairingAddress)
      assertEquals("123456", state.pairingCode)
      assertEquals("Kitchen", state.pairingName)
      assertNotNull(state.pairingError)
    }
  }

  @Test
  fun aPairingWhileResumedPollsWhenTheLinkIsDown() = runTest {
    pairReply("Kitchen")
    glanceReply()
    sessionsReply()
    closingState({ unpairedState(dispatcher = StandardTestDispatcher(testScheduler)) }) { state ->
      runCurrent()
      state.onResume()
      state.pairWithLink(linkOfKitchen())
      awaitCalls("POST", "/pair", 1, done = { !state.busy })
      awaitCalls("GET", "/api/glance", 1, done = { !state.busy && state.glance != null })
      link.drop()
      runCurrent()
      advanceTimeBy(15_000)
      runCurrent()
      awaitCalls("GET", "/api/glance", 2, done = { !state.busy })
      assertEquals(2, transport.callsTo("GET", "/api/glance").size)
    }
  }

  @Test
  fun aRefusedLinkForgetsTheToken() = runTest {
    glanceReply()
    sessionsReply()
    closingState({ pairedState(dispatcher = StandardTestDispatcher(testScheduler)) }) { state ->
      state.onResume()
      awaitCalls("GET", "/api/glance", 1, done = { state.glance != null })
      link.refuse(401)
      runCurrent()
      assertEquals(Screen.Pairing, state.screen)
      assertNull(store.readActiveBase())
      assertNull(store.read(BASE))
    }
  }

  @Test
  fun unpairCancelsTheReadAskedByTheEvents() = runTest {
    pairReply("Kitchen")
    glanceReply()
    sessionsReply()
    closingState({ pairedState(dispatcher = StandardTestDispatcher(testScheduler)) }) { state ->
      state.onResume()
      runCurrent()
      awaitCalls("GET", "/api/glance", 1, done = { state.glance != null })
      link.openAll()
      link.push(DaemonEvent.SessionUpdated(aSession()))
      state.unpair()
      runCurrent()
      // A new pairing inside the three seconds of the debounce: the read asked by the
      // events of the link before the unpair must not fire over the new pairing.
      state.pairWithLink(linkOfKitchen())
      awaitCalls("POST", "/pair", 1, done = { !state.busy })
      awaitCalls("GET", "/api/glance", 2, done = { !state.busy && state.glance != null })
      advanceTimeBy(3_000)
      runCurrent()
      // The read asked by the events before the unpair had three seconds to fire: the pool
      // of the core is given its window, and no third call comes.
      settlePool()
      assertEquals(2, transport.callsTo("GET", "/api/glance").size)
    }
  }

  @Test
  fun aReadThatOutlivesItsPairingIsDropped() = runTest {
    pairReply("Kitchen")
    glanceReply()
    sessionsReply()
    val held = HeldTransport(transport, 401, "{\"error\":\"token revoked\"}")
    closingState({ pairedState(dispatcher = StandardTestDispatcher(testScheduler), transport = held) }) { state ->
      runCurrent()
      state.onResume()
      runCurrent()
      assertTrue(held.entered.await(5, TimeUnit.SECONDS))
      state.unpair()
      runCurrent()
      // The device pairs again while the first read still runs: the read comes back after,
      // refused, and must say nothing of it to the new pairing.
      state.pairWithLink(linkOfKitchen())
      awaitCalls("POST", "/pair", 1, done = { !state.busy && state.screen == Screen.Main })
      held.releaseHeld()
      assertTrue(held.finished.await(5, TimeUnit.SECONDS))
      settlePool()
      runCurrent()
      assertEquals(TOKEN, store.read(BASE))
      assertEquals(Screen.Main, state.screen)
      assertNull(state.glanceError)
      assertEquals(Glance.decode(Specimens.glance()), state.glance)
    }
  }

  @Test
  fun unpairWhileAReadRunsLeavesNoBusy() = runTest {
    glanceReply()
    sessionsReply()
    val held = HeldTransport(transport, 200, Specimens.glance())
    closingState({ pairedState(dispatcher = StandardTestDispatcher(testScheduler), transport = held) }) { state ->
      runCurrent()
      state.onResume()
      runCurrent()
      assertTrue(held.entered.await(5, TimeUnit.SECONDS))
      state.unpair()
      runCurrent()
      // The read is held and cannot have cleared the flag itself: the unpairing owns it now.
      assertFalse(state.busy)
      held.releaseHeld()
    }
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

  /** One approval that waits, pushed through the link of the tests. */
  private fun aPendingApproval(): Approval {
    return Approval(
      id = "a-dead-1",
      sessionId = "session-a",
      agent = "claude",
      toolName = "Bash",
      description = "Lire le capteur du jardin",
      payloadJson = "{}",
      status = "pending",
      createdAt = null,
    )
  }

  /** Waits until the link of the state opened its socket, pumped by [pump], or fails. */
  private fun awaitSocket(pump: () -> Unit) {
    val until = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
    while (link.opens == 0 && System.nanoTime() < until) {
      pump()
    }
    assertTrue("the link of the state never opened its socket", link.opens > 0)
  }

  /** Waits until the state stands on its main screen, pumped by [pump], or fails. */
  private fun awaitMain(state: PocketState, pump: () -> Unit) {
    val until = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
    while (state.screen != Screen.Main && System.nanoTime() < until) {
      pump()
    }
    assertTrue("the state never reached its main screen", state.screen == Screen.Main)
  }

  @Test
  fun theLaneOfTheDeviceRunsOneCoroutineAtATime() {
    val deps = PocketDeps.device(context)
    var counter = 0
    runBlocking {
      val jobs = (1..8).map {
        launch(deps.dispatcher) {
          repeat(50) {
            // A read, a spin of about a millisecond with no suspending call, a write: on one
            // lane nothing runs between the read and the write, on the pool of IO anything
            // can. No yield here: a yield would interleave even on one lane.
            val seen = counter
            var work = 1.0
            val deadline = System.nanoTime() + 1_000_000L
            while (System.nanoTime() < deadline) {
              work += Math.sqrt(work + 1.0)
            }
            check(work.isFinite())
            counter = seen + 1
          }
        }
      }
      jobs.forEach { job -> job.join() }
    }
    assertEquals(400, counter)
  }

  @Test
  fun aBurstOfDeltasLosesNothing() {
    glanceReply()
    sessionsReply()
    // The real lane of the device, no test scheduler: the handler of the state runs what
    // the link pushes, one event at a time, in the order of the lane.
    val lane = Dispatchers.IO.limitedParallelism(1)
    val pieces = 200
    val sessionIds = (1..4).map { id -> "s-burst-$id" }
    closingState({ pairedState(dispatcher = lane, notifier = notifier) }) { state ->
      // The init of the state reads the store and sets the paired address: the link opens
      // only once it ran.
      awaitMain(state) { Thread.sleep(5) }
      state.startLink()
      awaitSocket { Thread.sleep(5) }
      link.openAll()
      val pushers = sessionIds.map { id ->
        thread(start = true) {
          repeat(pieces) { piece ->
            link.push(DaemonEvent.StreamDelta(id, "p$piece-", done = false, thinking = false, reset = false))
          }
        }
      }
      pushers.forEach { pusher -> pusher.join() }
      // The lane drained: a job sent last, joined, says everything before it has run.
      runBlocking { state.scope.launch {}.join() }
      for (id in sessionIds) {
        val expected = (0 until pieces).joinToString("") { piece -> "p$piece-" }
        assertEquals(expected, state.sessions.live[id]!!.text)
      }
    }
  }

  @Test
  fun anEventOfALinkThatIsNoLongerTheOneAtWorkIsDropped() = runTest {
    glanceReply()
    sessionsReply()
    closingState({ pairedState(dispatcher = StandardTestDispatcher(testScheduler), notifier = notifier) }) { state ->
      // The init of the state reads the store and sets the paired address: the link opens
      // only once it ran.
      runCurrent()
      assertEquals(Screen.Main, state.screen)
      state.startLink()
      awaitSocket { runCurrent() }
      link.openAll()
      // The death is queued first, the events arrive while the link still lives and their
      // coroutines run behind it: the handler drops everything of a link that is gone.
      state.unpair()
      link.push(DaemonEvent.SessionUpdated(aSession()))
      link.push(DaemonEvent.ApprovalCreated(aPendingApproval()))
      runCurrent()
      runCurrent()
      assertTrue(state.sessions.sessions.isEmpty())
      assertTrue(state.sessions.approvals.isEmpty())
      assertEquals(0, notifier.told.size)
    }
  }

  @Test
  fun anEventOfALinkRefusedIsDropped() = runTest {
    glanceReply()
    sessionsReply()
    closingState({ pairedState(dispatcher = StandardTestDispatcher(testScheduler), notifier = notifier) }) { state ->
      // The init of the state reads the store and sets the paired address: the link opens
      // only once it ran.
      runCurrent()
      assertEquals(Screen.Main, state.screen)
      state.startLink()
      awaitSocket { runCurrent() }
      link.openAll()
      // The refusal ends the link: the revoked() that follows stops it, clears the model,
      // and returns the device to its pairing.
      link.refuse(401)
      runCurrent()
      runCurrent()
      assertEquals(Screen.Pairing, state.screen)
      // Then nothing of the dead link writes anything more, whatever the frames it still
      // carries: the list stays empty and no approval waits on the pairing screen.
      link.push(DaemonEvent.SessionUpdated(aSession()))
      link.push(DaemonEvent.ApprovalCreated(aPendingApproval()))
      runCurrent()
      assertTrue(state.sessions.sessions.isEmpty())
      assertTrue(state.sessions.approvals.isEmpty())
      assertEquals(0, notifier.told.size)
    }
  }
}
