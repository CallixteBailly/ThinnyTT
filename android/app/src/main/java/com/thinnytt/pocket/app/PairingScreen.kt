package com.thinnytt.pocket.app

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp

/**
 * The screen of pairing: the address of the daemon, the six digits shown on the Mac, the
 * name of this device. The errors of the daemon are shown in words.
 */
@Composable
fun PairingScreen(state: PocketState) {
  Column(
    modifier = Modifier
      .fillMaxSize()
      .verticalScroll(rememberScrollState())
      .padding(16.dp),
    verticalArrangement = Arrangement.spacedBy(16.dp),
  ) {
    Text(
      text = stringResource(R.string.pairing_title),
      style = MaterialTheme.typography.headlineSmall,
    )
    OutlinedTextField(
      value = state.pairingAddress,
      onValueChange = { value -> state.pairingAddress = value },
      label = { Text(stringResource(R.string.pairing_address_label)) },
      placeholder = { Text(stringResource(R.string.pairing_address_placeholder)) },
      singleLine = true,
      keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
      modifier = Modifier.fillMaxWidth(),
    )
    OutlinedTextField(
      value = state.pairingCode,
      onValueChange = { value -> state.pairingCode = value },
      label = { Text(stringResource(R.string.pairing_code_label)) },
      singleLine = true,
      keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
      modifier = Modifier.fillMaxWidth(),
    )
    OutlinedTextField(
      value = state.pairingName,
      onValueChange = { value -> state.pairingName = value },
      label = { Text(stringResource(R.string.pairing_name_label)) },
      singleLine = true,
      modifier = Modifier.fillMaxWidth(),
    )
    // The error of the pairing, or the reason a paired device came back here: its token
    // was revoked on the Mac. Said in words in both cases.
    (state.pairingError ?: state.glanceError)?.let { message ->
      Text(text = message, color = MaterialTheme.colorScheme.error)
    }
    Button(
      onClick = { state.pair(state.pairingAddress, state.pairingCode, state.pairingName) },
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
