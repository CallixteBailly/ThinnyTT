package com.thinnytt.pocket.app

import android.content.Context
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.test.core.app.ApplicationProvider
import com.thinnytt.pocket.core.LinkFactory
import com.thinnytt.pocket.core.script.MemoryPairedStore
import com.thinnytt.pocket.core.script.ScriptedLink
import com.thinnytt.pocket.core.script.ScriptedTransport
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The base of the tests of the application: a Robolectric context, the fakes of the core,
 * and the states built on them. A test of the state alone steps the clock of `runTest` on
 * a cold dispatcher; the other tests take the eager one.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-xxhdpi")
abstract class PhoneTest {

  companion object {

    /** The base address of the tests: the loopback is the one http address the rule allows. */
    const val BASE = "http://127.0.0.1:47322"

    /** The token of the tests: a word the tests build, never a real token. */
    const val TOKEN = "tdv_token-of-a-test"

    /** The name the daemon of the tests gave this device. */
    const val DEVICE_NAME = "Téléphone de test"

    /** How long [awaitCalls] waits for a call before the test says so. */
    private const val AWAIT_MILLIS = 5_000L

    /** How long a test lets the pool of the core come back to the scheduler after a call. */
    private const val SETTLE_MILLIS = 20L
  }

  val context: Context = ApplicationProvider.getApplicationContext()

  /** Eager: the coroutines of the state run at once, as the flows of Compose need. */
  val dispatcher = UnconfinedTestDispatcher()

  val store = MemoryPairedStore()
  val transport = ScriptedTransport()
  val link = ScriptedLink()

  /** The state this test built, closed when the test ends. */
  private var built: PocketState? = null

  @After
  fun closeBuiltState() {
    built?.close()
    built = null
  }

  fun deps(
    dispatcher: CoroutineDispatcher = this.dispatcher,
    notifier: Notifier = Notifier.NONE,
    linkFactory: LinkFactory = link,
  ): PocketDeps {
    return PocketDeps(store, null, { transport }, linkFactory, dispatcher, notifier)
  }

  /** The store holds a base and a throwaway token; the state is built on the deps and installed. */
  fun pairedState(
    dispatcher: CoroutineDispatcher = this.dispatcher,
    notifier: Notifier = Notifier.NONE,
    linkFactory: LinkFactory = link,
  ): PocketState {
    runBlocking {
      store.write(TOKEN, BASE)
      store.writeActiveBase(BASE)
      store.writeName(BASE, DEVICE_NAME)
    }
    return buildState(dispatcher, notifier, linkFactory)
  }

  /** An empty store: the state opens on its pairing. */
  fun unpairedState(
    dispatcher: CoroutineDispatcher = this.dispatcher,
    notifier: Notifier = Notifier.NONE,
    linkFactory: LinkFactory = link,
  ): PocketState {
    return buildState(dispatcher, notifier, linkFactory)
  }

  private fun buildState(
    dispatcher: CoroutineDispatcher,
    notifier: Notifier,
    linkFactory: LinkFactory,
  ): PocketState {
    val state = PocketState(context, deps(dispatcher, notifier, linkFactory))
    PocketState.install(state)
    built = state
    return state
  }

  /**
   * Waits, in real time, until the transport of the tests has received [count] calls of
   * [method] on [path]. The reads of the device run on the pool of the core (`withContext`
   * on the dispatcher of IO, see `HttpTransport.call`), off the scheduler of the test: this
   * wait makes the next step of the clock see the read whole, never half of it.
   */
  fun awaitCalls(method: String, path: String, count: Int) {
    val until = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(AWAIT_MILLIS)
    while (transport.callsTo(method, path).size < count) {
      assertTrue(
        "the transport received only ${transport.callsTo(method, path).size} call(s) of $method $path, $count wanted",
        System.nanoTime() < until,
      )
      Thread.sleep(5)
    }
    // The resumption of a read lands on the scheduler of the test right after its call
    // returns: one breath, in real time, before the next step of the clock.
    Thread.sleep(SETTLE_MILLIS)
  }

  /** After an action of a Compose test: the state has run, then the composition is idle. */
  fun ComposeTestRule.settle() {
    waitForIdle()
  }
}
