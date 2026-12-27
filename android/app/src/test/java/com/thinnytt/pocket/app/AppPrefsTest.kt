package com.thinnytt.pocket.app

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The preferences of the application: their defaults, and what a write keeps. */
class AppPrefsTest : PhoneTest() {

  @Test
  fun theWatchIsOffAndTheNotificationsAndTheVoiceAreOn() {
    val prefs = AppPrefs.of(context)
    assertFalse(prefs.keepLink)
    assertTrue(prefs.notifySessions)
    assertTrue(prefs.notifyApprovals)
    assertTrue(prefs.notifyTasks)
    assertTrue(prefs.voiceReplies)
  }

  @Test
  fun aWriteReadsBack() {
    val prefs = AppPrefs.of(context)
    prefs.setKeepLink(true)
    prefs.setNotifySessions(false)
    prefs.setNotifyApprovals(false)
    prefs.setNotifyTasks(false)
    prefs.setVoiceReplies(false)
    assertTrue(prefs.keepLink)
    assertFalse(prefs.notifySessions)
    assertFalse(prefs.notifyApprovals)
    assertFalse(prefs.notifyTasks)
    assertFalse(prefs.voiceReplies)
  }

  @Test
  fun aSecondPrefsOnTheSameFileReadsWhatTheFirstWrote() {
    val first = AppPrefs.of(context)
    first.setKeepLink(true)
    first.setVoiceReplies(false)
    val second = AppPrefs.of(context)
    assertTrue(second.keepLink)
    assertFalse(second.voiceReplies)
  }
}
