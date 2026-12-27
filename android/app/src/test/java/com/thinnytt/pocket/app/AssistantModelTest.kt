package com.thinnytt.pocket.app

import com.thinnytt.pocket.core.AssistantMessage
import com.thinnytt.pocket.core.DaemonClient
import com.thinnytt.pocket.core.DaemonError
import com.thinnytt.pocket.core.DaemonEvent
import com.thinnytt.pocket.core.GlanceReader
import com.thinnytt.pocket.core.Json
import com.thinnytt.pocket.core.model.DaemonAccess
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The model of the assistant: the order that goes as text whatever the device heard, the
 * thread that the snapshot and the pushed messages hold, the reply that streams into the
 * draft and stands whole, and the replies that the voice of the device reads once. Every
 * test steps the clock of `runTest` on the eager dispatcher of [PhoneTest];
 * [PhoneTest.awaitCalls] keeps the read of the pool of the core inside the steps.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class AssistantModelTest : PhoneTest() {

  private val speaker = RecordingSpeaker()

  /** Whether the replies are read aloud, as the preference of the application would say. */
  private var readAloud = true

  /** The access of the test: the client built on the scripted transport, a refusal said by a flag. */
  private val access = object : DaemonAccess {
    var revoked = false
    override fun client(): DaemonClient = DaemonClient(BASE, store, transport)
    override suspend fun revoked() {
      revoked = true
      model.clear()
    }
  }

  private lateinit var model: AssistantModel

  /** The words of an error of the daemon, as this test writes them: the message itself. */
  private fun wordsOf(error: DaemonError): String = error.message ?: ""

  /** The words of a device without a voice, as this test writes them. */
  private fun noVoice(): String = "no voice on this device"

  /** The model of the test, built on the voice and the preference given. */
  private fun theModel(voice: Speaker = speaker, readAloud: () -> Boolean = { this.readAloud }): AssistantModel {
    runBlocking { store.write(TOKEN, BASE) }
    model = AssistantModel(access, voice, readAloud, ::noVoice, ::wordsOf)
    return model
  }

  /** The message of the assistant-message specimen, decoded. */
  private fun theMessage(): AssistantMessage {
    return AssistantMessage.decode(Json.parse(Specimens.assistantMessage()) as Map<String, Any?>)
  }

  /** The speak identifier and the words of the assistant-reply specimen, as the voice reads them. */
  private fun theSpeech(): Pair<String, String> {
    val reader = GlanceReader(Json.parse(Specimens.assistantReply()) as Map<String, Any?>)
    return reader.string("speakId") to reader.string("speechText")
  }

  @Test
  fun anOrderGoesAsTextWhateverTheDeviceHeard() = runTest(dispatcher) {
    transport.reply("POST", "/api/assistant/message", 200, Specimens.assistantReply())
    val model = theModel()
    model.send("Quelle heure est-il", spoken = true)
    awaitCalls("POST", "/api/assistant/message", 1)
    runCurrent()
    // Whatever the device heard, the order goes as text: the Mac never reads it aloud.
    assertEquals(
      """{"text":"Quelle heure est-il","source":"text"}""",
      transport.callsTo("POST", "/api/assistant/message").single().body,
    )
    assertFalse(model.sending)
  }

  @Test
  fun theThreadComesFromTheSnapshotAndItsEvents() = runTest(dispatcher) {
    val model = theModel()
    // The snapshot brings the thread as it stands on the Mac.
    val message = theMessage()
    model.apply(DaemonEvent.Snapshot(emptyList(), emptyList(), listOf(message), emptyList(), emptyList()))
    assertEquals(listOf(message), model.messages)
    // A pushed message upserts by identifier: it arrives twice and the thread holds it once.
    model.apply(DaemonEvent.AssistantMessageArrived(message))
    model.apply(DaemonEvent.AssistantMessageArrived(message))
    assertEquals(listOf(message), model.messages)
  }

  @Test
  fun theReplyStreamsThenStandsWhole() = runTest(dispatcher) {
    val model = theModel()
    // The reply streams into the draft.
    model.apply(DaemonEvent.AssistantReplyDelta("Premier essai", reset = false))
    assertEquals("Premier essai", model.draft)
    // A reset starts the draft over: the second piece is the whole draft now.
    model.apply(DaemonEvent.AssistantReplyDelta("Second", reset = true))
    assertEquals("Second", model.draft)
    // The message stands whole: it joins the thread, and the draft goes.
    val message = theMessage()
    model.apply(DaemonEvent.AssistantMessageArrived(message))
    assertNull(model.draft)
    assertEquals(listOf(message), model.messages)
  }

  @Test
  fun aSnapshotClearsTheGhostDraftOfAStreamThatWasCut() {
    val model = theModel()
    // A reply was streaming when the link was cut.
    model.apply(DaemonEvent.AssistantReplyDelta("Bon", reset = true))
    assertEquals("Bon", model.draft)
    // The new link answers with a snapshot of the thread: the ghost of the cut stream has
    // no reason to stay on screen.
    model.apply(DaemonEvent.Snapshot(emptyList(), emptyList(), emptyList(), emptyList(), emptyList()))
    assertNull(model.draft)
    assertTrue(model.messages.isEmpty())
  }

  @Test
  fun theReadingEndsWhenTheEngineIsDone() = runTest(dispatcher) {
    transport.reply("POST", "/api/assistant/message", 200, Specimens.assistantReply())
    val model = theModel()
    model.send("Quelle heure est-il", spoken = true)
    // The reply was read aloud at once and the engine answered its end: the state of
    // reading is over (the end is cleared on the scope, a task of the test scheduler).
    awaitCalls("POST", "/api/assistant/message", 1) { !model.speaking }
    assertFalse(model.speaking)
  }

  @Test
  fun theReadingShowsWhileAHeldEngineReads() = runTest(dispatcher) {
    transport.reply("POST", "/api/assistant/message", 200, Specimens.assistantReply())
    val held = HeldSpeaker()
    val model = theModel(voice = held)
    model.send("Quelle heure est-il", spoken = true)
    // The engine holds the reading: the state of reading shows.
    awaitCalls("POST", "/api/assistant/message", 1) { model.speaking }
    assertTrue(model.speaking)
    // The engine answers the end of the reading: the state goes, on the scope of the state.
    held.finish()
    runCurrent()
    assertFalse(model.speaking)
    assertEquals(listOf(theSpeech().second), held.said)
  }

  @Test
  fun aReplyToASpokenOrderIsReadOnce() = runTest(dispatcher) {
    transport.reply("POST", "/api/assistant/message", 200, Specimens.assistantReply())
    val model = theModel()
    model.send("Quelle heure est-il", spoken = true)
    awaitCalls("POST", "/api/assistant/message", 1)
    runCurrent()
    val (speakId, speech) = theSpeech()
    // The reply carries a speech text, and the voice read it at once.
    assertTrue(speech.isNotEmpty())
    assertEquals(listOf(speech), speaker.said)
    // The same speak event arrives from the link: the text is not read a second time.
    model.apply(DaemonEvent.AssistantSpeak(speakId, speech))
    assertEquals(listOf(speech), speaker.said)
  }

  @Test
  fun aReplyToATypedOrderIsNotRead() = runTest(dispatcher) {
    transport.reply("POST", "/api/assistant/message", 200, Specimens.assistantReply())
    val model = theModel()
    model.send("Quelle heure est-il", spoken = false)
    awaitCalls("POST", "/api/assistant/message", 1)
    runCurrent()
    val (speakId, speech) = theSpeech()
    // The order was typed: nothing is read, and no speak event changes that.
    assertTrue(speaker.said.isEmpty())
    model.apply(DaemonEvent.AssistantSpeak(speakId, speech))
    assertTrue(speaker.said.isEmpty())
    assertNull(model.error)
  }

  @Test
  fun aReplyIsNotReadWhenThePreferenceIsOff() = runTest(dispatcher) {
    transport.reply("POST", "/api/assistant/message", 200, Specimens.assistantReply())
    readAloud = false
    val model = theModel()
    model.send("Quelle heure est-il", spoken = true)
    awaitCalls("POST", "/api/assistant/message", 1)
    runCurrent()
    // The order was spoken but the preference is off: nothing is read, and no error is said.
    assertTrue(speaker.said.isEmpty())
    assertNull(model.error)
  }

  @Test
  fun aDeviceWithoutAVoiceSaysSoAndNeverCrashes() = runTest(dispatcher) {
    transport.reply("POST", "/api/assistant/message", 200, Specimens.assistantReply())
    val mute = RecordingSpeaker(available = false)
    val model = theModel(voice = mute)
    model.send("Quelle heure est-il", spoken = true)
    awaitCalls("POST", "/api/assistant/message", 1)
    runCurrent()
    // The reply was due to be read: the model says the device has no voice, and nothing
    // crashed.
    assertTrue(mute.said.isEmpty())
    assertNotNull(model.error)
  }

  @Test
  fun anEngineThatThrowsIsCaughtAndItsSlotIsNotBurned() = runTest(dispatcher) {
    transport.reply("POST", "/api/assistant/message", 200, Specimens.assistantReply())
    val breaking = BreakingOnceSpeaker()
    val model = theModel(voice = breaking)
    model.send("Quelle heure est-il", spoken = true)
    awaitCalls("POST", "/api/assistant/message", 1)
    runCurrent()
    val (speakId, speech) = theSpeech()
    // The engine threw while reading: the model catches it and says what it says to a
    // device without a voice, and nothing escaped into the caller.
    assertEquals("no voice on this device", model.error)
    assertTrue(breaking.said.isEmpty())
    // The identifier was not marked as read: the same speak event asked again once the
    // engine is back reads the text.
    model.apply(DaemonEvent.AssistantSpeak(speakId, speech))
    assertEquals(listOf(speech), breaking.said)
  }

  @Test
  fun theLastSpokenFlagIsReadOnAnotherThreadThanItsWrite() {
    // `send` writes the flag on the scope of the state and `apply` reads it on the thread
    // of the events: the field is volatile, or a reader may never see the write.
    val field = AssistantModel::class.java.getDeclaredField("lastSpoken")
    assertTrue(java.lang.reflect.Modifier.isVolatile(field.modifiers))
  }

  @Test
  fun theAvailableFlagOfTheAndroidVoiceIsVolatile() {
    // The init of the engine writes the flag of availability on the main thread and the
    // lane of the state reads it inside the model: the field is volatile, or a lane read
    // may stay stale at false and every spoken reply says no voice on a working device.
    val field = AndroidSpeaker::class.java.getDeclaredField("available")
    assertTrue(java.lang.reflect.Modifier.isVolatile(field.modifiers))
  }

  @Test
  fun aRefusalOfTheAssistantIsHandedToTheApplication() = runTest(dispatcher) {
    transport.reply("POST", "/api/assistant/message", 401, "{\"error\":\"token revoked\"}")
    val model = theModel()
    model.send("Quelle heure est-il", spoken = true)
    awaitCalls("POST", "/api/assistant/message", 1)
    runCurrent()
    // The token is gone: the model hands the device back to the pairing, no words of a
    // failure stand in the line of the error, and the sender stands at rest again.
    assertTrue(access.revoked)
    assertNull(model.error)
    assertFalse(model.sending)
    assertTrue(model.messages.isEmpty())
  }

  @Test
  fun twoRoadsToOneSpeakIdentifierReadItOnce() = runTest(dispatcher) {
    transport.reply("POST", "/api/assistant/message", 200, Specimens.assistantReply())
    val gated = GatedSpeaker()
    val model = theModel(voice = gated)
    val (speakId, speech) = theSpeech()
    // The read of the reply comes back while the send runs: the voice of the send holds
    // behind the gate.
    val sending = launch { model.send("Quelle heure est-il", spoken = true) }
    awaitCalls("POST", "/api/assistant/message", 1)
    assertTrue(gated.awaitArrival())
    // The speak event of the same reply arrives on the thread of the events while the
    // first read is still in flight: one identifier, one call to the voice.
    model.apply(DaemonEvent.AssistantSpeak(speakId, speech))
    assertEquals(1, gated.enteredCount())
    gated.release()
    sending.join()
    assertEquals(listOf(speech), gated.saidOnce())
  }
}

