package com.thinnytt.pocket.wear

import com.thinnytt.pocket.core.Approval
import com.thinnytt.pocket.core.DaemonEvent
import com.thinnytt.pocket.core.Glance
import com.thinnytt.pocket.core.SessionSummary
import com.thinnytt.pocket.wear.tile.GlanceTileService
import java.util.concurrent.TimeUnit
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
 * The state of the watch: what it opens on, the reads of the glance and of the sessions,
 * the link, the pages over the home, and what a refusal forgets. Each test steps the clock
 * of `runTest` on the cold dispatcher of [WearTest]; [WearTest.awaitCalls] polls, on the
 * observable the assertions read, the reads that run on the pool of the core. Every body
 * runs inside [WearTest.closingState]: the state is closed even when an assertion fails,
 * because the epilogue of `runTest` spins on the scheduler that a polling loop left alive
 * keeps feeding, and the heap death of that spin hides the assertion that failed.
 */
class WearStateTest : WearTest() {

  private fun glanceReply() {
    transport.reply("GET", "/api/glance", 200, Specimens.glance())
  }

  /**
   * The list of the sessions the state asks for beside every successful read of the
   * glance (see the refresh of the model). Without it the scripted transport throws, the
   * catch-all of the read takes it, and the words of a failure land in
   * [WearState.glanceError].
   */
  private fun sessionsReply() {
    transport.reply("GET", "/api/sessions", 200, Specimens.sessions())
  }

  @Test
  fun aPairedWatchOpensOnTheSessionsItHas() = runTest(dispatcher) {
    glanceReply()
    sessionsReply()
    closingState({ pairedState() }) { state ->
      runCurrent()
      assertEquals(Screen.Main, state.screen)
      // A start by a tile or a complication alone reads nothing: the watch reads when it
      // is in front.
      settlePool()
      assertNull(state.glance)
      assertEquals(0, transport.callsTo("GET", "/api/glance").size)
      state.onResume()
      awaitCalls("GET", "/api/glance", 1, done = { state.glance != null && !state.busy })
      assertEquals(Glance.decode(Specimens.glance()), state.glance)
      // The list of the sessions follows the glance: the two main sessions of the specimen.
      awaitCalls("GET", "/api/sessions", 1)
      runCurrent()
      assertEquals(listOf("Veille du matin", "Veille du jardin"), state.sessions.sessions.map { it.title })
    }
  }

  @Test
  fun theEventsOfTheLinkReadAgainOnceForABurst() = runTest(dispatcher) {
    glanceReply()
    sessionsReply()
    closingState({ pairedState() }) { state ->
      state.onResume()
      // The first read must be over (the read of the sessions that follows the glance too)
      // before the events: a refresh still in flight makes the debounced read a no-op.
      awaitCalls("GET", "/api/glance", 1, done = { state.glance != null && !state.busy })
      awaitSocket { runCurrent() }
      link.openAll()
      repeat(3) { link.push(DaemonEvent.SessionUpdated(aSession())) }
      runCurrent()
      advanceTimeBy(3_000)
      runCurrent()
      awaitCalls("GET", "/api/glance", 2, done = { !state.busy })
      // One more read of each, not three: the burst is read again once.
      assertEquals(2, transport.callsTo("GET", "/api/glance").size)
      assertEquals(2, transport.callsTo("GET", "/api/sessions").size)
    }
  }

  @Test
  fun pagesOpenAndComeBackStacked() = runTest(dispatcher) {
    closingState({ pairedState() }) { state ->
      runCurrent()
      state.open(WearPage.SessionPage("a"))
      state.open(WearPage.ApprovalPage("x"))
      assertEquals(2, state.stack.size)
      assertEquals(WearPage.ApprovalPage("x"), state.top)
      assertTrue(state.back())
      assertEquals(WearPage.SessionPage("a"), state.top)
      assertTrue(state.back())
      assertFalse(state.back())
    }
  }

