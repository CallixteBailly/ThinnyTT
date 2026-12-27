package com.thinnytt.pocket.wear

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.items
import androidx.wear.compose.foundation.lazy.rememberScalingLazyListState
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.Text
import com.thinnytt.pocket.core.Approval
import com.thinnytt.pocket.core.LinkState
import com.thinnytt.pocket.core.SessionSummary

/** The word of the state of a session, as the resource the screens draw. */
internal fun stateWord(status: String): Int {
  return when (status) {
    "running" -> R.string.state_running
    "waiting_approval" -> R.string.state_waiting
    "completed" -> R.string.state_completed
    "error" -> R.string.state_error
    else -> R.string.state_idle
  }
}

/**
 * The home of the watch: the counts of the glance, then the approvals that wait, one tap
 * from the wrist, then the sessions, the ones at work first. Nothing at all says so in
 * words, and the line of the link closes the list.
 */
@Composable
fun WearHomeScreen(state: WearState) {
  val listState = rememberScalingLazyListState()
  ScalingLazyColumn(modifier = Modifier.fillMaxSize(), state = listState) {
    val glance = state.glance
    if (glance != null) {
      item {
        Text(
          text = glance.countsText(glanceLanguage()),
          style = MaterialTheme.typography.titleLarge,
        )
      }
    }
    // The words of a failed read of the glance: said in a muted line, as the line of the
    // link, so stale counts never stand without their reason.
    state.glanceError?.let { message ->
      item(key = "glance-error") {
        Text(
          text = message,
          style = MaterialTheme.typography.bodySmall,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
          maxLines = 2,
          overflow = TextOverflow.Ellipsis,
        )
      }
    }
    state.sessions.approvals.forEach { approval ->
      item(key = approval.id) {
        ApprovalItem(state, approval)
      }
    }
    val sessions = atWorkFirst(state.sessions.sessions)
    if (sessions.isEmpty() && state.sessions.approvals.isEmpty()) {
      item {
        Text(
          text = stringResource(R.string.wear_no_sessions),
          style = MaterialTheme.typography.bodyMedium,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      }
    }
    items(sessions, key = { session -> session.id }) { session ->
      SessionItem(state, session)
    }
    item {
      Text(
        text = stringResource(
          if (state.linkState == LinkState.CONNECTED) R.string.wear_link_live else R.string.wear_link_down,
        ),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
    }
  }
}

/** The sessions of the home: the ones at work first, the order of the daemon otherwise. */
private fun atWorkFirst(sessions: List<SessionSummary>): List<SessionSummary> {
  val atWork = sessions.filter { session -> session.isRunning || session.isWaiting }
  val atRest = sessions.filterNot { session -> session.isRunning || session.isWaiting }
  return atWork + atRest
}

/** The row of one approval that waits: the tool in the session, one tap answers it. */
@Composable
private fun ApprovalItem(state: WearState, approval: Approval) {
  Column(
    modifier = Modifier
      .fillMaxWidth()
      .clickable { state.open(WearPage.ApprovalPage(approval.id)) }
      .padding(vertical = 4.dp),
  ) {
    Text(
      text = stringResource(
        R.string.wear_approval_item,
        approval.toolName,
        // The session left the list: the identifier names it, the row never trails empty.
        state.sessions.session(approval.sessionId)?.title ?: approval.sessionId,
      ),
      style = MaterialTheme.typography.bodyLarge,
      maxLines = 1,
      overflow = TextOverflow.Ellipsis,
    )
  }
}

/** The row of one session: the title, then the project and the state as a word. */
@Composable
private fun SessionItem(state: WearState, session: SessionSummary) {
  Column(
    modifier = Modifier
      .fillMaxWidth()
      .clickable { state.open(WearPage.SessionPage(session.id)) }
      .padding(vertical = 4.dp),
  ) {
    Text(
      text = session.title,
      style = MaterialTheme.typography.bodyLarge,
      maxLines = 1,
      overflow = TextOverflow.Ellipsis,
    )
    val stateText = stringResource(stateWord(session.status))
    Text(
      text = if (session.projectName.isEmpty()) stateText else session.projectName + ", " + stateText,
      style = MaterialTheme.typography.bodySmall,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
      maxLines = 1,
      overflow = TextOverflow.Ellipsis,
    )
  }
}
