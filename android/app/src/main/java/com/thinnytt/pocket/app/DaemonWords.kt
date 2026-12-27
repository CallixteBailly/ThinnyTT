package com.thinnytt.pocket.app

import com.thinnytt.pocket.core.DaemonError

/** The words of an error of the daemon, as the resource the screens draw. */
internal fun wordOf(error: DaemonError): Int {
  return when (error) {
    DaemonError.NoNetwork -> R.string.error_no_network
    DaemonError.UntrustedCertificate -> R.string.error_untrusted_certificate
    DaemonError.Refused -> R.string.glance_error_refused
    DaemonError.BadAddress -> R.string.error_bad_address
    DaemonError.Unreachable -> R.string.error_unreachable
    DaemonError.Cancelled -> R.string.error_unreachable
    DaemonError.Unreadable -> R.string.error_unreadable
    // Rejected and Failed carry a status and a reason: PocketState.messageOf formats them
    // with both into error_rejected and must stay their only caller, or a direct wordOf
    // would render the pattern of the string raw.
    is DaemonError.Rejected -> R.string.error_rejected
    is DaemonError.Failed -> R.string.error_rejected
  }
}
