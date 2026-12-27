package com.thinnytt.pocket.app

/**
 * What the tile of the quick settings draws: the counts of the last glance as a subtitle,
 * or the word of a device not paired, and the active state of the watch.
 */
data class TileContent(val subtitle: String, val active: Boolean) {
  companion object {

    /** The counts of the last glance as subtitle, or "Not paired"; active while the watch runs. */
    fun of(state: PocketState): TileContent {
      val glance = state.glance
      return TileContent(
        subtitle = glance?.countsText(glanceLanguage())
          ?: state.appContext.getString(R.string.tile_not_paired),
        active = state.prefs.keepLink,
      )
    }

    /** What a tap does: NOT_PAIRED (open the pairing), START (turn the watch on), STOP (turn it off). */
    fun tap(state: PocketState): TileTap {
      return when {
        state.pairedAddress == null -> TileTap.NOT_PAIRED
        state.prefs.keepLink -> TileTap.STOP
        else -> TileTap.START
      }
    }
  }
}

/** What a tap on the tile does. */
enum class TileTap { NOT_PAIRED, START, STOP }
