package com.thinnytt.pocket.app

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.thinnytt.pocket.core.Schedule

/**
 * The tab of the tasks: the rows in the order of the daemon, each with its title, the words
 * of its timing, the moment it runs next, the line of a folder the daemon cannot find, and
 * the switch that turns it on or off. A tap on a row opens the page of the task. Without a
 * task: the muted line that says none is scheduled.
 */
@Composable
fun TasksScreen(state: PocketState) {
  Column(modifier = Modifier.fillMaxSize()) {
    Text(
      text = stringResource(R.string.tab_tasks),
      style = MaterialTheme.typography.headlineSmall,
      modifier = Modifier.padding(16.dp),
    )
    val tasks = state.tasks.schedules
    if (tasks.isEmpty()) {
      Text(
        text = stringResource(R.string.tasks_empty),
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier
          .padding(16.dp)
          .weight(1f),
      )
    } else {
      LazyColumn(modifier = Modifier.weight(1f)) {
        // Each row carries its identifier: the identity of a row survives a reorder or a
        // removal, and two tasks never read as one.
        items(tasks, key = { it.id }) { task ->
          TaskRow(
            task = task,
            onOpen = { state.open(Page.TaskPage(task.id)) },
            onEnabled = { enabled -> state.onTasks { setEnabled(task.id, enabled) } },
          )
          HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        }
      }
    }
  }
}

/** One row of the list: the facts at the left, the switch at the right, the whole row opens the page. */
@Composable
private fun TaskRow(task: Schedule, onOpen: () -> Unit, onEnabled: (Boolean) -> Unit) {
  val enabledLabel = stringResource(R.string.task_enabled)
  Row(
    modifier = Modifier
      .fillMaxWidth()
      .clickable(onClick = onOpen)
      .padding(16.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(8.dp),
  ) {
    Column(
      modifier = Modifier.weight(1f),
      verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
      Text(text = task.title, style = MaterialTheme.typography.titleMedium)
      Text(
        text = ScheduleWords.timingWords(task),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
      val next = ScheduleWords.moment(task.nextRunAt)
      Text(
        text = if (next == "-") {
          stringResource(R.string.task_no_next_run)
        } else {
          stringResource(R.string.task_next_run, next)
        },
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
      if (task.folderMissing) {
        Text(
          text = stringResource(R.string.task_folder_missing),
          style = MaterialTheme.typography.bodySmall,
          color = MaterialTheme.colorScheme.error,
        )
      }
    }
    Switch(
      checked = task.enabled,
      onCheckedChange = onEnabled,
      modifier = Modifier.semantics { contentDescription = enabledLabel },
    )
  }
}
