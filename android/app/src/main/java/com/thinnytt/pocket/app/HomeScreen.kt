package com.thinnytt.pocket.app

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.thinnytt.pocket.core.LinkState
import com.thinnytt.pocket.core.Moments
import java.time.ZoneId
import java.util.Locale

/** The words of the state of the link, as the home and the settings draw them. */
internal fun linkWords(state: PocketState): Int {
  return when (state.linkState) {
    LinkState.CONNECTED -> R.string.home_link_live
    LinkState.CONNECTING -> R.string.home_link_connecting
    LinkState.OFF -> R.string.home_link_rest
    LinkState.REFUSED -> R.string.home_link_refused
  }
}

/**
 * The home: the glance of the daemon, the line of the link, and a control to read again.
 * The words come from the core, the labels from the resources of the device language. The
 * icon of the header opens the settings.
 */
@Composable
fun HomeScreen(state: PocketState) {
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
    Row(
      modifier = Modifier.fillMaxWidth(),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(16.dp),
    ) {
      Text(
        text = stringResource(R.string.glance_title),
        style = MaterialTheme.typography.headlineSmall,
        modifier = Modifier.weight(1f),
      )
      IconButton(onClick = { state.open(Page.SettingsPage) }) {
        Icon(
          PocketIcons.Settings,
          contentDescription = stringResource(R.string.settings_title),
        )
      }
    }
    Row(
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      Box(
        modifier = Modifier
          .size(8.dp)
          .background(
            if (state.linkState == LinkState.CONNECTED) {
              MaterialTheme.colorScheme.primary
            } else {
              MaterialTheme.colorScheme.onSurfaceVariant
            }
          )
      )
      Text(
        text = stringResource(linkWords(state)),
        color = if (state.linkState == LinkState.REFUSED) {
          MaterialTheme.colorScheme.error
        } else {
          MaterialTheme.colorScheme.onSurface
        },
        style = MaterialTheme.typography.bodyMedium,
      )
    }
    HomeApprovals(state)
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
        Row(
          modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = { state.open(Page.TaskPage(nextRun.id)) })
            .padding(vertical = 16.dp),
        ) {
          Text(
            text = "${nextRun.title} - ${moment(nextRun.at)}",
            style = MaterialTheme.typography.bodyMedium,
          )
        }
      }
    } else if (state.pairedAddress == null) {
      Text(
        text = stringResource(R.string.home_not_paired),
        style = MaterialTheme.typography.bodyMedium,
      )
    } else if (state.glanceError == null) {
      // A paired device with nothing read yet: the first read is on its way, or a new one
      // is due, and the home says it is reading, never that the device is not paired.
      Text(
        text = stringResource(R.string.glance_reading),
        style = MaterialTheme.typography.bodyMedium,
      )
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

/** The moment of a date in the zone and the language of the device. Null reads a dash. */
private fun moment(at: java.time.Instant?): String {
  return Moments.text(at, ZoneId.systemDefault(), Locale.getDefault()) ?: "-"
}

/**
 * The approvals that wait, under the line of the link: the three that waited first, each as
 * a card of the sessions, and the button that opens the sessions tab when more wait. Without
 * any: the muted line that says nothing waits. The rule of the words of the link above is
 * left as it is.
 */
@Composable
private fun HomeApprovals(state: PocketState) {
  Text(
    text = stringResource(R.string.home_approvals_header),
    style = MaterialTheme.typography.titleSmall,
  )
  val waiting = state.sessions.approvals
  if (waiting.isEmpty()) {
    Text(
      text = stringResource(R.string.home_approvals_none),
      style = MaterialTheme.typography.bodyMedium,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
  } else {
    for (approval in waiting.take(3)) {
      key(approval.id) {
        ApprovalCard(approval) { decision, note ->
          state.onSessions { resolve(approval.id, decision, note) }
        }
      }
    }
    if (waiting.size > 3) {
      TextButton(onClick = { state.selectTab(PocketTab.SESSIONS) }) {
        Text(text = stringResource(R.string.home_approvals_all))
      }
    }
  }
  SessionsErrorLine(state.sessions.error, Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
}
