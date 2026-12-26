package com.thinnytt.pocket.wear

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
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
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.Text
import androidx.wear.compose.material3.TextButton

/**
 * The screen of pairing on the watch: the address of the daemon, the six digits shown on
 * the Mac, the name of this watch. The watch pairs on its own, with its own code.
 */
@Composable
fun PairingScreen(state: WearState) {
  var address by rememberSaveable { mutableStateOf("") }
  var code by rememberSaveable { mutableStateOf("") }
  var name by rememberSaveable { mutableStateOf("") }
  Column(
    modifier = Modifier
      .fillMaxSize()
      .padding(16.dp),
    verticalArrangement = Arrangement.spacedBy(8.dp),
  ) {
    Text(text = stringResource(R.string.pairing_title), style = MaterialTheme.typography.titleMedium)
    Text(text = stringResource(R.string.pairing_address_label), style = MaterialTheme.typography.labelMedium)
    BasicTextField(
      value = address,
      onValueChange = { value -> address = value },
      textStyle = TextStyle(color = MaterialTheme.colorScheme.onSurface, fontSize = 13.sp),
      modifier = Modifier.fillMaxWidth(),
    )
    Text(text = stringResource(R.string.pairing_code_label), style = MaterialTheme.typography.labelMedium)
    BasicTextField(
      value = code,
      onValueChange = { value -> code = value },
      textStyle = TextStyle(color = MaterialTheme.colorScheme.onSurface, fontSize = 13.sp),
      modifier = Modifier.fillMaxWidth(),
    )
    Text(text = stringResource(R.string.pairing_name_label), style = MaterialTheme.typography.labelMedium)
    BasicTextField(
      value = name,
      onValueChange = { value -> name = value },
      textStyle = TextStyle(color = MaterialTheme.colorScheme.onSurface, fontSize = 13.sp),
      modifier = Modifier.fillMaxWidth(),
    )
    // The error of the pairing, or the reason a paired watch came back here: its token
    // was revoked on the Mac. Said in words in both cases.
    (state.pairingError ?: state.glanceError)?.let { message ->
      Text(text = message, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.labelSmall)
    }
    TextButton(
      onClick = { state.pair(address, code, name) },
      enabled = !state.busy,
      modifier = Modifier.fillMaxWidth(),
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
