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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathBuilder
import androidx.compose.ui.graphics.vector.path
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
          is Page.SessionPage -> MissingPage(state)
          Page.NewOrderPage -> MissingPage(state)
          is Page.TaskPage -> MissingPage(state)
          Page.SettingsPage -> MissingPage(state)
        }
      } else {
        when (state.tab) {
          PocketTab.HOME -> GlanceScreen(state)
          PocketTab.SESSIONS -> MissingTab(state.tab)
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

/** The icons of the application: minimal vectors kept with the screens that use them. */
internal object PocketIcons {

  /** The arrow of a page that comes back. */
  val Back: ImageVector = icon("Back") {
    moveTo(20f, 11f)
    horizontalLineTo(7.83f)
    lineToRelative(5.59f, -5.59f)
    lineTo(12f, 4f)
    lineToRelative(-8f, 8f)
    lineToRelative(8f, 8f)
    lineToRelative(1.41f, -1.41f)
    lineTo(7.83f, 13f)
    horizontalLineTo(20f)
    verticalLineToRelative(-2f)
    close()
  }

  val Home: ImageVector = icon("Home") {
    moveTo(12f, 5.69f)
    lineToRelative(5f, 4.5f)
    verticalLineTo(18f)
    horizontalLineToRelative(-2f)
    verticalLineToRelative(-6f)
    horizontalLineTo(9f)
    verticalLineToRelative(6f)
    horizontalLineTo(7f)
    verticalLineToRelative(-7.81f)
    lineToRelative(5f, -4.5f)
    moveTo(12f, 3f)
    lineTo(2f, 12f)
    horizontalLineToRelative(3f)
    verticalLineToRelative(8f)
    horizontalLineToRelative(6f)
    verticalLineToRelative(-6f)
    horizontalLineToRelative(2f)
    verticalLineToRelative(6f)
    horizontalLineToRelative(6f)
    verticalLineToRelative(-8f)
    horizontalLineToRelative(3f)
    lineTo(12f, 3f)
    close()
  }

  val Sessions: ImageVector = icon("Sessions") {
    moveTo(3f, 13f)
    horizontalLineToRelative(2f)
    verticalLineToRelative(-2f)
    horizontalLineTo(3f)
    verticalLineToRelative(2f)
    close()
    moveTo(3f, 17f)
    horizontalLineToRelative(2f)
    verticalLineToRelative(-2f)
    horizontalLineTo(3f)
    verticalLineToRelative(2f)
    close()
    moveTo(3f, 9f)
    horizontalLineToRelative(2f)
    verticalLineTo(7f)
    horizontalLineTo(3f)
    verticalLineToRelative(2f)
    close()
    moveTo(7f, 13f)
    horizontalLineToRelative(14f)
    verticalLineToRelative(-2f)
    horizontalLineTo(7f)
    verticalLineToRelative(2f)
    close()
    moveTo(7f, 17f)
    horizontalLineToRelative(14f)
    verticalLineToRelative(-2f)
    horizontalLineTo(7f)
    verticalLineToRelative(2f)
    close()
    moveTo(7f, 9f)
    horizontalLineToRelative(14f)
    verticalLineTo(7f)
    horizontalLineTo(7f)
    verticalLineToRelative(2f)
    close()
  }

  val Tasks: ImageVector = icon("Tasks") {
    moveTo(11.99f, 2f)
    curveTo(6.47f, 2f, 2f, 6.48f, 2f, 12f)
    curveToRelative(4.47f, 10f, 9.99f, 10f, 9.99f, 10f)
    curveTo(17.52f, 22f, 22f, 17.52f, 22f, 12f)
    reflectiveCurveTo(17.52f, 2f, 11.99f, 2f)
    close()
    moveTo(12f, 20f)
    curveToRelative(-4.42f, 0f, -8f, -3.58f, -8f, -8f)
    reflectiveCurveToRelative(3.58f, -8f, 8f, -8f)
    reflectiveCurveToRelative(8f, 3.58f, 8f, 8f)
    reflectiveCurveToRelative(-3.58f, 8f, -8f, 8f)
    close()
    moveToRelative(0.5f, -13f)
    horizontalLineTo(11f)
    verticalLineToRelative(6f)
    lineToRelative(5.25f, 3.15f)
    lineToRelative(0.75f, -1.23f)
    lineToRelative(-4.5f, -2.67f)
    close()
  }

  val Assistant: ImageVector = icon("Assistant") {
    moveTo(20f, 2f)
    horizontalLineTo(4f)
    curveToRelative(-1.1f, 0f, -1.99f, 0.9f, -1.99f, 2f)
    lineTo(2f, 22f)
    lineToRelative(4f, -4f)
    horizontalLineToRelative(14f)
    curveToRelative(1.1f, 0f, 2f, -0.9f, 2f, -2f)
    verticalLineTo(4f)
    curveToRelative(0f, -1.1f, -0.9f, -2f, -2f, -2f)
    close()
  }

  /** One icon of the project: a square of 24, drawn in black, tinted by the one who shows it. */
  private fun icon(name: String, block: PathBuilder.() -> Unit): ImageVector {
    return ImageVector.Builder(
      name = name,
      defaultWidth = 24.dp,
      defaultHeight = 24.dp,
      viewportWidth = 24f,
      viewportHeight = 24f,
    )
      .path(fill = SolidColor(Color.Black), pathBuilder = block)
      .build()
  }
}
