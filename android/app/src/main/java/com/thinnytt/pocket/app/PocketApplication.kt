package com.thinnytt.pocket.app

import android.app.Application

/** The application: it holds the one state of the process for the activity and the widget. */
class PocketApplication : Application() {

  val state: PocketState by lazy { PocketState.of(this) }
}
