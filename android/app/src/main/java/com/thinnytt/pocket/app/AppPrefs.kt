package com.thinnytt.pocket.app

import android.content.Context
import android.content.SharedPreferences

/**
 * The preferences of the application, in SharedPreferences. Nothing that outlives the
 * pairing is kept here: the token of the device lives in the secure store of the core.
 */
class AppPrefs(private val prefs: SharedPreferences) {

  /** "Surveiller en continu": the link stays open with the screen off. Off by default. */
  val keepLink: Boolean get() = prefs.getBoolean(KEY_KEEP_LINK, false)

  val notifySessions: Boolean get() = prefs.getBoolean(KEY_NOTIFY_SESSIONS, true)

  val notifyApprovals: Boolean get() = prefs.getBoolean(KEY_NOTIFY_APPROVALS, true)

  val notifyTasks: Boolean get() = prefs.getBoolean(KEY_NOTIFY_TASKS, true)

  val voiceReplies: Boolean get() = prefs.getBoolean(KEY_VOICE_REPLIES, true)

  fun setKeepLink(value: Boolean) {
    write(KEY_KEEP_LINK, value)
  }

  fun setNotifySessions(value: Boolean) {
    write(KEY_NOTIFY_SESSIONS, value)
  }

  fun setNotifyApprovals(value: Boolean) {
    write(KEY_NOTIFY_APPROVALS, value)
  }

  fun setNotifyTasks(value: Boolean) {
    write(KEY_NOTIFY_TASKS, value)
  }

  fun setVoiceReplies(value: Boolean) {
    write(KEY_VOICE_REPLIES, value)
  }

  private fun write(key: String, value: Boolean) {
    prefs.edit().putBoolean(key, value).apply()
  }

  companion object {

    const val FILE = "thinnytt.pocket.prefs"

    private const val KEY_KEEP_LINK = "keepLink"
    private const val KEY_NOTIFY_SESSIONS = "notifySessions"
    private const val KEY_NOTIFY_APPROVALS = "notifyApprovals"
    private const val KEY_NOTIFY_TASKS = "notifyTasks"
    private const val KEY_VOICE_REPLIES = "voiceReplies"

    /** The preferences of this process, on their file of SharedPreferences. */
    fun of(context: Context): AppPrefs {
      return AppPrefs(context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE))
    }
  }
}
