package com.thinnytt.pocket.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.thinnytt.pocket.core.SessionSummary

/**
 * The page of one session of the Mac: its facts, the approvals that wait for the owner,
 * its transcript, the composer of an order, and the actions on the session. The transcript
 * takes the height left and follows its end; a refusal or a failure of the daemon is said
 * in the words of the model, above the actions.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SessionScreen(state: PocketState, id: String) {
  val model = state.sessions
  // The plan reads the list first, and the detail stands behind it, for a session that is
  // no longer in the list (a row the owner just deleted, say).
  val session = model.session(id)
  var confirmDelete by remember { mutableStateOf(false) }
  var order by remember { mutableStateOf("") }
  LaunchedEffect(id) {
    model.open(id)
  }
  Column(modifier = Modifier.fillMaxSize()) {
    Row(
      modifier = Modifier
        .fillMaxWidth()
        .padding(16.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      IconButton(onClick = { state.back() }) {
        Icon(PocketIcons.Back, contentDescription = stringResource(R.string.page_back))
      }
      Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(text = session?.title ?: "", style = MaterialTheme.typography.titleLarge)
        StateLine(session)
      }
    }
    SessionsErrorLine(model.error, Modifier.padding(horizontal = 16.dp))
    if (session != null) {
      Facts(session)
    }
    for (approval in model.approvalsOf(id)) {
      key(approval.id) {
        ApprovalCard(approval) { decision, note ->
          state.onSessions { resolve(approval.id, decision, note) }
        }
      }
    }
    val turnRunning = session?.isRunning == true || session?.isWaiting == true
    Transcript(
      detail = model.details[id],
      live = model.live[id],
      modifier = Modifier
        .fillMaxWidth()
        .weight(1f),
    )
    if (turnRunning) {
      Text(
        text = stringResource(R.string.session_turn_running),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(horizontal = 16.dp),
      )
    }
    Row(
      modifier = Modifier
        .fillMaxWidth()
        .padding(16.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      OutlinedTextField(
        value = order,
        onValueChange = { value -> order = value },
        label = { Text(stringResource(R.string.session_order_hint)) },
        enabled = !turnRunning,
        minLines = 1,
        maxLines = 5,
        modifier = Modifier.weight(1f),
      )
      Button(
        onClick = {
          val text = order
          state.onSessions {
            // The field empties only when the daemon took the order: on a failure the
            // text stays, under the words of the error, ready to be sent again.
            if (send(id, text)) {
              order = ""
            }
          }
        },
        enabled = !turnRunning && order.isNotBlank(),
      ) {
        Icon(PocketIcons.Send, contentDescription = null)
        Text(
          text = stringResource(R.string.action_send),
          modifier = Modifier.padding(start = 8.dp),
        )
      }
    }
    FlowRow(
      modifier = Modifier.padding(horizontal = 16.dp),
      horizontalArrangement = Arrangement.spacedBy(8.dp),
      verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      if (session?.isFailed == true || session?.isDone == true) {
        ActionButton(R.string.action_retry, null) { state.onSessions { retry(id) } }
      }
      if (turnRunning) {
        ActionButton(R.string.action_stop, PocketIcons.Stop) { state.onSessions { cancel(id) } }
      }
      if (session != null && !session.isOpen) {
        ActionButton(R.string.action_resume, PocketIcons.Play) { state.onSessions { reopen(id) } }
      }
      if (session?.isOpen == true) {
        ActionButton(R.string.action_archive, PocketIcons.Archive) {
          state.onSessions {
            // The page comes back to the list only when the daemon took the archive: on a
            // failure the page stays, with the words of the error.
            if (archive(id)) {
              state.back()
            }
          }
        }
      }
      ActionButton(R.string.action_delete, PocketIcons.Trash) { confirmDelete = true }
    }
  }
  if (confirmDelete) {
    AlertDialog(
      onDismissRequest = { confirmDelete = false },
      title = { Text(stringResource(R.string.session_delete_title)) },
      text = { Text(stringResource(R.string.session_delete_text)) },
      confirmButton = {
        TextButton(onClick = {
          confirmDelete = false
          state.onSessions {
            // The page comes back to the list only when the daemon took the deletion: on a
            // failure the page stays, with the words of the error.
            if (delete(id)) {
              state.back()
            }
          }
        }) {
          Text(stringResource(R.string.action_delete))
        }
      },
      dismissButton = {
        TextButton(onClick = { confirmDelete = false }) {
          Text(stringResource(R.string.settings_cancel))
        }
      },
    )
  }
}

/** The state of the session, written as the rows of the list write it: a box and a word. */
@Composable
private fun StateLine(session: SessionSummary?) {
  if (session != null) {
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

/** The facts of the session, two by line, in the small words of the device. */
@Composable
private fun Facts(session: SessionSummary) {
  Column(
    modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
    verticalArrangement = Arrangement.spacedBy(4.dp),
  ) {
    Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
      FactLine(session.projectName.ifEmpty { "-" }, Modifier.weight(1f))
      FactLine(session.agent.ifEmpty { "-" }, Modifier.weight(1f))
    }
    Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
      FactLine(session.model.ifEmpty { "-" }, Modifier.weight(1f))
      FactLine(
        stringResource(R.string.session_cost, session.costUsd),
        Modifier.weight(1f),
      )
    }
    FactLine(stringResource(R.string.session_turn, session.lastTurnMs / 1000), Modifier.fillMaxWidth())
  }
}

/** One fact of the session. */
@Composable
private fun FactLine(text: String, modifier: Modifier = Modifier) {
  Text(
    text = text,
    style = MaterialTheme.typography.bodySmall,
    color = MaterialTheme.colorScheme.onSurfaceVariant,
    modifier = modifier,
  )
}

/** One action on the session: an outlined button, its icon before its words. */
@Composable
private fun ActionButton(label: Int, icon: ImageVector?, onClick: () -> Unit) {
  OutlinedButton(onClick = onClick) {
    if (icon != null) {
      Icon(icon, contentDescription = null)
      Text(
        text = stringResource(label),
        modifier = Modifier.padding(start = 8.dp),
      )
    } else {
      Text(text = stringResource(label))
    }
  }
}
