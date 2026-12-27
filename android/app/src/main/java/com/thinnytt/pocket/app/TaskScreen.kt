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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import com.thinnytt.pocket.core.ScheduleRun

/**
 * The resource of the words of a state of run, as the rows of runs show it. A state the
 * daemon spells in a new way keeps its own word.
 */
internal fun runStatusWord(status: String): Int? {
  return when (status) {
    "completed" -> R.string.run_status_completed
    "failed" -> R.string.run_status_failed
    "skipped" -> R.string.run_status_skipped
    else -> null
  }
}

/**
 * The page of one scheduled task: its prompt as the daemon keeps it, its timing, the switch
 * of its state, the moment of its last run, the action that runs it now, and the runs it
 * had, read when the page opens. A run that carries a session opens the page of that
 * session. A refusal or a failure of the daemon is said in the words of the model, above
 * the facts.
 */
@Composable
fun TaskScreen(state: PocketState, id: String) {
  val model = state.tasks
  // The plan reads the list first, and the task stands behind it, for a task that is no
  // longer in the list (a row the daemon just deleted, say).
  val task = model.schedule(id)
  LaunchedEffect(id) {
    model.loadRuns(id)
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
      Text(
        text = task?.title ?: "",
        style = MaterialTheme.typography.titleLarge,
        modifier = Modifier.weight(1f),
      )
    }
    model.error?.let { message ->
      Text(
        text = message,
        color = MaterialTheme.colorScheme.error,
        style = MaterialTheme.typography.bodyMedium,
        modifier = Modifier.padding(horizontal = 16.dp),
      )
    }
    if (task != null) {
      Box(
        modifier = Modifier
          .fillMaxWidth()
          .padding(horizontal = 16.dp, vertical = 8.dp)
          .background(MaterialTheme.colorScheme.surfaceContainerHighest, RoundedCornerShape(8.dp))
          .padding(8.dp),
      ) {
        Text(
          text = task.prompt,
          style = MaterialTheme.typography.bodySmall,
          fontFamily = FontFamily.Monospace,
        )
      }
      Row(
        modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
      ) {
        Icon(
          PocketIcons.Clock,
          contentDescription = null,
          tint = MaterialTheme.colorScheme.onSurfaceVariant,
          modifier = Modifier.size(16.dp),
        )
        Text(
          text = ScheduleWords.timingWords(task),
          style = MaterialTheme.typography.bodySmall,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      }
      Row(
        modifier = Modifier
          .fillMaxWidth()
          .padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
      ) {
        Text(
          text = stringResource(R.string.task_enabled),
          style = MaterialTheme.typography.bodyMedium,
          modifier = Modifier.weight(1f),
        )
        val enabledLabel = stringResource(R.string.task_enabled)
        Switch(
          checked = task.enabled,
          onCheckedChange = { enabled -> state.onTasks { setEnabled(id, enabled) } },
          modifier = Modifier.semantics { contentDescription = enabledLabel },
        )
      }
      Text(
        text = stringResource(R.string.task_last_run, ScheduleWords.moment(task.lastRunAt)),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
      )
      Text(
        text = stringResource(R.string.task_runs_count, task.runCount),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
      )
      Button(
        onClick = { state.onTasks { runNow(id) } },
        enabled = id !in model.busy,
        modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
      ) {
        Icon(PocketIcons.Play, contentDescription = null)
        Text(
          text = stringResource(R.string.action_run_now),
          modifier = Modifier.padding(start = 8.dp),
        )
      }
    }
    Text(
      text = stringResource(R.string.task_runs_header),
      style = MaterialTheme.typography.titleSmall,
      modifier = Modifier.padding(16.dp),
    )
    val runs = model.runs[id] ?: emptyList()
    if (runs.isEmpty()) {
      Text(
        text = stringResource(R.string.task_no_runs),
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(horizontal = 16.dp),
      )
    } else {
      LazyColumn(modifier = Modifier.weight(1f)) {
        // Each row carries its identifier: the identity of a row survives a reorder or a
        // removal, and two runs never read as one.
        items(runs, key = { it.id }) { run ->
          RunRow(run) {
            if (run.sessionId.isNotEmpty()) {
              state.open(Page.SessionPage(run.sessionId))
            }
          }
          HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        }
      }
    }
  }
}

/** One row of the runs: the moment, the state, and the reason or the error on two lines at most. */
@Composable
private fun RunRow(run: ScheduleRun, onOpen: () -> Unit) {
  Column(
    modifier = Modifier
      .fillMaxWidth()
      .then(if (run.sessionId.isNotEmpty()) Modifier.clickable(onClick = onOpen) else Modifier)
      .padding(horizontal = 16.dp, vertical = 8.dp),
    verticalArrangement = Arrangement.spacedBy(4.dp),
  ) {
    Text(
      text = ScheduleWords.moment(run.createdAt),
      style = MaterialTheme.typography.bodySmall,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    Row(
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      Text(
        text = runStatusWord(run.status)?.let { stringResource(it) } ?: run.status,
        style = MaterialTheme.typography.bodySmall,
        color = if (run.status == "failed") {
          MaterialTheme.colorScheme.error
        } else {
          MaterialTheme.colorScheme.onSurfaceVariant
        },
      )
      val detail = run.error.ifEmpty { run.reason }
      if (detail.isNotEmpty()) {
        Text(
          text = detail,
          style = MaterialTheme.typography.bodySmall,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
          maxLines = 2,
          modifier = Modifier.weight(1f),
        )
      }
    }
  }
}
