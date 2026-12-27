package com.thinnytt.pocket.core.script

import com.thinnytt.pocket.core.DaemonEvent
import com.thinnytt.pocket.core.DaemonLink
import com.thinnytt.pocket.core.LinkState
import com.thinnytt.pocket.core.SessionSummary
import java.time.Instant
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private const val BASE = "https://home.example.net:47321"
private const val TOKEN = "token-of-a-test"

/** A session of test, sparse: the decoders read a missing field as its empty value. */
private fun aSession(id: String, title: String, status: String): SessionSummary {
  return SessionSummary(
    id = id,
    title = title,
    agent = "claude",
    projectId = "p-jardin",
    projectName = "Jardin",
    status = status,
    summary = "Running: Releve les niveaux",
    progress = "",
    model = "",
    origin = "managed",
    parentSessionId = "",
    closedAt = null,
    lastActivityAt = Instant.parse("2026-01-01T00:00:00.000Z"),
    statusSince = Instant.parse("2026-01-01T00:00:00.000Z"),
    createdAt = Instant.parse("2026-01-01T00:00:00.000Z"),
    costUsd = 0.0,
    lastTurnMs = 0,
  )
}

@OptIn(ExperimentalCoroutinesApi::class)
class ScriptedLinkTest {

  // MARK: The frames of the script reach a real link

  @Test
  fun aRealLinkReadsTheFramesOfTheScriptInOrder() = runTest {
    val factory = ScriptedLink()
    val store = MemoryPairedStore()
    store.write(TOKEN, BASE)
    val link = DaemonLink(BASE, store, factory, firstDelayMs = 0, sleeper = {})
    val events = ArrayList<DaemonEvent>()
    link.onEvent = { event -> events.add(event) }
    link.start(this)
    runCurrent()
    // One socket was opened, with the token in its header, at the address of the daemon.
    assertEquals(1, factory.opens)
    assertEquals("wss://home.example.net:47321/ws", factory.sockets[0].url)
    assertEquals("Bearer $TOKEN", factory.sockets[0].headers["Authorization"])
    factory.openAll()
    assertEquals(LinkState.CONNECTED, link.state.value)
    factory.push(DaemonEvent.SessionUpdated(aSession("s-1", "Veille du jardin", "running")))
    factory.push(DaemonEvent.Notify("ThinnyTT", "Message d'essai"))
    assertEquals(2, events.size)
    val updated = events[0] as DaemonEvent.SessionUpdated
    assertEquals("s-1", updated.session.id)
    assertEquals("Veille du jardin", updated.session.title)
    assertEquals("running", updated.session.status)
    val notify = events[1] as DaemonEvent.Notify
    assertEquals("ThinnyTT", notify.title)
    assertEquals("Message d'essai", notify.body)
    link.stop()
  }

  // MARK: The drop and the stop

  @Test
  fun aDropReopensWithTheTokenAgain() = runTest {
    val factory = ScriptedLink()
    val store = MemoryPairedStore()
    store.write(TOKEN, BASE)
    val link = DaemonLink(BASE, store, factory, firstDelayMs = 0, sleeper = {})
    link.start(this)
    runCurrent()
    factory.drop()
    runCurrent()
    // A second socket opened for the same address, its header carrying the token again.
    assertEquals(2, factory.opens)
    assertEquals("Bearer $TOKEN", factory.sockets[1].headers["Authorization"])
    assertTrue("the first socket is closed", factory.sockets[0].closed)
    link.stop()
  }

  @Test
  fun aStopClosesTheSocket() = runTest {
    val factory = ScriptedLink()
    val store = MemoryPairedStore()
    store.write(TOKEN, BASE)
    val link = DaemonLink(BASE, store, factory, firstDelayMs = 0, sleeper = {})
    link.start(this)
    runCurrent()
    link.stop()
    assertEquals(1, factory.opens)
    assertTrue("the stop closes the socket", factory.sockets[0].closed)
    assertEquals(LinkState.OFF, link.state.value)
  }
}
