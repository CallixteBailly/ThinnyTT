package com.thinnytt.pocket.app

/** The specimens the contract test of the daemon keeps, read from the class path of the tests. */
object Specimens {

  fun text(name: String): String = Specimens::class.java.getResource("/daemon/$name.json")!!.readText()

  fun glance(): String = text("glance")

  fun sessions(): String = text("sessions")

  fun sessionDetail(): String = text("session-detail")

  fun schedules(): String = text("schedules")

  fun scheduleRuns(): String = text("schedule-runs")

  fun projects(): String = text("projects")

  fun snapshot(): String = text("snapshot")

  fun wsEvents(): String = text("ws-events")

  fun assistantReply(): String = text("assistant-reply")

  fun assistantMessage(): String = text("assistant-message")
}
