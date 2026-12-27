package com.thinnytt.pocket.wear

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.wear.compose.material3.Button
import androidx.wear.compose.material3.ButtonDefaults
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.Text
import com.thinnytt.pocket.core.ApprovalDecision
import kotlinx.coroutines.launch

/**
 * The page of an approval: the name of the tool, its description on four lines at most,
 * and the two buttons of the answer. Each calls resolve; the home comes back when the
 * model no longer holds the approval, which is at once after an accepted answer. The
 * payload and the transcript of the tool never show on the watch.
 */
@Composable
fun WearApprovalScreen(state: WearState, approvalId: String) {
  val approval = state.sessions.approvals.firstOrNull { candidate -> candidate.id == approvalId }
  if (approval == null) {
    // An approval nobody holds any more: the home comes back at once.
    LaunchedEffect(approvalId) {
      state.back()
    }
    return
  }
  Column(
    modifier = Modifier
      .fillMaxSize()
      .padding(16.dp),
    verticalArrangement = Arrangement.spacedBy(12.dp),
  ) {
    Text(text = approval.toolName, style = MaterialTheme.typography.titleMedium)
    Text(
      text = approval.description,
      style = MaterialTheme.typography.bodyMedium,
      maxLines = 4,
      overflow = TextOverflow.Ellipsis,
    )
    // The words of a failed answer: a daemon away or a refusal is said where the owner
    // stands, and the next action clears them (the model does).
    state.sessions.error?.let { message ->
      Text(
        text = message,
        color = MaterialTheme.colorScheme.error,
        style = MaterialTheme.typography.bodySmall,
        maxLines = 3,
        overflow = TextOverflow.Ellipsis,
      )
    }
    Button(
      onClick = {
        state.scope.launch { state.sessions.resolve(approval.id, ApprovalDecision.ALLOW) }
      },
      modifier = Modifier.fillMaxWidth(),
    ) {
      Text(text = stringResource(R.string.wear_approval_allow))
    }
    Button(
      onClick = {
        state.scope.launch { state.sessions.resolve(approval.id, ApprovalDecision.DENY) }
      },
      modifier = Modifier.fillMaxWidth(),
      colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error),
    ) {
      Text(text = stringResource(R.string.wear_approval_deny))
    }
  }
}
