package com.thinnytt.pocket.app

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.thinnytt.pocket.core.NewOrder

/**
 * The page of a new order: the project of the Mac, the agent that comes with it, the order
 * itself. Starting it closes the page, brings the tabs back on the sessions, and opens the
 * page of the session the daemon created.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NewOrderScreen(state: PocketState) {
  var selected by remember { mutableStateOf<String?>(null) }
  var expanded by remember { mutableStateOf(false) }
  var hint by remember { mutableStateOf("") }
  // The projects are read through the model of the sessions: a failure of the daemon is
  // said in the words of the model, and the page stands.
  LaunchedEffect(Unit) {
    state.onSessions { readProjects() }
  }
  val projects = state.sessions.projects
  LaunchedEffect(projects) {
    if (selected == null) {
      selected = projects.firstOrNull()?.id
    }
  }
  val project = projects.firstOrNull { it.id == selected }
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
        text = stringResource(R.string.new_order_title),
        style = MaterialTheme.typography.headlineSmall,
      )
    }
    SessionsErrorLine(state.sessions.error, Modifier.padding(horizontal = 16.dp))
    Column(
      modifier = Modifier
        .fillMaxSize()
        .verticalScroll(rememberScrollState())
        .padding(16.dp),
      verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
      ExposedDropdownMenuBox(
        expanded = expanded,
        onExpandedChange = { value -> expanded = value },
      ) {
        OutlinedTextField(
          value = project?.name ?: stringResource(R.string.new_order_no_project),
          onValueChange = {},
          label = { Text(stringResource(R.string.new_order_project)) },
          readOnly = true,
          singleLine = true,
          trailingIcon = { Icon(PocketIcons.Chevron, contentDescription = null) },
          modifier = Modifier
            .fillMaxWidth()
            .menuAnchor(),
        )
        ExposedDropdownMenu(
          expanded = expanded && projects.isNotEmpty(),
          onDismissRequest = { expanded = false },
        ) {
          for (one in projects) {
            DropdownMenuItem(
              text = { Text(one.name) },
              onClick = {
                selected = one.id
                expanded = false
              },
            )
          }
        }
      }
      if (project != null) {
        Text(
          text = stringResource(R.string.new_order_agent, project.defaultAgent),
          style = MaterialTheme.typography.bodyMedium,
        )
      }
      OutlinedTextField(
        value = hint,
        onValueChange = { value -> hint = value },
        label = { Text(stringResource(R.string.new_order_hint)) },
        minLines = 3,
        maxLines = 8,
        modifier = Modifier.fillMaxWidth(),
      )
      Button(
        onClick = {
          val text = hint
          val projectId = selected
          state.onSessions {
            val session = create(NewOrder(text, projectId, null, null))
            if (session != null) {
              state.selectTab(PocketTab.SESSIONS)
              state.back()
              state.open(Page.SessionPage(session.id))
            }
          }
        },
        enabled = hint.isNotBlank(),
        modifier = Modifier.fillMaxWidth(),
      ) {
        Icon(PocketIcons.Send, contentDescription = null)
        Text(
          text = stringResource(R.string.new_order_start),
          modifier = Modifier.padding(start = 8.dp),
        )
      }
    }
  }
}
