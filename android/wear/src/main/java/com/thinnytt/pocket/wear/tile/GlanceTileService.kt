package com.thinnytt.pocket.wear.tile

import android.content.Context
import android.content.Intent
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
import com.thinnytt.pocket.core.Glance
import com.thinnytt.pocket.wear.GlanceRead
import com.thinnytt.pocket.wear.MainActivity
import com.thinnytt.pocket.wear.R
import com.thinnytt.pocket.wear.WearState
import com.thinnytt.pocket.wear.glanceLanguage

/**
 * The tile of the glance, on the Material 3 renderer of the tiles. One read of the glance
 * draws it, and a tap opens the application: the approvals when one waits, the home
 * otherwise. When the watch holds no token, the tile says so in words and the same tap
 * opens the application to pair.
 */
class GlanceTileService : Material3TileService() {

  override suspend fun MaterialScope.tileResponse(requestParams: RequestBuilders.TileRequest): TileBuilders.Tile {
    val context = applicationContext
    val read = WearState.of(context).readForSurfaces()
    val clickable = ModifiersBuilders.Clickable.Builder()
      .setOnClick(
        ActionBuilders.LaunchAction.Builder()
          .setAndroidActivity(androidActivity(context, read))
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

  /**
   * The line under the headline: the word of the approvals when one waits, else the first
   * session at work, or the last result.
   */
  private fun detailText(read: GlanceRead): String {
    val content = read as? GlanceRead.Content ?: return ""
    if (content.glance.waiting > 0) {
      return applicationContext.getString(R.string.tile_approvals, content.glance.waiting)
    }
    val language = glanceLanguage()
    val running = content.glance.running.firstOrNull()?.line
    if (running != null) {
      return running
    }
    return content.glance.lastStateText(language)
  }

  /**
   * The activity the tap of the tile opens: the approvals when [read] says one waits
   * (the glance carries the extra in the same shape the launcher of the system would),
   * the home otherwise.
   */
  private fun androidActivity(context: Context, read: GlanceRead): ActionBuilders.AndroidActivity {
    val glance = (read as? GlanceRead.Content)?.glance
    val builder = ActionBuilders.AndroidActivity.Builder()
      .setPackageName(context.packageName)
      .setClassName(MainActivity::class.java.name)
    if (opensApprovals(glance)) {
      builder.addKeyToExtraMapping(
        MainActivity.EXTRA_PAGE,
        ActionBuilders.AndroidStringExtra.Builder().setValue(MainActivity.PAGE_APPROVALS).build(),
      )
    }
    return builder.build()
  }

  companion object {
    private const val RESOURCES_VERSION = "1"
    private const val FRESHNESS_INTERVAL_MILLIS = 15 * 60 * 1000L

    /** True when the tap of the tile must open the approvals: [glance] says one waits. */
    private fun opensApprovals(glance: Glance?): Boolean {
      return glance != null && glance.waiting > 0
    }

    /**
     * The intent of the tap of the tile: the extra of [MainActivity.EXTRA_PAGE] carries
     * the word of the approvals when [glance] says an approval waits, and the intent
     * carries no extra otherwise.
     */
    fun targetIntent(context: Context, glance: Glance?): Intent {
      val intent = Intent(context, MainActivity::class.java)
      if (opensApprovals(glance)) {
        intent.putExtra(MainActivity.EXTRA_PAGE, MainActivity.PAGE_APPROVALS)
      }
      return intent
    }
  }
}
