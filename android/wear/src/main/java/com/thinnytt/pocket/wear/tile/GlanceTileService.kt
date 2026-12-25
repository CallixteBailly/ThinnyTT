package com.thinnytt.pocket.wear.tile

import androidx.wear.protolayout.ActionBuilders
import androidx.wear.protolayout.ModifiersBuilders
import androidx.wear.protolayout.material3.MaterialScope
import androidx.wear.protolayout.material3.Typography.BODY_LARGE
import androidx.wear.protolayout.material3.Typography.BODY_SMALL
import androidx.wear.protolayout.material3.primaryLayout
import androidx.wear.protolayout.material3.text
import androidx.wear.protolayout.types.layoutString
import androidx.wear.tiles.Material3TileService
import androidx.wear.tiles.RequestBuilders
import androidx.wear.tiles.TileBuilders
import com.thinnytt.pocket.wear.GlanceRead
import com.thinnytt.pocket.wear.MainActivity
import com.thinnytt.pocket.wear.R
import com.thinnytt.pocket.wear.WearState
import com.thinnytt.pocket.wear.glanceLanguage

/**
 * The tile of the glance, on the Material 3 renderer of the tiles. One read of the glance
 * draws it, and a tap opens the application. When the watch holds no token, the tile says
 * so in words and the same tap opens the application to pair.
 */
class GlanceTileService : Material3TileService() {

  override suspend fun MaterialScope.tileResponse(requestParams: RequestBuilders.TileRequest): TileBuilders.Tile {
    val context = applicationContext
    val read = WearState.of(context).readForSurfaces()
    val clickable = ModifiersBuilders.Clickable.Builder()
      .setOnClick(
        ActionBuilders.LaunchAction.Builder()
          .setAndroidActivity(
            ActionBuilders.AndroidActivity.Builder()
              .setPackageName(context.packageName)
              .setClassName(MainActivity::class.java.name)
              .build()
          )
          .build()
      )
      .build()
    val layout = primaryLayout(
      titleSlot = {
        text(text = titleText(read).layoutString, typography = BODY_LARGE)
      },
      mainSlot = {
        text(text = detailText(read).layoutString, typography = BODY_SMALL)
      },
      onClick = clickable,
    )
    return TileBuilders.Tile.Builder()
      .setResourcesVersion(RESOURCES_VERSION)
      .setTileTimeline(androidx.wear.protolayout.TimelineBuilders.Timeline.fromLayoutElement(layout))
      // The system draws the tile again once it is stale: its glance is older than a
      // quarter of an hour. The application asks sooner after each of its own reads.
      .setFreshnessIntervalMillis(FRESHNESS_INTERVAL_MILLIS)
      .build()
  }

  /** The headline of the tile: the counts, or the words of the problem. */
  private fun titleText(read: GlanceRead): String {
    return when (read) {
      GlanceRead.NotPaired -> applicationContext.getString(R.string.tile_not_paired)
      GlanceRead.Unreachable -> applicationContext.getString(R.string.tile_unreachable)
      GlanceRead.Refused -> applicationContext.getString(R.string.tile_refused)
      is GlanceRead.Content -> read.glance.countsText(glanceLanguage())
    }
  }

  /** The line under the headline: the first session at work, or the last result. */
  private fun detailText(read: GlanceRead): String {
    val content = read as? GlanceRead.Content ?: return ""
    val language = glanceLanguage()
    val running = content.glance.running.firstOrNull()?.line
    if (running != null) {
      return running
    }
    return content.glance.lastStateText(language)
  }

  companion object {
    private const val RESOURCES_VERSION = "1"
    private const val FRESHNESS_INTERVAL_MILLIS = 15 * 60 * 1000L
  }
}
