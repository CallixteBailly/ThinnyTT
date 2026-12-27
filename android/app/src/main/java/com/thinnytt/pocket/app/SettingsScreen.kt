package com.thinnytt.pocket.app

import android.content.Context
import android.content.Intent
import android.provider.Settings
import android.util.Log
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.core.app.NotificationManagerCompat

/**
 * The settings of the phone: the device paired, the watch of the link, the notifications,
 * the voice, the version, and the button that forgets the daemon. A switch writes its
 * preference at once; the state of the switch is kept here, the preferences of the device
 * are not read again by the screens.
 */
@Composable
fun SettingsScreen(state: PocketState) {
  var keepLink by remember { mutableStateOf(state.prefs.keepLink) }
  var notifySessions by remember { mutableStateOf(state.prefs.notifySessions) }
  var notifyApprovals by remember { mutableStateOf(state.prefs.notifyApprovals) }
  var notifyTasks by remember { mutableStateOf(state.prefs.notifyTasks) }
  var voiceReplies by remember { mutableStateOf(state.prefs.voiceReplies) }
  var confirmUnpair by remember { mutableStateOf(false) }
  val context = LocalContext.current
  // The permission of the notifications, asked when a switch turns on (Android 13 and
  // later), never before and never at the launch.
  val askNotifications = rememberNotificationPermission()
  // Read at each composition: once the user grants the permission in the system settings
  // and comes back, the row must leave without the page leaving the composition.
  val notificationsAllowed = NotificationManagerCompat.from(context).areNotificationsEnabled()
  Column(modifier = Modifier.fillMaxSize()) {
    Row(
      modifier = Modifier
        .fillMaxWidth()
        .padding(16.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(16.dp),
    ) {
      IconButton(onClick = { state.back() }) {
        Icon(PocketIcons.Back, contentDescription = stringResource(R.string.page_back))
      }
      Text(
        text = stringResource(R.string.settings_title),
        style = MaterialTheme.typography.headlineSmall,
      )
    }
    Column(
      modifier = Modifier
        .fillMaxSize()
        .verticalScroll(rememberScrollState())
        .padding(16.dp),
      verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
      BlockHeader(R.string.settings_device_header)
      Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Field(
          label = stringResource(R.string.settings_device_name),
          value = state.deviceName ?: "-",
        )
        Field(
          label = stringResource(R.string.settings_device_address),
          value = state.pairedAddress ?: "-",
          monospace = true,
        )
        Text(
          text = stringResource(linkWords(state)),
          style = MaterialTheme.typography.bodyMedium,
        )
      }
      BlockHeader(R.string.settings_link_header)
      SwitchLine(
        title = stringResource(R.string.settings_link_keep),
        desc = stringResource(R.string.settings_link_keep_desc),
        checked = keepLink,
        // The watch moves the preference, the service and the link together (PocketState.watch).
        onChecked = { on -> keepLink = on; state.watch(on); if (on) askNotifications() },
      )
      BlockHeader(R.string.settings_notifications_header)
      Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SwitchLine(
          title = stringResource(R.string.settings_notify_sessions),
          desc = stringResource(R.string.settings_notify_sessions_desc),
          checked = notifySessions,
          onChecked = { on -> notifySessions = on; state.prefs.setNotifySessions(on); if (on) askNotifications() },
        )
        SwitchLine(
          title = stringResource(R.string.settings_notify_approvals),
          desc = stringResource(R.string.settings_notify_approvals_desc),
          checked = notifyApprovals,
          onChecked = { on -> notifyApprovals = on; state.prefs.setNotifyApprovals(on); if (on) askNotifications() },
        )
        SwitchLine(
          title = stringResource(R.string.settings_notify_tasks),
          desc = stringResource(R.string.settings_notify_tasks_desc),
          checked = notifyTasks,
          onChecked = { on -> notifyTasks = on; state.prefs.setNotifyTasks(on); if (on) askNotifications() },
        )
        // The row stands only while the system refuses the notifications of the application.
        if (!notificationsAllowed) {
          Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
              text = stringResource(R.string.settings_notify_permission),
              style = MaterialTheme.typography.bodyMedium,
            )
            Text(
              text = stringResource(R.string.settings_notify_permission_desc),
              style = MaterialTheme.typography.bodySmall,
              color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            OutlinedButton(onClick = { openNotificationSettings(context) }) {
              Text(stringResource(R.string.settings_notify_permission))
            }
          }
        }
      }
      BlockHeader(R.string.settings_voice_header)
      SwitchLine(
        title = stringResource(R.string.settings_voice_replies),
        desc = stringResource(R.string.settings_voice_replies_desc),
        checked = voiceReplies,
        onChecked = { voiceReplies = it; state.prefs.setVoiceReplies(it) },
      )
      BlockHeader(R.string.settings_about_header)
      Text(
        text = stringResource(R.string.settings_version, versionOf(context)),
        style = MaterialTheme.typography.bodyMedium,
      )
      OutlinedButton(
        onClick = { confirmUnpair = true },
        modifier = Modifier.fillMaxWidth(),
      ) {
        Text(
          text = stringResource(R.string.settings_unpair),
          color = MaterialTheme.colorScheme.error,
        )
      }
    }
  }
  if (confirmUnpair) {
    AlertDialog(
      onDismissRequest = { confirmUnpair = false },
      title = { Text(stringResource(R.string.settings_unpair_confirm_title)) },
      text = { Text(stringResource(R.string.settings_unpair_confirm_text)) },
      confirmButton = {
        TextButton(
          onClick = {
            confirmUnpair = false
            state.unpair()
          }
        ) {
          Text(stringResource(R.string.settings_unpair_confirm_action))
        }
      },
      dismissButton = {
        TextButton(onClick = { confirmUnpair = false }) {
          Text(stringResource(R.string.settings_cancel))
        }
      },
    )
  }
}

