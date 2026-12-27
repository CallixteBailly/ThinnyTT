package com.thinnytt.pocket.app

/**
 * What the tile of the quick settings draws: the counts of the last glance as a subtitle,
 * or the word of a device not paired, and the active state of the watch.
 */
data class TileContent(val subtitle: String, val active: Boolean) {
  companion object {

    /**
     * The counts of the last glance as subtitle, empty while nothing is read yet (the
     * label of the tile stands alone until the first glance lands, and the glance that
     * lands asks for a redraw); the word of a device not paired only when no address is
     * paired. Active while the watch runs on a paired device.
     */
    fun of(state: PocketState): TileContent {
      if (state.pairedAddress == null) {
        return TileContent(
          subtitle = state.appContext.getString(R.string.tile_not_paired),
          active = false,
        )
      }
      return TileContent(
        subtitle = state.glance?.countsText(glanceLanguage()) ?: "",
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
