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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.thinnytt.pocket.core.Moments
import com.thinnytt.pocket.core.SessionSummary
import java.time.Instant
import java.time.ZoneId
import java.util.Locale

/**
 * The resource of the words of a state of session, as the rows and the bars show it. A
 * state the daemon spells in a new way keeps its own word.
 */
internal fun statusWord(status: String): Int? {
  return when (status) {
    "running" -> R.string.state_running
    "waiting_approval" -> R.string.state_waiting
    "completed" -> R.string.state_completed
    "error" -> R.string.state_error
    "idle" -> R.string.state_idle
    "archived" -> R.string.state_archived
    else -> null
  }
}

/** The colour of the box beside a state of session: the primary while it works, the tertiary while it waits, the colour of the errors when it failed. */
internal fun ColorScheme.stateColor(status: String) = when (status) {
  "running" -> primary
  "waiting_approval" -> tertiary
  "error" -> error
  else -> onSurfaceVariant
}

/**
 * The words of the last error of the sessions, where the screen stands: the list, the page
 * of a session, the home and the page of a new order show the same line, so a failed
 * resolve from the home or a failed start of a session is said and not silent. Null shows
 * nothing.
 */
@Composable
internal fun SessionsErrorLine(error: String?, modifier: Modifier = Modifier) {
  if (error != null) {
    Text(
      text = error,
      color = MaterialTheme.colorScheme.error,
      style = MaterialTheme.typography.bodyMedium,
      modifier = modifier,
    )
  }
}

/** The filters of the list: what each one keeps. Ended means done, failed, or closed by the owner. */
private enum class SessionFilter(val label: Int, val keeps: (SessionSummary) -> Boolean) {
  ALL(R.string.sessions_filter_all, { true }),
  RUNNING(R.string.sessions_filter_running, { it.isRunning }),
  WAITING(R.string.sessions_filter_waiting, { it.isWaiting }),
  ENDED(R.string.sessions_filter_ended, { it.isDone || it.isFailed || !it.isOpen }),
}

/**
 * The list of the sessions of the Mac: the filters, the rows in the order of the daemon,
 * and the closed sessions only when the owner asks for them. The icon of the header opens
 * the page of a new order; a tap on a row opens the page of the session.
 */
@Composable
fun SessionsScreen(state: PocketState) {
  var filter by remember { mutableStateOf(SessionFilter.ALL) }
  Column(modifier = Modifier.fillMaxSize()) {
    Row(
      modifier = Modifier
        .fillMaxWidth()
        .padding(16.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(16.dp),
    ) {
      Text(
        text = stringResource(R.string.tab_sessions),
        style = MaterialTheme.typography.headlineSmall,
        modifier = Modifier.weight(1f),
      )
      IconButton(onClick = { state.open(Page.NewOrderPage) }) {
        Icon(
          PocketIcons.Plus,
          contentDescription = stringResource(R.string.sessions_new_order),
        )
      }
    }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(horizontal = 16.dp)) {
      for (one in SessionFilter.entries) {
        FilterChip(
          selected = filter == one,
          onClick = { filter = one },
          label = { Text(stringResource(one.label)) },
        )
      }
    }
    SessionsErrorLine(state.sessions.error, Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
    val sessions = state.sessions.sessions.filter { filter.keeps(it) }
    if (sessions.isEmpty()) {
      Text(
        text = stringResource(R.string.sessions_empty),
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier
          .padding(16.dp)
          .weight(1f),
      )
    } else {
      LazyColumn(modifier = Modifier.weight(1f)) {
        // Each row carries its identifier: the identity of a row survives a reorder or a
        // removal, and two sessions never read as one.
        items(sessions, key = { it.id }) { session ->
          SessionRow(session) { state.open(Page.SessionPage(session.id)) }
          HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        }
      }
    }
    TextButton(
      onClick = {
        state.sessions.showClosed = !state.sessions.showClosed
        state.onSessions { refresh() }
      },
      modifier = Modifier.padding(16.dp),
    ) {
      Text(
        text = stringResource(
          if (state.sessions.showClosed) R.string.sessions_hide_closed else R.string.sessions_show_closed,
        )
      )
    }
  }
}

/** One row of the list: the title, the project and the agent, the state beside its box, the moment of the last activity. */
@Composable
private fun SessionRow(session: SessionSummary, onOpen: () -> Unit) {
  Column(
    modifier = Modifier
      .fillMaxWidth()
      .clickable(onClick = onOpen)
      .padding(16.dp),
    verticalArrangement = Arrangement.spacedBy(4.dp),
  ) {
    Text(text = session.title, style = MaterialTheme.typography.titleMedium)
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      Text(
        text = listOf(session.projectName, session.agent).filter { it.isNotEmpty() }.joinToString(" - "),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.weight(1f),
      )
      Text(
        text = moment(session.lastActivityAt),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
    }
    Row(
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      Box(
        modifier = Modifier
          .size(8.dp)
          .background(MaterialTheme.colorScheme.stateColor(session.status))
      )
      Text(
        text = statusWord(session.status)?.let { stringResource(it) } ?: session.status,
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
    }
  }
}

/** The moment of a date in the zone and the language of the device. Null reads a dash. */
private fun moment(at: Instant?): String {
  return Moments.text(at, ZoneId.systemDefault(), Locale.getDefault()) ?: "-"
}
