package com.thinnytt.pocket.app

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.thinnytt.pocket.core.Approval
import com.thinnytt.pocket.core.ApprovalDecision

/**
 * The card of one approval that waits for the owner: what the tool is, what it asks to do,
 * what it would receive, a note for the Mac, and the two answers. The decision comes back
 * with the note, empty when the owner wrote none. The state of the card is remembered by
 * the identifier of the approval: a card that leaves takes its fold and its note with it.
 */
@Composable
fun ApprovalCard(approval: Approval, onDecide: (ApprovalDecision, String?) -> Unit) {
  var payloadShown by remember(approval.id) { mutableStateOf(false) }
  var note by remember(approval.id) { mutableStateOf("") }
  Column(
    modifier = Modifier
      .fillMaxWidth()
      .border(BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant), RoundedCornerShape(8.dp))
      .padding(16.dp),
    verticalArrangement = Arrangement.spacedBy(8.dp),
  ) {
    Text(text = approval.toolName, style = MaterialTheme.typography.titleSmall)
    Text(text = approval.description, style = MaterialTheme.typography.bodyMedium)
    if (!payloadShown) {
      TextButton(onClick = { payloadShown = true }) {
        Text(text = stringResource(R.string.approval_details))
      }
    } else {
      Text(
        text = approval.payloadJson,
        style = MaterialTheme.typography.bodySmall,
        fontFamily = FontFamily.Monospace,
        maxLines = 8,
        overflow = TextOverflow.Ellipsis,
      )
      TextButton(onClick = { payloadShown = false }) {
        Text(text = stringResource(R.string.transcript_less))
      }
    }
    OutlinedTextField(
      value = note,
      onValueChange = { value -> note = value },
      label = { Text(stringResource(R.string.approval_note_hint)) },
      singleLine = true,
      modifier = Modifier.fillMaxWidth(),
    )
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      OutlinedButton(onClick = { onDecide(ApprovalDecision.DENY, note.ifBlank { null }) }) {
        Text(text = stringResource(R.string.approval_deny))
      }
      Button(onClick = { onDecide(ApprovalDecision.ALLOW, note.ifBlank { null }) }) {
        Text(text = stringResource(R.string.approval_allow))
      }
    }
  }
}
