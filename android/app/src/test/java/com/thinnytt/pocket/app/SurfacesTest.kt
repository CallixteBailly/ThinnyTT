package com.thinnytt.pocket.app

import android.content.ComponentName
import android.content.Intent
import android.net.Uri
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.junit4.v2.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.test.core.app.ActivityScenario
import com.thinnytt.pocket.core.Glance
import com.thinnytt.pocket.core.GlanceSession
import com.thinnytt.pocket.core.PairingLink
import com.thinnytt.pocket.core.PairingLinkParts
import com.thinnytt.pocket.app.widget.WidgetTarget
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.xmlpull.v1.XmlPullParser

/**
 * The surfaces of Android: the tile of the quick settings, the three static shortcuts, the
 * intent of the widget, and the link of pairing. The manifest declares them, the tile reads
 * the state, and the extras and the link land on the pages of the application.
 */
class SurfacesTest : PhoneTest() {

  companion object {

    /** The link of pairing of the tests, with the base and the name encoded as a form. */
    private const val PAIR_LINK =
      "thinnytt://pair?base=http%3A%2F%2F127.0.0.1%3A47322&code=123456&name=Kitchen"
  }

  @get:Rule
  val compose: ComposeTestRule = createEmptyComposeRule()

  /** The application this test opened, closed when the test ends. */
  private var scenario: ActivityScenario<MainActivity>? = null

  /** The state of the application under test, built in the body of each test. */
  private lateinit var state: PocketState

  @After
  fun closeScenario() {
    scenario?.close()
    scenario = null
  }

  /** The lists the state asks for beside every successful read of the glance. */
  private fun sessionsReply() {
    transport.reply("GET", "/api/sessions", 200, Specimens.sessions())
    transport.reply("GET", "/api/schedules", 200, Specimens.schedules())
    transport.reply("GET", "/api/projects", 200, Specimens.projects())
  }

  /** The answer of the daemon to a pairing from a link. */
  private fun pairReply() {
    transport.reply("POST", "/pair", 200, "{\"deviceToken\":\"$TOKEN\",\"device\":{\"name\":\"Kitchen\"}}")
  }

  /** Waits, in real time, until the state holds its glance. */
  private fun awaitGlance() {
    val until = System.currentTimeMillis() + 5_000L
    while (state.glance == null) {
      assertTrue("the glance did not land in 5000 ms", System.currentTimeMillis() < until)
      Thread.sleep(5)
    }
  }

  /** The parts of the link of pairing of the tests. */
  private fun linkOfKitchen(): PairingLinkParts {
    val parts = PairingLink.parse(PAIR_LINK)
    assertNotNull(parts)
    return parts!!
  }

  /** The unpaired state of the test, installed and kept in [state]. */
  private fun unpaired(): PocketState {
    state = unpairedState()
    return state
  }

  /** The paired state of the test, installed and kept in [state]. */
  private fun paired(): PocketState {
    state = pairedState()
    return state
  }

  @Test
  fun theManifestDeclaresTheSurfaces() {
    val pm = context.packageManager
    val link = Intent(Intent.ACTION_VIEW, Uri.parse("thinnytt://pair?base=x"))
      .setPackage(context.packageName)
    val found = pm.queryIntentActivities(link, 0)
    assertEquals(1, found.size)
    assertEquals(MainActivity::class.java.name, found.single().activityInfo.name)
    val service = pm.getServiceInfo(ComponentName(context, PocketTileService::class.java), 0)
    assertEquals("android.permission.BIND_QUICK_SETTINGS_TILE", service.permission)
  }

  @Test
  fun threeShortcutsOpenTheirPages() {
    val parser = context.resources.getXml(R.xml.shortcuts)
    val pages = ArrayList<String?>()
    while (parser.next() != XmlPullParser.END_DOCUMENT) {
      if (parser.eventType != XmlPullParser.START_TAG || parser.name != "extra") {
        continue
      }
      var name: String? = null
      var value: String? = null
      for (i in 0 until parser.attributeCount) {
        when (parser.getAttributeName(i)) {
          "name" -> name = parser.getAttributeValue(i)
          "value" -> value = parser.getAttributeValue(i)
        }
      }
      if (name == EXTRA_PAGE) {
        pages.add(value)
      }
    }
    assertEquals(listOf(PAGE_NEW_ORDER, PAGE_SESSIONS, PAGE_TASKS), pages)
  }

