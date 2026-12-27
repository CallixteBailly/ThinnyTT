package com.thinnytt.pocket.app

import android.content.Context
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.test.core.app.ApplicationProvider
import com.thinnytt.pocket.core.HttpPayload
import com.thinnytt.pocket.core.HttpTransport
import com.thinnytt.pocket.core.LinkFactory
import com.thinnytt.pocket.core.script.MemoryPairedStore
import com.thinnytt.pocket.core.script.ScriptedLink
import com.thinnytt.pocket.core.script.ScriptedTransport
import java.net.URL
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runCurrent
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
@OptIn(ExperimentalCoroutinesApi::class)
abstract class PhoneTest {

  companion object {

    /** The base address of the tests: the loopback is the one http address the rule allows. */
    const val BASE = "http://127.0.0.1:47322"

    /** The token of the tests: a word the tests build, never a real token. */
    const val TOKEN = "tdv_token-of-a-test"

    /** The name the daemon of the tests gave this device. */
    const val DEVICE_NAME = "Téléphone de test"

    /** How long [awaitCalls] waits before the test says so. */
    private const val AWAIT_MILLIS = 5_000L

    /** How long the pool of the core is given, in [settlePool], to land a read it holds. */
    private const val POOL_WINDOW_MILLIS = 100L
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
    transport: HttpTransport = this.transport,
    speaker: Speaker = NoneSpeaker(),
    listener: Listener = NoneListener(),
  ): PocketDeps {
    return PocketDeps(store, null, { transport }, linkFactory, dispatcher, notifier, speaker, listener)
  }

  /** The store holds a base and a throwaway token; the state is built on the deps and installed. */
  fun pairedState(
    dispatcher: CoroutineDispatcher = this.dispatcher,
    notifier: Notifier = Notifier.NONE,
    linkFactory: LinkFactory = link,
    transport: HttpTransport = this.transport,
    speaker: Speaker = NoneSpeaker(),
    listener: Listener = NoneListener(),
  ): PocketState {
    runBlocking {
      store.write(TOKEN, BASE)
      store.writeActiveBase(BASE)
      store.writeName(BASE, DEVICE_NAME)
    }
    return buildState(dispatcher, notifier, linkFactory, transport, speaker, listener)
  }

  /** An empty store: the state opens on its pairing. */
  fun unpairedState(
    dispatcher: CoroutineDispatcher = this.dispatcher,
    notifier: Notifier = Notifier.NONE,
    linkFactory: LinkFactory = link,
    transport: HttpTransport = this.transport,
    speaker: Speaker = NoneSpeaker(),
    listener: Listener = NoneListener(),
  ): PocketState {
    return buildState(dispatcher, notifier, linkFactory, transport, speaker, listener)
  }

  private fun buildState(
    dispatcher: CoroutineDispatcher,
    notifier: Notifier,
    linkFactory: LinkFactory,
    transport: HttpTransport,
    speaker: Speaker,
    listener: Listener,
  ): PocketState {
    val state = PocketState(context, deps(dispatcher, notifier, linkFactory, transport, speaker, listener))
    PocketState.install(state)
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
   * The wait of the tests of the screens, which step no clock: the eager dispatcher runs
   * the state at once, so the calls land on the pool of the core and have only to be counted.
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
  inline fun <T> closingState(build: () -> PocketState, block: (PocketState) -> T): T {
    val state = build()
    try {
      return block(state)
    } finally {
      state.close()
    }
  }
}

/**
 * A transport of the tests that holds its first call until [releaseHeld], so a read of the
 * state runs while the test changes the pairing around it. The scripted transport answers
 * at once and always takes its first planned answer, so it cannot both hold a read and
 * answer it differently from the reads after: the held call comes back with the refusal
 * the test gave, and every later call goes to the scripted transport.
 */
class HeldTransport(
  private val script: ScriptedTransport,
  private val heldStatus: Int,
  private val heldBody: String,
) : HttpTransport {

  /** Counted down when the held call entered: the test waits on it before it acts. */
  val entered = CountDownLatch(1)

  /** Counted down when the held call came back: the test then lets the state settle. */
  val finished = CountDownLatch(1)

  private val release = CountDownLatch(1)
  private val holding = AtomicBoolean(true)

  /** Lets the held call come back. */
  fun releaseHeld() {
    release.countDown()
  }

  override fun execute(method: String, url: URL, headers: Map<String, String>, body: ByteArray?): HttpPayload {
    if (holding.compareAndSet(true, false)) {
      entered.countDown()
      // Bounded: a test that never releases fails on its own awaits instead of hanging.
      release.await(5, TimeUnit.SECONDS)
      try {
        return HttpPayload(heldStatus, heldBody.toByteArray(Charsets.UTF_8))
      } finally {
        finished.countDown()
      }
    }
    return script.execute(method, url, headers, body)
  }
}

/** The voice of the tests that names none: no engine at all, it reads nothing and answers
 * its completion at once. Held in this file and not taken from the companions of the two
 * interfaces: the compiler of the tests fails to resolve those companions from the module
 * of the tests (a quirk of the shape of the two interfaces, see the report of this wave). */
private class NoneSpeaker : Speaker {
  override val available: Boolean = false
  override fun speak(text: String, onDone: (() -> Unit)?) {
    onDone?.invoke()
  }
  override fun stop() {}
}

/** The recognizer of the tests that names none: never available, it hears nothing. */
private class NoneListener : Listener {
  override val available: Boolean = false
  override fun listen(onResult: (String) -> Unit, onError: (Int) -> Unit) {}
  override fun stop() {}
}
