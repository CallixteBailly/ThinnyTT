package com.thinnytt.pocket.wear

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.ui.res.stringResource
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.rememberScalingLazyListState
import androidx.wear.compose.material3.ListHeader
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.Text
import androidx.wear.compose.material3.TextButton

/**
 * The screen of pairing on the watch: the address of the daemon, the six digits shown on
 * the Mac, the name of this watch. The watch pairs on its own, with its own code.
 *
 * A list that scales and scrolls, like the screen of the glance: on the round display of a
 * watch, a column of a fixed height would push the button of pairing under the keyboard.
 */
@Composable
fun PairingScreen(state: WearState) {
  var address by rememberSaveable { mutableStateOf("") }
  var code by rememberSaveable { mutableStateOf("") }
  var name by rememberSaveable { mutableStateOf("") }
  val listState = rememberScalingLazyListState()
  ScalingLazyColumn(modifier = Modifier.fillMaxSize(), state = listState) {
    item { ListHeader { Text(text = stringResource(R.string.pairing_title)) } }
    item {
      Text(text = stringResource(R.string.pairing_address_label), style = MaterialTheme.typography.labelMedium)
    }
    item {
      BasicTextField(
        value = address,
        onValueChange = { value -> address = value },
        textStyle = TextStyle(color = MaterialTheme.colorScheme.onSurface, fontSize = 13.sp),
        modifier = Modifier.fillMaxWidth(),
      )
    }
    item {
      Text(text = stringResource(R.string.pairing_code_label), style = MaterialTheme.typography.labelMedium)
    }
    item {
      BasicTextField(
        value = code,
        onValueChange = { value -> code = value },
        textStyle = TextStyle(color = MaterialTheme.colorScheme.onSurface, fontSize = 13.sp),
        modifier = Modifier.fillMaxWidth(),
      )
    }
    item {
      Text(text = stringResource(R.string.pairing_name_label), style = MaterialTheme.typography.labelMedium)
    }
    item {
      BasicTextField(
        value = name,
        onValueChange = { value -> name = value },
        textStyle = TextStyle(color = MaterialTheme.colorScheme.onSurface, fontSize = 13.sp),
        modifier = Modifier.fillMaxWidth(),
      )
    }
    // The error of the pairing, or the reason a paired watch came back here: its token
    // was revoked on the Mac. Said in words in both cases.
    (state.pairingError ?: state.glanceError)?.let { message ->
      item {
        Text(text = message, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.labelSmall)
      }
    }
    item {
      TextButton(
        onClick = { state.pair(address, code, name) },
        enabled = !state.busy,
        modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
      ) {
        Text(
          text = if (state.busy) {
            stringResource(R.string.pairing_working)
          } else {
            stringResource(R.string.pairing_connect)
          }
        )
      }
    }
  }
}
