package com.thinnytt.pocket.wear

/** The specimens the contract test of the daemon keeps, read from the class path of the tests. */
object Specimens {

  fun text(name: String): String = Specimens::class.java.getResource("/daemon/$name.json")!!.readText()

  fun glance(): String = text("glance")

  fun sessions(): String = text("sessions")
}
