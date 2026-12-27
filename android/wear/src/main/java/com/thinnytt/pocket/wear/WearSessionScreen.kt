package com.thinnytt.pocket.wear

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.items
import androidx.wear.compose.foundation.lazy.rememberScalingLazyListState
import androidx.wear.compose.material3.EdgeButton
import androidx.wear.compose.material3.ListHeader
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.Text
import com.thinnytt.pocket.core.ChatMessage
import kotlinx.coroutines.launch

/**
 * The page of a session: the title, its last thirty messages (the reasoning is left out:
 * a watch reads answers, not the thought), the stream at the end when one runs, and the
 * stop of the foot edge for a session that runs or waits. A session in error shows its
 * state in the colour of the errors.
 */
@Composable
fun WearSessionScreen(state: WearState, id: String) {
  // The transcript is read when the page opens; the events of the link keep it fresh.
  LaunchedEffect(id) {
    state.scope.launch { state.sessions.open(id) }
  }
  val session = state.sessions.session(id)
  val detail = state.sessions.details[id]
  val live = state.sessions.live[id]
  val listState = rememberScalingLazyListState()
  // The scaffold places the stop at the foot of the screen and keeps the list clear of
  // it: the last messages and the stream scroll above the button (its names scrollState
  // and edgeButton were read from the artifact of material3 1.7.2).
  ScreenScaffold(
    scrollState = listState,
    edgeButton = {
      if (session != null && (session.isRunning || session.isWaiting)) {
        EdgeButton(onClick = { state.scope.launch { state.sessions.cancel(id) } }) {
          Text(text = stringResource(R.string.wear_stop))
        }
      }
    },
  ) {
    ScalingLazyColumn(modifier = Modifier.fillMaxSize(), state = listState) {
      session?.title?.let { title ->
        item { ListHeader { Text(text = title) } }
      }
      // The words of a failed stop: a daemon away or a refusal is said where the owner
      // stands, and the next action clears them (the model does).
      state.sessions.error?.let { message ->
        item(key = "action-error") {
          Text(
            text = message,
            color = MaterialTheme.colorScheme.error,
            style = MaterialTheme.typography.bodySmall,
            maxLines = 3,
            overflow = TextOverflow.Ellipsis,
          )
        }
      }
      if (session != null && session.isFailed) {
        item {
          Text(
            text = stringResource(R.string.state_error),
            color = MaterialTheme.colorScheme.error,
            style = MaterialTheme.typography.bodyMedium,
          )
        }
      }
      val messages = detail?.messages.orEmpty().takeLast(30)
      if (detail == null || messages.isEmpty()) {
        item {
          Text(
            text = stringResource(R.string.wear_messages_none),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
          )
        }
      } else {
        items(messages, key = { message -> message.id }) { message ->
          MessageLine(message)
        }
      }
      if (live != null && live.text.isNotEmpty()) {
        item(key = "live") {
          Text(text = live.text, style = MaterialTheme.typography.bodyLarge)
        }
      }
    }
  }
}

/**
 * The line of one message: the order of the user, the answer of the assistant, and one
 * line for a tool call, its name alone. The reasoning, the payload and the result of the
 * tools never show on a watch.
 */
@Composable
private fun MessageLine(message: ChatMessage) {
  when {
    message.isUser -> Text(
      text = message.content,
      style = MaterialTheme.typography.bodyLarge,
    )
    message.isAssistantText -> Text(
      text = message.content,
      style = MaterialTheme.typography.bodyMedium,
    )
    message.isToolCall -> Text(
      text = stringResource(R.string.wear_tool_item, message.toolName),
      style = MaterialTheme.typography.bodySmall,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
      maxLines = 1,
      overflow = TextOverflow.Ellipsis,
    )
  }
}
