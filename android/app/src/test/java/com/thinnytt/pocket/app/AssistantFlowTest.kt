package com.thinnytt.pocket.app

import android.Manifest
import android.speech.SpeechRecognizer
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.junit4.v2.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ActivityScenario
import com.thinnytt.pocket.core.DaemonEvent
import com.thinnytt.pocket.core.GlanceReader
import com.thinnytt.pocket.core.Json
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.robolectric.Shadows.shadowOf

/**
 * The assistant on screen: the order typed and its reply drawn, the reply that streams, the
 * words heard by the recognizer that fill the field without leaving by themselves, the
 * device without a recognizer, and the timeout said in words. The activity is launched in
 * [openAssistantApp], on the fakes of [PhoneTest], with the routes of the specimens planned
 * before the reads of the activity.
 */
class AssistantFlowTest : PhoneTest() {

  @get:Rule
  val compose: ComposeTestRule = createEmptyComposeRule()

  /** The recognizer of the tests: the test decides what it heard or which code it said. */
  private val listener = RecordingListener()

  /** The application this test opened, closed when the test ends. */
  private var scenario: ActivityScenario<MainActivity>? = null

  /** The state of the application under test, built in [openAssistantApp]. */
  private lateinit var state: PocketState

  @Before
  fun openAssistantApp() {
    transport.reply("GET", "/api/glance", 200, Specimens.glance())
    transport.reply("GET", "/api/sessions", 200, Specimens.sessions())
    transport.reply("GET", "/api/schedules", 200, Specimens.schedules())
    transport.reply("GET", "/api/projects", 200, Specimens.projects())
    state = pairedState(listener = listener)
    scenario = ActivityScenario.launch(MainActivity::class.java)
    awaitCalls("GET", "/api/glance", 1)
    // The reads of the start (the sessions, then the tasks on the two routes of plan 5) are
    // over before the test plans an answer of its own.
    awaitCalls("GET", "/api/sessions", 1)
    awaitCalls("GET", "/api/schedules", 1)
    awaitCalls("GET", "/api/projects", 1)
    compose.settle()
  }

  @After
  fun closeScenario() {
    scenario?.close()
    scenario = null
  }

  @Test
  fun anOrderTypedIsSentAndItsReplyShown() {
    transport.reply("POST", "/api/assistant/message", 200, Specimens.assistantReply())
    openAssistant()
    compose.onNodeWithText(context.getString(R.string.assistant_hint)).performTextInput("Quelle heure est-il")
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.action_send)).performClick()
    compose.settle()
    awaitCalls("POST", "/api/assistant/message", 1)
    compose.settle()
    // The body speaks an order typed: the Mac never reads it, the device reads the reply.
    val body = Json.parse(transport.callsTo("POST", "/api/assistant/message").single().body)
    assertEquals("Quelle heure est-il", (body as Map<*, *>)["text"])
    assertEquals("text", (body as Map<*, *>)["source"])
    // The reply stands in the thread.
    compose.onNodeWithText(theReplyText()).assertIsDisplayed()
  }

  @Test
  fun aReplyIsDrawnAsItStreams() {
    openAssistant()
    link.push(DaemonEvent.AssistantReplyDelta("Bon", reset = true))
    compose.settle()
    link.push(DaemonEvent.AssistantReplyDelta("jour", reset = false))
    compose.waitUntil(5_000) { state.assistant.draft == "Bonjour" }
    compose.settle()
    compose.onNodeWithText("Bonjour").assertIsDisplayed()
  }

  @Test
  fun theWordsHeardFillTheFieldAndNothingLeavesByItself() {
    shadowOf(context as android.app.Application).grantPermissions(Manifest.permission.RECORD_AUDIO)
    openAssistant()
    compose.onNodeWithContentDescription(context.getString(R.string.assistant_speak)).performClick()
    compose.settle()
    assertTrue(listener.listening)
    // The recognizer heard the order: the field takes it, nothing leaves for the daemon.
    listener.result("Quelle heure est-il")
    compose.settle()
    compose.onNodeWithText("Quelle heure est-il").assertIsDisplayed()
    assertEquals(0, transport.callsTo("POST", "/api/assistant/message").size)
    // The order is spoken now: the send carries it the way the model reads it. The reply
    // the daemon answers with is planned only now, the silence before said it all.
    transport.reply("POST", "/api/assistant/message", 200, Specimens.assistantReply())
    compose.onNodeWithText(context.getString(R.string.action_send)).performClick()
    compose.settle()
    awaitCalls("POST", "/api/assistant/message", 1)
  }

  @Test
  fun aDeviceWithoutARecognizerSaysSo() {
    listener.available = false
    openAssistant()
    compose.onNodeWithText(context.getString(R.string.voice_no_recognizer)).assertIsDisplayed()
    // The button at rest says the action it offers, never a state the device is not in.
    compose.onNodeWithContentDescription(context.getString(R.string.assistant_speak)).assertIsNotEnabled()
  }

  @Test
  fun nothingHeardIsSaidInWords() {
    shadowOf(context as android.app.Application).grantPermissions(Manifest.permission.RECORD_AUDIO)
    openAssistant()
    compose.onNodeWithContentDescription(context.getString(R.string.assistant_speak)).performClick()
    compose.settle()
    assertTrue(listener.listening)
    listener.fail(SpeechRecognizer.ERROR_SPEECH_TIMEOUT)
    compose.settle()
    compose.onNodeWithText(context.getString(R.string.voice_nothing_heard)).assertIsDisplayed()
    assertEquals(0, transport.callsTo("POST", "/api/assistant/message").size)
  }

  @Test
  fun theMicrophoneStaysDisabledWhileTheDeviceHears() {
    shadowOf(context as android.app.Application).grantPermissions(Manifest.permission.RECORD_AUDIO)
    openAssistant()
    compose.onNodeWithContentDescription(context.getString(R.string.assistant_speak)).performClick()
    compose.settle()
    assertTrue(listener.listening)
    // A recognition is in flight: the button says the state the device is in, and a second
    // tap must not take a new engine.
    compose.onNodeWithContentDescription(context.getString(R.string.assistant_listening)).assertIsNotEnabled()
    // The recognizer answered: the microphone is at work again, described by its action.
    listener.result("Quelle heure est-il")
    compose.settle()
    compose.onNodeWithContentDescription(context.getString(R.string.assistant_speak)).assertIsEnabled()
    assertFalse(listener.listening)
  }

  /** The assistant tab on screen. */
  private fun openAssistant() {
    compose.onNodeWithText(context.getString(R.string.tab_assistant)).performClick()
    compose.settle()
  }

  /** The text of the reply the specimen answers with. */
  private fun theReplyText(): String {
    val reader = GlanceReader(Json.parse(Specimens.assistantReply()) as Map<String, Any?>)
    return GlanceReader(reader.objectValue("message") ?: emptyMap()).string("text")
  }
}
