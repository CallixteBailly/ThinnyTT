package com.thinnytt.pocket.wear

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.items
import androidx.wear.compose.foundation.lazy.rememberScalingLazyListState
import androidx.wear.compose.material3.ListHeader
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.Text
import androidx.wear.compose.material3.TextButton
import com.thinnytt.pocket.core.Moments
import java.time.ZoneId
import java.util.Locale

/**
 * The glance of the watch, as a list in Compose for Wear OS: the counts, the sessions at
 * work, the last result, the next task, and a control to read again.
 */
@Composable
fun GlanceScreen(state: WearState) {
  LaunchedEffect(Unit) {
    if (state.glance == null) {
      state.refresh()
    }
  }
  val listState = rememberScalingLazyListState()
  ScalingLazyColumn(modifier = Modifier.fillMaxSize(), state = listState) {
    item { ListHeader { Text(text = stringResource(R.string.glance_title)) } }
    state.glanceError?.let { message ->
      item { Text(text = message, color = MaterialTheme.colorScheme.error) }
    }
    val current = state.glance
    if (current == null) {
      if (state.busy) {
        item { Text(text = stringResource(R.string.glance_reading)) }
      }
    } else {
      val language = glanceLanguage()
      item {
        Text(
          text = current.countsText(language),
          style = MaterialTheme.typography.titleMedium,
        )
      }
      if (current.running.isNotEmpty()) {
        item {
          ListHeader { Text(text = stringResource(R.string.glance_running_header)) }
        }
        items(current.running, key = { session -> session.id }) { session ->
          Text(text = session.line, style = MaterialTheme.typography.bodyMedium)
        }
      }
      item { ListHeader { Text(text = stringResource(R.string.glance_last_header)) } }
      val last = current.last
      item {
        Text(
          text = if (last == null) {
            stringResource(R.string.glance_no_last)
          } else {
            "${last.title} - ${current.lastStateText(language)}"
          },
          style = MaterialTheme.typography.bodyMedium,
        )
      }
      item { ListHeader { Text(text = stringResource(R.string.glance_next_header)) } }
      val nextRun = current.nextRun
      item {
        Text(
          text = if (nextRun == null) {
            stringResource(R.string.glance_no_next)
          } else {
            "${nextRun.title} - ${moment(nextRun.at)}"
          },
          style = MaterialTheme.typography.bodyMedium,
        )
      }
    }
    item {
      TextButton(onClick = { state.refresh() }, enabled = !state.busy) {
        Text(
          text = if (state.busy) {
            stringResource(R.string.glance_reading)
          } else {
            stringResource(R.string.glance_refresh)
          }
        )
      }
    }
  }
}

/** The moment of a date in the zone and the language of the watch. Null reads a dash. */
private fun moment(at: java.time.Instant?): String {
  return Moments.text(at, ZoneId.systemDefault(), Locale.getDefault()) ?: "-"
}
