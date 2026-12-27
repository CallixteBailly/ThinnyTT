package com.thinnytt.pocket.app

import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import android.annotation.SuppressLint
import androidx.annotation.RequiresApi

/**
 * The tile of the quick settings: the counts of the last glance, active while the watch
 * runs. Paired and nothing read yet, its line is empty until the first glance lands (one read
 * on demand when it listens, none again at once when that read fails); not paired, it says
 * so. A tap never starts the service of the watch itself: it opens the activity, from the
 * foreground, with the extra that asks the toggle of the watch. Not paired, the same intent
 * carries no extra and opens the pairing.
 */
class PocketTileService : TileService() {

  override fun onStartListening() {
    super.onStartListening()
    draw()
    // One read on demand when nothing is drawn yet (a fresh process, the usual case when
    // the owner pulls the quick settings): a tile that always says nothing is of little
    // use. The read is the one of the state (guarded, one at a time), and its answer asks
    // the system to listen to the tile again, which lands here and draws the counts. A read
    // that failed is not asked again at once (PocketState.glanceReadWanted): its failure
    // asks for the same listen, and the tile would read without end while the daemon is down.
    val state = PocketState.of(applicationContext)
    if (state.pairedAddress != null && state.glance == null && state.glanceReadWanted()) {
      state.refresh()
    }
  }

  override fun onTileAdded() {
    super.onTileAdded()
    draw()
  }

  override fun onClick() {
    super.onClick()
    val state = PocketState.of(applicationContext)
    val intent = Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
    // Paired: the extra asks the activity to toggle the watch. Not paired: no extra, the
    // activity opens the pairing.
    if (TileContent.tap(state) != TileTap.NOT_PAIRED) {
      intent.putExtra(EXTRA_WATCH, WATCH_TOGGLE)
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      startFrom34(intent)
    } else {
      // The PendingIntent form exists from API 34 alone: under 34, the intent is the only
      // road, deprecated as it is. The guard above is the answer to the deprecation, so the
      // check of lint is silenced here and nowhere else.
      @Suppress("DEPRECATION")
      @SuppressLint("StartActivityAndCollapseDeprecated")
      startActivityAndCollapse(intent)
    }
  }

  /** The form of the start that API 34 asks, with a PendingIntent of the tile. */
  @RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
  private fun startFrom34(intent: Intent) {
    startActivityAndCollapse(
      PendingIntent.getActivity(
        this,
        REQUEST_TAP,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      ),
    )
  }

  /** Draws the tile: the counts of the last glance, or the word of a device not paired. */
  private fun draw() {
    val tile = this.qsTile ?: return
    val content = TileContent.of(PocketState.of(applicationContext))
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      tile.subtitle = content.subtitle
    } else if (content.subtitle.isNotEmpty()) {
      // Under Android 10 a tile has no subtitle: the counts take the place of the label. An
      // empty line (a device paired that read nothing yet) must not erase the name of the tile.
      tile.label = content.subtitle
    }
    tile.state = if (content.active) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
    tile.updateTile()
  }

  companion object {
    private const val REQUEST_TAP = 0
  }
}