  @Test
  fun theTileSaysTheCountsAndFollowsTheWatch() {
    pairReply()
    transport.reply("GET", "/api/glance", 200, Specimens.glance())
    sessionsReply()
    closingState({ unpaired() }) {
      // Not paired: the tile says it, and the tap opens the pairing.
      assertEquals(context.getString(R.string.tile_not_paired), TileContent.of(state).subtitle)
      assertEquals(TileTap.NOT_PAIRED, TileContent.tap(state))
      // The device pairs (the way the link of pairing pairs), the watch stays off: the
      // subtitle is the counts of the glance, and the tap turns the watch on.
      state.pairWithLink(linkOfKitchen())
      awaitCalls("POST", "/pair", 1)
      awaitGlance()
      assertEquals(Glance.decode(Specimens.glance())!!.countsText(glanceLanguage()), TileContent.of(state).subtitle)
      assertFalse(TileContent.of(state).active)
      assertEquals(TileTap.START, TileContent.tap(state))
      // The watch on: the tile is active, and the tap turns it off.
      state.prefs.setKeepLink(true)
      assertTrue(TileContent.of(state).active)
      assertEquals(TileTap.STOP, TileContent.tap(state))
    }
  }

  @Test
  fun theWidgetOpensTheSessionAtWork() {
    val glance = Glance(
      generatedAt = null,
      running = listOf(
        GlanceSession(id = "s-work", title = "Veille du jardin", agent = "claude", projectName = "Jardin", since = null),
      ),
      waiting = 0,
      failed = 0,
      last = null,
      nextRun = null,
    )
    // A session at work: the tap opens its page.
    val tap = WidgetTarget.intent(context, WidgetGlance.Content(glance))
    assertEquals(PAGE_SESSION, tap.getStringExtra(EXTRA_PAGE))
    assertEquals("s-work", tap.getStringExtra(EXTRA_ID))
    // Nothing at work: no extra, the home.
    val home = WidgetTarget.intent(context, WidgetGlance.NotPaired)
    assertNull(home.getStringExtra(EXTRA_PAGE))
    assertNull(home.getStringExtra(EXTRA_ID))
  }

  @Test
  fun theExtrasOpenTheirPages() {
    closingState({ paired() }) {
      state.openFromExtras(PAGE_SESSION, "a")
      assertEquals(PocketTab.SESSIONS, state.tab)
      assertEquals(Page.SessionPage("a"), state.top)
      state.openFromExtras(PAGE_NEW_ORDER, null)
      assertEquals(Page.NewOrderPage, state.top)
      state.openFromExtras(PAGE_SESSIONS, null)
      assertEquals(PocketTab.SESSIONS, state.tab)
      assertTrue(state.stack.isEmpty())
    }
  }

  @Test
  fun aPairingLinkPairsAndABadOneIsSaidInWords() {
    pairReply()
    transport.reply("GET", "/api/glance", 200, Specimens.glance())
    sessionsReply()
    closingState({ unpaired() }) {
      val good = Intent(Intent.ACTION_VIEW, Uri.parse(PAIR_LINK))
        .setClassName(context, MainActivity::class.java.name)
      scenario = ActivityScenario.launch(good)
      compose.waitUntil(5_000) { state.screen == Screen.Main }
      compose.settle()
      // A good link pairs at once: the home is drawn.
      compose.onNodeWithText(context.getString(R.string.glance_title)).assertIsDisplayed()
      scenario!!.close()
      scenario = null
      // A code of five digits is refused: the pairing is drawn with the words of the code.
      val bad = Intent(Intent.ACTION_VIEW, Uri.parse("thinnytt://pair?base=http%3A%2F%2F127.0.0.1%3A47322&code=12345"))
        .setClassName(context, MainActivity::class.java.name)
      scenario = ActivityScenario.launch(bad)
      compose.waitForIdle()
      compose.onNodeWithText(context.getString(R.string.pairing_error_bad_code)).assertIsDisplayed()
    }
  }
}
