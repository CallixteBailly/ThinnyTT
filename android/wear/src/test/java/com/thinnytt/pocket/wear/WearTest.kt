package com.thinnytt.pocket.wear

import android.content.Context
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.test.core.app.ApplicationProvider
import com.thinnytt.pocket.core.HttpTransport
import com.thinnytt.pocket.core.LinkFactory
import com.thinnytt.pocket.core.script.MemoryPairedStore
import com.thinnytt.pocket.core.script.ScriptedLink
import com.thinnytt.pocket.core.script.ScriptedTransport
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The base of the tests of the watch: the twin of PhoneTest. A Robolectric context, the
 * fakes of the core (the store in memory, the transport of the script, the link of the
 * script), and the states built on them. A test of the state steps the clock of `runTest`
 * on the cold dispatcher of the base; the reads land on the pool of the core and are
 * awaited in real time. The specimens of the daemon come from the class loader (the test
 * sources read the resources of the core).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@OptIn(ExperimentalCoroutinesApi::class)
abstract class WearTest {

  companion object {

    /** The base address of the tests: the loopback is the one http address the rule allows. */
    const val BASE = "http://127.0.0.1:47322"

    /** The token of the tests: a word the tests build, never a real token. */
    const val TOKEN = "tdv_token-of-a-test"

    /** The name the daemon of the tests gave this watch. */
    const val DEVICE_NAME = "Montre de test"

    /** How long [awaitCalls] waits before the test says so. */
    private const val AWAIT_MILLIS = 5_000L

    /** How long the pool of the core is given, in [settlePool], to land a read it holds. */
    private const val POOL_WINDOW_MILLIS = 100L
  }

  val context: Context = ApplicationProvider.getApplicationContext()

  /** Cold: the coroutines of the state run when the test steps the clock. A test of screens
   * overrides it with the eager one, the way the base of the telephone does. */
  open val dispatcher = StandardTestDispatcher()

  val store = MemoryPairedStore()
  val transport = ScriptedTransport()
  val link = ScriptedLink()

  /** The state this test built, closed when the test ends. */
  private var built: WearState? = null

  @After
  fun closeBuiltState() {
    built?.close()
    built = null
  }

  fun deps(
    dispatcher: CoroutineDispatcher = this.dispatcher,
    linkFactory: LinkFactory = link,
    transport: HttpTransport = this.transport,
  ): WearDeps {
    return WearDeps(store, null, { transport }, linkFactory, dispatcher)
  }

  /** The store holds a base and a throwaway token; the state is built on the deps and installed. */
  fun pairedState(
    dispatcher: CoroutineDispatcher = this.dispatcher,
    linkFactory: LinkFactory = link,
    transport: HttpTransport = this.transport,
  ): WearState {
    runBlocking {
      store.write(TOKEN, BASE)
      store.writeActiveBase(BASE)
      store.writeName(BASE, DEVICE_NAME)
    }
    return buildState(dispatcher, linkFactory, transport)
  }

  /** An empty store: the state opens on its pairing. */
  fun unpairedState(
    dispatcher: CoroutineDispatcher = this.dispatcher,
    linkFactory: LinkFactory = link,
    transport: HttpTransport = this.transport,
  ): WearState {
    return buildState(dispatcher, linkFactory, transport)
  }

  private fun buildState(
    dispatcher: CoroutineDispatcher,
    linkFactory: LinkFactory,
    transport: HttpTransport,
  ): WearState {
    val state = WearState(context, deps(dispatcher, linkFactory, transport))
    WearState.install(state)
    built = state
    return state
  }

  /**
   * Waits, in real time, until the transport of the tests has received [count] calls of
   * [method] on [path] and [done] holds on the state. The reads of the device run on the
   * pool of the core (`withContext` on the dispatcher of IO, see `HttpTransport.call`),
   * off the scheduler of the test: the wait polls on the observable the assertions read,
   * stepping the clock of the test as the resumptions come back, and the deadline is a
   * failure, never a hang.
   */
  fun TestScope.awaitCalls(method: String, path: String, count: Int, done: () -> Boolean) {
    val until = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(AWAIT_MILLIS)
    while (transport.callsTo(method, path).size < count || !done()) {
      assertTrue(
        "the transport received ${transport.callsTo(method, path).size} call(s) of $method $path ($count wanted) and the mark of the state was not reached in ${AWAIT_MILLIS} ms",
        System.nanoTime() < until,
      )
      Thread.sleep(5)
      runCurrent()
    }
  }

  /**
   * The wait of the tests of the screens, which step no clock: the dispatcher of the base
   * runs the state at once, so the calls land on the pool of the core and have only to be
   * counted.
   */
  fun awaitCalls(method: String, path: String, count: Int) {
    val until = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(AWAIT_MILLIS)
    while (transport.callsTo(method, path).size < count) {
      assertTrue(
        "the transport received ${transport.callsTo(method, path).size} call(s) of $method $path ($count wanted) in ${AWAIT_MILLIS} ms",
        System.nanoTime() < until,
      )
      Thread.sleep(5)
    }
  }

  /**
   * Gives the pool of the core a short window in real time to land the reads it holds: a
   * test that says no call must come waits this window before it counts them.
   */
  fun settlePool() {
    Thread.sleep(POOL_WINDOW_MILLIS)
  }

  /** After an action of a Compose test: the state has run, then the composition is idle. */
  fun ComposeTestRule.settle() {
    waitForIdle()
  }

  /**
   * Builds a state, runs [block] with it, and closes the state even when an assertion of
   * [block] fails. The epilogue of `runTest` spins on the scheduler of the test, and a
   * polling loop that only the closing would stop keeps feeding it tasks until the heap
   * dies: an `OutOfMemoryError` there hides the assertion that failed. A test reads
   * nothing of the state after [block] returns.
   */
  inline fun <T> closingState(build: () -> WearState, block: (WearState) -> T): T {
    val state = build()
    try {
      return block(state)
    } finally {
      state.close()
    }
  }
}