/** A voice whose engine fails on its first read and works after. */
private class BreakingOnceSpeaker : Speaker {
  override val available = true
  val said = ArrayList<String>()
  private var failed = false

  override fun speak(text: String, onDone: (() -> Unit)?) {
    if (!failed) {
      failed = true
      throw IllegalStateException("the engine of the voice is down")
    }
    said.add(text)
    onDone?.invoke()
  }

  override fun stop() {}
}

/**
 * A voice that holds every read behind a gate, so two callers can stand in speak at once:
 * the test lets the send in, then asks the speak event of the same reply while the first
 * read is held.
 */
private class GatedSpeaker : Speaker {
  override val available = true
  private val entered = AtomicInteger(0)
  private val said = ArrayList<String>()
  private val arrived = CountDownLatch(1)
  private val gate = CountDownLatch(1)

  /** How many reads entered speak, the ones behind the gate included. */
  fun enteredCount(): Int {
    return entered.get()
  }

  /** The texts read, once the gate let them through. */
  fun saidOnce(): List<String> {
    return synchronized(said) { said.toList() }
  }

  /** Waits until a read entered speak. */
  fun awaitArrival(): Boolean {
    return arrived.await(5, TimeUnit.SECONDS)
  }

  /** Lets the reads behind the gate come back. */
  fun release() {
    gate.countDown()
  }

  override fun speak(text: String, onDone: (() -> Unit)?) {
    entered.incrementAndGet()
    arrived.countDown()
    // Bounded: a test that never releases fails on its own assertions instead of hanging.
    gate.await(5, TimeUnit.SECONDS)
    synchronized(said) { said.add(text) }
    onDone?.invoke()
  }

  override fun stop() {}
}

/** A voice whose engine holds its read until the test answers the end of it. */
private class HeldSpeaker : Speaker {
  override val available = true
  val said = ArrayList<String>()
  private var ending: (() -> Unit)? = null

  /** The engine answered the end of the reading. */
  fun finish() {
    ending?.invoke()
  }

  override fun speak(text: String, onDone: (() -> Unit)?) {
    said.add(text)
    ending = onDone
  }

  override fun stop() {}
}