  @Test
  fun openFromExtrasOpensTheFirstApprovalThatWaits() = runTest(dispatcher) {
    glanceReply()
    sessionsReply()
    closingState({ pairedState() }) { state ->
      runCurrent()
      // Nothing waits: the extra of the tile opens nothing, and another word neither.
      state.openFromExtras(MainActivity.PAGE_APPROVALS)
      assertTrue(state.stack.isEmpty())
      state.openFromExtras("sessions")
      assertTrue(state.stack.isEmpty())
      // An approval that the link pushed waits: the extra opens it.
      state.onResume()
      awaitCalls("GET", "/api/glance", 1, done = { state.glance != null && !state.busy })
      awaitSocket { runCurrent() }
      link.openAll()
      link.push(DaemonEvent.ApprovalCreated(anApproval()))
      runCurrent()
      state.openFromExtras(MainActivity.PAGE_APPROVALS)
      assertEquals(WearPage.ApprovalPage(anApproval().id), state.top)
    }
  }

  @Test
  fun aRefusalForgetsTheTokenAndReturnsToThePairing() = runTest(dispatcher) {
    transport.reply("GET", "/api/glance", 401, "{\"error\":\"token revoked\"}")
    closingState({ pairedState() }) { state ->
      // onResume opens the link before the read, so the test sees its socket closed by
      // the refusal.
      state.onResume()
      awaitCalls("GET", "/api/glance", 1, done = { state.screen == Screen.Pairing })
      assertNull(store.readActiveBase())
      assertNull(store.read(BASE))
      assertEquals(Screen.Pairing, state.screen)
      assertNotNull(state.glanceError)
      assertTrue(link.sockets.all { socket -> socket.closed })
      // The list of the sessions was not asked: the refusal came first.
      assertEquals(0, transport.callsTo("GET", "/api/sessions").size)
    }
  }

  @Test
  fun theLinkLivesWhileTheApplicationShows() = runTest(dispatcher) {
    glanceReply()
    sessionsReply()
    closingState({ pairedState() }) { state ->
      state.onResume()
      awaitCalls("GET", "/api/glance", 1, done = { state.glance != null && !state.busy })
      awaitSocket { runCurrent() }
      assertTrue(state.resumed)
      // The watch has no continuous watch: left, the link and the polling stop.
      state.onPause()
      assertTrue(link.sockets.all { socket -> socket.closed })
      assertFalse(state.resumed)
    }
  }

  @Test
  fun theReadsComeBackEveryFifteenSecondsWhileTheLinkIsDown() = runTest(dispatcher) {
    glanceReply()
    sessionsReply()
    closingState({ pairedState() }) { state ->
      state.onResume()
      // The read must be over (the read of the sessions that follows the glance too)
      // before the clock moves: a refresh still in flight makes the tick of the polling a
      // no-op, and the second read of the test would never come.
      awaitCalls("GET", "/api/glance", 1, done = { state.glance != null && !state.busy })
      assertEquals(1, transport.callsTo("GET", "/api/glance").size)
      advanceTimeBy(15_000)
      runCurrent()
      awaitCalls("GET", "/api/glance", 2, done = { !state.busy })
      assertEquals(2, transport.callsTo("GET", "/api/glance").size)
      // The link came up: the loop of polling stands down.
      awaitSocket { runCurrent() }
      link.openAll()
      advanceTimeBy(30_000)
      runCurrent()
      assertEquals(2, transport.callsTo("GET", "/api/glance").size)
    }
  }

  @Test
  fun theTileOpensTheApprovalsWhenOneWaits() {
    // The glance of the specimen waits for nobody: the intent carries no extra.
    val quiet = GlanceTileService.targetIntent(context, Glance.decode(Specimens.glance()))
    assertNull(quiet.getStringExtra(MainActivity.EXTRA_PAGE))
    // An approval waits: the intent carries the extra of the approvals.
    val waiting = GlanceTileService.targetIntent(context, aGlanceWaiting())
    assertEquals(MainActivity.PAGE_APPROVALS, waiting.getStringExtra(MainActivity.EXTRA_PAGE))
    // No glance at all (not paired, or away): no extra either.
    val absent = GlanceTileService.targetIntent(context, null)
    assertNull(absent.getStringExtra(MainActivity.EXTRA_PAGE))
  }

  /** One glance of the tests where an approval waits. */
  private fun aGlanceWaiting(): Glance {
    return Glance(
      generatedAt = null,
      running = emptyList(),
      waiting = 1,
      failed = 0,
      last = null,
      nextRun = null,
    )
  }

  /** One session of the tests, at work on the garden of the examples. */
  private fun aSession(): SessionSummary {
    return SessionSummary(
      id = "watch-session",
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
  private fun anApproval(): Approval {
    return Approval(
      id = "watch-approval",
      sessionId = "watch-session",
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
}
