package com.thinnytt.pocket.app

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat

/**
 * The permission of the notifications, asked once. [rememberNotificationPermission] gives a
 * function the switches of the settings call when they turn on: on Android 13 and later it
 * asks `POST_NOTIFICATIONS`, and it does nothing when the permission is granted already or
 * when the system knows no such permission (before 13). Nothing is asked at the launch.
 */
@Composable
fun rememberNotificationPermission(): () -> Unit {
  val context = LocalContext.current
  val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}
  return remember(context, launcher) {
    {
      val granted = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
        PackageManager.PERMISSION_GRANTED
      if (!granted) {
        launcher.launch(Manifest.permission.POST_NOTIFICATIONS)
      }
    }
  }
}
