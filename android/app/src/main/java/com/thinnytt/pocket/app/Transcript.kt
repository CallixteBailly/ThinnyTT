package com.thinnytt.pocket.app

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.thinnytt.pocket.core.ChatMessage
import com.thinnytt.pocket.core.SessionDetail
import com.thinnytt.pocket.core.model.LiveText

/**
 * The transcript of a session: the messages the daemon stored, then the text and the
 * reasoning the session is streaming, at the end. The list takes the height left and stays
 * at its end: it opens at the last row, and every message or piece of the stream that
 * arrives brings it back there, without an animation.
 */
@Composable
fun Transcript(detail: SessionDetail?, live: LiveText?, modifier: Modifier = Modifier) {
  val messages = detail?.messages ?: emptyList()
  val list = rememberLazyListState()
  // The end of the content: one row per message, plus the block of the stream when it lives.
  val streams = live != null && (live.text.isNotEmpty() || live.thinking.isNotEmpty())
  val last = messages.size + if (streams) 1 else 0
  LaunchedEffect(messages.size, live?.text, live?.thinking) {
    if (last > 0) {
      list.scrollToItem(last - 1)
    }
  }
  LazyColumn(state = list, modifier = modifier) {
    if (last == 0) {
      item {
        Text(
          text = stringResource(R.string.session_no_messages),
          style = MaterialTheme.typography.bodyMedium,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
          modifier = Modifier.padding(16.dp),
        )
      }
    }
    // Each message carries its identifier: the state remembered per row (a folded line)
    // stays with its message when the transcript moves.
    items(messages, key = { it.id }) { message ->
      MessageRow(message)
    }
    if (streams) {
      item(key = "live") {
        Column(
          modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 8.dp),
          verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
          val current = live!!
          if (current.thinking.isNotEmpty()) {
            Text(
              text = current.thinking,
              style = MaterialTheme.typography.bodySmall,
              color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
          }
          if (current.text.isNotEmpty()) {
            Text(text = current.text, style = MaterialTheme.typography.bodyLarge)
          }
        }
      }
    }
  }
}

/** The row of one message of the transcript, in the shape its kind asks for. */
@Composable
private fun MessageRow(message: ChatMessage) {
  when {
    message.isUser -> UserRow(message)
    message.isAssistantText -> PlainRow(message.content)
    message.isThinking -> FoldRow(
      label = stringResource(R.string.transcript_thinking),
      body = message.content,
      console = false,
      failed = false,
    )
    message.isToolCall -> FoldRow(
      label = message.toolName + " " + message.toolInput,
      body = message.toolInput,
      console = true,
      failed = false,
    )
    message.isToolResult -> FoldRow(
      label = if (message.isToolFailed) {
        stringResource(R.string.transcript_tool_failed)
      } else {
        stringResource(R.string.transcript_tool_result)
      },
      body = message.toolOutput,
      console = true,
      failed = message.isToolFailed,
    )
    message.isError -> PlainRow(message.content, color = MaterialTheme.colorScheme.error)
  }
}

/** The message of the user: a box of the highest surface, rounded on its right. */
@Composable
private fun UserRow(message: ChatMessage) {
  Box(
    modifier = Modifier
      .padding(horizontal = 16.dp, vertical = 4.dp)
      .background(
        MaterialTheme.colorScheme.surfaceContainerHighest,
        RoundedCornerShape(topEnd = 12.dp, bottomEnd = 12.dp),
      )
      .padding(8.dp),
  ) {
    Text(text = message.content, style = MaterialTheme.typography.bodyLarge)
  }
}

/** The text of the assistant, plain on the left, without a box. */
@Composable
private fun PlainRow(text: String, color: Color? = null) {
  Text(
    text = text,
    style = MaterialTheme.typography.bodyLarge,
    color = color ?: MaterialTheme.colorScheme.onSurface,
    modifier = Modifier
      .fillMaxWidth()
      .padding(horizontal = 16.dp, vertical = 4.dp),
  )
}

/**
 * One line that unfolds: the reasoning of the agent, a tool call, or the result of a tool.
 * The line is the only thing at rest; a tap unfolds the whole text the daemon carries, and
 * a tap on Less folds it back. A line of a tool, its call, its input and its result alike,
 * is written as the console of the Mac writes it, in monospace; a result in failure is
 * written in the colour of the errors.
 */
@Composable
private fun FoldRow(label: String, body: String, console: Boolean, failed: Boolean) {
  var unfolded by remember { mutableStateOf(false) }
  val color = if (failed) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant
  if (!unfolded) {
    Row(
      modifier = Modifier
        .fillMaxWidth()
        .clickable { unfolded = true }
        .padding(horizontal = 16.dp, vertical = 4.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      Text(
        text = label,
        style = MaterialTheme.typography.bodySmall,
        fontFamily = if (console) FontFamily.Monospace else null,
        color = color,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier.weight(1f, fill = false),
      )
      Icon(PocketIcons.Chevron, contentDescription = null, tint = color)
    }
  } else {
    Column(
      modifier = Modifier
        .fillMaxWidth()
        .padding(horizontal = 16.dp, vertical = 4.dp),
      verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
      Text(
        text = label,
        style = MaterialTheme.typography.bodySmall,
        fontFamily = if (console) FontFamily.Monospace else null,
        color = color,
      )
      Text(
        text = body,
        style = MaterialTheme.typography.bodySmall,
        fontFamily = if (console) FontFamily.Monospace else null,
        color = MaterialTheme.colorScheme.onSurface,
      )
      TextButton(onClick = { unfolded = false }) {
        Text(text = stringResource(R.string.transcript_less))
      }
    }
  }
}
