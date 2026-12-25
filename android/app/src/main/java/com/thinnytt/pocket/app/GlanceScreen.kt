package com.thinnytt.pocket.app

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

/**
 * The screen of the glance: the sessions at work, the counts, the last result, the next
 * task, and a control to read again. The words come from the core, the labels from the
 * resources of the device language.
 */
@Composable
fun GlanceScreen(state: PocketState) {
  LaunchedEffect(Unit) {
    if (state.glance == null) {
      state.refresh()
    }
  }
  Column(
    modifier = Modifier
      .fillMaxSize()
      .verticalScroll(rememberScrollState())
      .padding(16.dp),
    verticalArrangement = Arrangement.spacedBy(16.dp),
  ) {
    Text(
      text = stringResource(R.string.glance_title),
      style = MaterialTheme.typography.headlineSmall,
    )
    state.glanceError?.let { message ->
      Text(text = message, color = MaterialTheme.colorScheme.error)
    }
    val current = state.glance
    if (current != null) {
      val language = glanceLanguage()
      Text(
        text = current.countsText(language),
        style = MaterialTheme.typography.titleLarge,
      )
      if (current.running.isNotEmpty()) {
        Text(
          text = stringResource(R.string.glance_running_header),
          style = MaterialTheme.typography.titleSmall,
        )
        for (session in current.running) {
          Text(text = session.line, style = MaterialTheme.typography.bodyMedium)
        }
      }
      Text(
        text = stringResource(R.string.glance_last_header),
        style = MaterialTheme.typography.titleSmall,
      )
      val last = current.last
      if (last == null) {
        Text(
          text = stringResource(R.string.glance_no_last),
          style = MaterialTheme.typography.bodyMedium,
        )
      } else {
        Text(
          text = "${last.title} - ${current.lastStateText(language)}",
          style = MaterialTheme.typography.bodyMedium,
        )
      }
      Text(
        text = stringResource(R.string.glance_next_header),
        style = MaterialTheme.typography.titleSmall,
      )
      val nextRun = current.nextRun
      if (nextRun == null) {
        Text(
          text = stringResource(R.string.glance_no_next),
          style = MaterialTheme.typography.bodyMedium,
        )
      } else {
        Text(
          text = "${nextRun.title} - ${moment(nextRun.at)}",
          style = MaterialTheme.typography.bodyMedium,
        )
      }
    }
    Button(
      onClick = { state.refresh() },
      enabled = !state.busy,
      modifier = Modifier.fillMaxWidth(),
    ) {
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

/** The moment of a date in the zone of the device, short. Null reads a dash. */
private fun moment(at: java.time.Instant?): String {
  if (at == null) {
    return "-"
  }
  val formatter = DateTimeFormatter.ofLocalizedDateTime(FormatStyle.SHORT)
  return formatter.format(at.atZone(ZoneId.systemDefault()))
}
