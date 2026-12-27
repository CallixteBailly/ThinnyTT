package com.thinnytt.pocket.app

import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

/**
 * The watch: one foreground service of type specialUse that keeps the process alive while the
 * application is closed, so the link of [PocketState] stays open. It holds no copy of the
 * data: it starts the link of the state of the process and says it in one persistent
 * notification of low importance. It is started from the foreground of the application alone
 * (the settings, the activity the tile opens): Android 12 refuses a start from the background.
 */
class PocketLinkService : Service() {

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    // The channel of the notification of the service exists before the start. Creating the
    // four channels again is without effect.
    NoticeChannels.create(this)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      // The action of the notification of the service: the watch ends, the service stops,
      // and the link stops with it when the application is not in front.
      PocketState.of(this).watch(false)
      stopSelf()
      return START_STICKY
    }
    // TYPE_SPECIAL_USE exists from API 34: under 34, the two arguments alone.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      startForeground(ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
    } else {
      startForeground(ID, notification())
    }
    PocketState.of(this).startLink()
    return START_STICKY
  }

  /**
   * The persistent notification of the watch: ongoing, silent (the channel is of low
   * importance), a tap that opens the application, and one action that ends the watch. It
   * carries the words of the service alone: never the address, never the token.
   */
  private fun notification(): Notification {
    val tap = PendingIntent.getActivity(
      this,
      REQUEST_TAP,
      Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val stop = PendingIntent.getService(
      this,
      REQUEST_STOP,
      Intent(this, PocketLinkService::class.java).setAction(ACTION_STOP),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    return NotificationCompat.Builder(this, NoticeChannels.LINK)
      .setSmallIcon(R.drawable.ic_launcher)
      .setContentTitle(getString(R.string.app_name))
      .setContentText(getString(R.string.service_watching))
      .setContentIntent(tap)
      .setOngoing(true)
      .setSilent(true)
      .addAction(0, getString(R.string.service_stop), stop)
      .build()
  }

  override fun onDestroy() {
    super.onDestroy()
    // A stop by the system (the task manager of the owner, a low-memory kill) must not
    // leave a bare link polling without its service. Idempotent on the road of watch(false).
    // The preference is left as it is: a stop by the system cannot be told there from a stop
    // by the owner, and the application re-aligns the service on its next onResume.
    val state = PocketState.of(this)
    if (!state.resumed) {
      state.stopLink()
    }
  }

  companion object {

    /** The identifier of the notification of the service: one alone, always the same. */
    const val ID = 41

    /** The action of the intent that ends the watch, sent by the notification of the service. */
    const val ACTION_STOP = "com.thinnytt.pocket.app.LINK_STOP"

    private const val REQUEST_TAP = 0
    private const val REQUEST_STOP = 1

    /**
     * Starts the watch: the service is started, from the foreground of the application. The
     * preference goes on, and the link opens, in [PocketState.watch], the only caller.
     */
    fun start(context: Context) {
      ContextCompat.startForegroundService(context, Intent(context, PocketLinkService::class.java))
    }

    /**
     * Ends the watch: the service stops. The preference goes off, and the link stops when the
     * application is not in front, in [PocketState.watch], the only caller.
     */
    fun stop(context: Context) {
      context.stopService(Intent(context, PocketLinkService::class.java))
    }
  }
}
