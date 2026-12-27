package com.thinnytt.pocket.app

import androidx.test.platform.app.InstrumentationRegistry

/**
 * The four arguments the runner of the rehearsal carries (`run.sh` passes them through
 * `-Pandroid.testInstrumentationRunnerArguments.*`), plus the address of the rehearsal-only
 * door of failure, which is fixed like the two ears are. Nothing of the token is printed:
 * it travels from the script to the tests through the arguments of the runner alone.
 */
object RehearsalArgs {

  /** The base the application pairs with, seen from the device (the reversed ear). */
  val pairBase: String = arguments().getString("pairBase") ?: ""

  /** The code of pairing the script asked for; the tests ask fresher ones through the door. */
  val pairCode: String = arguments().getString("pairCode") ?: ""

  /** The first ear of the daemon, seen from the device (the reversed main port). */
  val mainBase: String = arguments().getString("mainBase") ?: ""

  /** The token of the daemon, for the reads the test makes on the first ear. */
  val daemonToken: String = arguments().getString("daemonToken") ?: ""

  /** The door of failure the rehearsal opens beside its two ears, seen from the device. */
  const val CONTROL_BASE: String = "http://127.0.0.1:47425"

  /** The words the door answers as the reason of its 500, as the daemon writes them. */
  const val FAILURE_REASON: String = "La répétition panne sur demande"

  private fun arguments(): android.os.Bundle = InstrumentationRegistry.getArguments()
}