/** The small title of a block of the settings. */
@Composable
private fun BlockHeader(id: Int) {
  Text(
    text = stringResource(id),
    style = MaterialTheme.typography.titleSmall,
  )
}

/** One label of the settings with its value, in monospace when the value is an address. */
@Composable
private fun Field(label: String, value: String, monospace: Boolean = false) {
  Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
    Text(
      text = label,
      style = MaterialTheme.typography.bodyMedium,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    Text(
      text = value,
      style = if (monospace) {
        MaterialTheme.typography.bodySmall
      } else {
        MaterialTheme.typography.bodyMedium
      },
      fontFamily = if (monospace) FontFamily.Monospace else null,
    )
  }
}

/** A switch with its line and the words of what it does. */
@Composable
private fun SwitchLine(title: String, desc: String, checked: Boolean, onChecked: (Boolean) -> Unit) {
  Row(
    modifier = Modifier.fillMaxWidth(),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(16.dp),
  ) {
    Column(
      modifier = Modifier.weight(1f),
      verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
      Text(text = title, style = MaterialTheme.typography.bodyMedium)
      Text(
        text = desc,
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
    }
    Switch(checked = checked, onCheckedChange = onChecked)
  }
}

/** Opens the screen of Android where the notifications of this application are allowed. A device with no activity to resolve the intent says so in the log, never a crash. */
private fun openNotificationSettings(context: Context) {
  runCatching {
    context.startActivity(
      Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
        .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
    )
  }.onFailure { error ->
    // Said in the log, never a crash: the row of the permission is not why the application runs.
    Log.w("SettingsScreen", "the screen of the notifications could not be opened", error)
  }
}

/** The version of the application, from the package. Null reads a dash. */
private fun versionOf(context: Context): String {
  return runCatching {
    context.packageManager.getPackageInfo(context.packageName, 0).versionName
  }.getOrNull() ?: "-"
}
