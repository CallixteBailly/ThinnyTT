package com.thinnytt.pocket.app

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp

/**
 * The shell of the application: the four tabs of the bottom bar, the tab on display, and
 * the pages that open whole over them. A page hides the tabs; the system back closes it
 * (see MainActivity).
 */
@Composable
fun MainScaffold(state: PocketState) {
  Scaffold(
    bottomBar = {
      NavigationBar {
        for (tab in PocketTab.entries) {
          NavigationBarItem(
            selected = state.tab == tab,
            onClick = { state.selectTab(tab) },
            icon = { Icon(iconOf(tab), contentDescription = null) },
            label = { Text(stringResource(tab.label)) },
          )
        }
      }
    },
  ) { padding ->
    Box(
      modifier = Modifier
        .fillMaxSize()
        .padding(padding),
    ) {
      val page = state.top
      if (page != null) {
        when (page) {
          is Page.SessionPage -> SessionScreen(state, page.id)
          Page.NewOrderPage -> NewOrderScreen(state)
          is Page.TaskPage -> MissingPage(state)
          Page.SettingsPage -> SettingsScreen(state)
        }
      } else {
        when (state.tab) {
          PocketTab.HOME -> HomeScreen(state)
          PocketTab.SESSIONS -> SessionsScreen(state)
          PocketTab.TASKS -> MissingTab(state.tab)
          PocketTab.ASSISTANT -> MissingTab(state.tab)
        }
      }
    }
  }
}

/** A tab of plans 4 and 5, not drawn yet: the title of the tab, one line. */
@Composable
private fun MissingTab(tab: PocketTab) {
  Column(
    modifier = Modifier
      .fillMaxSize()
      .padding(16.dp),
    verticalArrangement = Arrangement.spacedBy(16.dp),
  ) {
    Text(
      text = stringResource(tab.label),
      style = MaterialTheme.typography.headlineSmall,
    )
    Text(
      text = stringResource(R.string.page_not_ready),
      style = MaterialTheme.typography.bodyMedium,
    )
  }
}

/** A page of plans 4 and 5, not drawn yet: a back arrow, a title, one line. */
@Composable
private fun MissingPage(state: PocketState) {
  Column(
    modifier = Modifier
      .fillMaxSize()
      .padding(16.dp),
    verticalArrangement = Arrangement.spacedBy(16.dp),
  ) {
    IconButton(onClick = { state.back() }) {
      Icon(PocketIcons.Back, contentDescription = stringResource(R.string.page_back))
    }
    Text(
      text = stringResource(R.string.page_missing_title),
      style = MaterialTheme.typography.headlineSmall,
    )
    Text(
      text = stringResource(R.string.page_not_ready),
      style = MaterialTheme.typography.bodyMedium,
    )
  }
}

/** The icon of a tab. */
private fun iconOf(tab: PocketTab): ImageVector = when (tab) {
  PocketTab.HOME -> PocketIcons.Home
  PocketTab.SESSIONS -> PocketIcons.Sessions
  PocketTab.TASKS -> PocketIcons.Tasks
  PocketTab.ASSISTANT -> PocketIcons.Assistant
}

