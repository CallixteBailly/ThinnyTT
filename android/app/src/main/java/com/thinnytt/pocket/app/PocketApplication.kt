package com.thinnytt.pocket.app

import android.app.Application

/** The application: it holds the one state of the process for the activity and the widget. */
class PocketApplication : Application() {

  val state: PocketState by lazy { PocketState.of(this) }

  override fun onCreate() {
    super.onCreate()
    // The channels exist before anything can notify. Creating them again is without effect.
    NoticeChannels.create(this)
  }
}
