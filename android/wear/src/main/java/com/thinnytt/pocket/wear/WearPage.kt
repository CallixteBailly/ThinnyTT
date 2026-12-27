package com.thinnytt.pocket.wear

/** A page that opens whole over the home. */
sealed interface WearPage {
  data class SessionPage(val id: String) : WearPage
  data class ApprovalPage(val approvalId: String) : WearPage
}
