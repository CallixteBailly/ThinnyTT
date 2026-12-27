package com.thinnytt.pocket.app

import android.Manifest
import android.content.pm.PackageManager
import android.speech.SpeechRecognizer
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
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
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.thinnytt.pocket.core.AssistantMessage
import com.thinnytt.pocket.core.LinkState

/**
 * The tab of the assistant: the thread of the Mac opened at its end, the reply as it
 * streams, the state of the link and of the two voices of the device, and the composer at
 * the foot. The microphone fills the field with the words heard and marks the order as
 * spoken; nothing leaves for the daemon by the microphone alone.
 */
@Composable
fun AssistantScreen(state: PocketState) {
  val model = state.assistant
  val context = LocalContext.current
  val listener = state.deps.listener
  var order by remember { mutableStateOf("") }
  // True while the order in the field was heard by the recognizer: the reply of such an
  // order is read aloud by the device. Typing over it, or sending, clears the mark.
  var heard by remember { mutableStateOf(false) }
  // The code the recognizer said when it failed: the timeout says nothing was heard, any
  // other code says the voice was not understood.
  var heardError by remember { mutableStateOf<Int?>(null) }
  val listeningLabel = stringResource(R.string.assistant_listening)
  val speakLabel = stringResource(R.string.assistant_speak)

  fun listen() {
    heardError = null
    model.hearing = true
    listener.listen(
      onResult = { text ->
        // The recognition ended by itself: the screen marks the device at rest again.
        model.hearing = false
        listener.stop()
        order = text
        heard = true
      },
      onError = { code ->
        model.hearing = false
        listener.stop()
        heardError = code
      },
    )
  }

  // The microphone asks for the permission of the recorder at the first tap; a permission
  // already granted, or the answer of the launcher, starts one recognition.
  val micPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
    if (granted) {
      listen()
    }
  }

  fun onMic() {
    if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
      listen()
    } else {
      micPermission.launch(Manifest.permission.RECORD_AUDIO)
    }
  }

  Column(modifier = Modifier.fillMaxSize()) {
    Text(
      text = stringResource(R.string.tab_assistant),
      style = MaterialTheme.typography.headlineSmall,
      modifier = Modifier.padding(16.dp),
    )
    if (state.linkState != LinkState.CONNECTED) {
      Text(
        text = stringResource(R.string.assistant_link_down),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
      )
    }
    SessionsErrorLine(model.error, Modifier.padding(horizontal = 16.dp))
    heardError?.let { code ->
      SessionsErrorLine(
        stringResource(
          if (code == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) R.string.voice_nothing_heard else R.string.voice_error,
        ),
        Modifier.padding(horizontal = 16.dp),
      )
    }
    if (model.hearing) {
      Text(
        text = listeningLabel,
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
      )
    }
    if (model.speaking) {
      Row(
        modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
      ) {
        Icon(
          PocketIcons.Speaker,
          contentDescription = null,
          tint = MaterialTheme.colorScheme.onSurfaceVariant,
          modifier = Modifier.size(16.dp),
        )
        Text(
          text = stringResource(R.string.assistant_speaking),
          style = MaterialTheme.typography.bodySmall,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      }
    }
    val thread = model.messages
    val draft = model.draft
    if (thread.isEmpty() && draft == null) {
      Text(
        text = stringResource(R.string.assistant_empty),
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier
          .weight(1f)
          .padding(16.dp),
      )
    } else {
      val threadState = rememberLazyListState()
      // The thread follows its end: the last message, and the draft being written after it.
      LaunchedEffect(thread.size, draft) {
        val target = if (draft == null) thread.size - 1 else thread.size
        if (target >= 0) {
          threadState.scrollToItem(target)
        }
      }
      LazyColumn(state = threadState, modifier = Modifier.weight(1f)) {
        // Each message carries its identifier: the identity of a row survives a reorder or
        // a removal, and two messages never read as one.
        items(thread, key = { it.id }) { message ->
          MessageRow(message)
        }
        draft?.let { beingWritten ->
          item(key = "assistant-draft") {
            Text(
              text = beingWritten,
              style = MaterialTheme.typography.bodyMedium,
              modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
            )
          }
        }
      }
    }
    if (!listener.available) {
      Text(
        text = stringResource(R.string.voice_no_recognizer),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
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
        onValueChange = { value ->
          order = value
          heard = false
        },
        label = { Text(stringResource(R.string.assistant_hint)) },
        enabled = !model.sending,
        minLines = 1,
        maxLines = 5,
        modifier = Modifier.weight(1f),
      )
      IconButton(
        onClick = { onMic() },
        // One recognition at a time: while the device hears, the button is out of reach,
        // and its description says the state the device is in, not the one at rest.
        enabled = listener.available && !model.sending && !model.hearing,
        modifier = Modifier.semantics {
          contentDescription = if (model.hearing) listeningLabel else speakLabel
        },
      ) {
        Icon(PocketIcons.Mic, contentDescription = null)
      }
      Button(
        onClick = {
          val text = order
          val spoken = heard
          state.onAssistant {
            send(text, spoken)
            // The field empties only when the daemon took the order: on a failure the text
            // stays, under the words of the error, ready to be sent again.
            if (error == null) {
              order = ""
              heard = false
            }
          }
        },
        enabled = !model.sending && order.isNotBlank(),
      ) {
        Text(stringResource(R.string.action_send))
      }
    }
  }
}

/** One message of the thread: the order of the user in a box at the right, the reply of the
 * assistant in plain text at the left, and one muted line per action it took. */
@Composable
private fun MessageRow(message: AssistantMessage) {
  if (message.isUser) {
    Row(
      modifier = Modifier
        .fillMaxWidth()
        .padding(horizontal = 16.dp, vertical = 4.dp),
      horizontalArrangement = Arrangement.End,
    ) {
      Box(
        modifier = Modifier
          .background(MaterialTheme.colorScheme.surfaceContainerHighest, RoundedCornerShape(8.dp))
          .padding(8.dp),
      ) {
        Text(text = message.text, style = MaterialTheme.typography.bodyMedium)
      }
    }
  } else {
    Column(
      modifier = Modifier
        .fillMaxWidth()
        .padding(horizontal = 16.dp, vertical = 4.dp),
      verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
      Text(text = message.text, style = MaterialTheme.typography.bodyMedium)
      for (action in message.actions) {
        Text(
          text = stringResource(R.string.action_summary, action.tool, action.summary),
          style = MaterialTheme.typography.bodySmall,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      }
    }
  }
}
