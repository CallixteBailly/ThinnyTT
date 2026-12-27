package com.thinnytt.pocket.app

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.mutableStateSetOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateMap
import androidx.compose.runtime.snapshots.SnapshotStateSet
import com.thinnytt.pocket.core.DaemonClient
import com.thinnytt.pocket.core.DaemonError
import com.thinnytt.pocket.core.DaemonEvent
import com.thinnytt.pocket.core.Project
import com.thinnytt.pocket.core.Schedule
import com.thinnytt.pocket.core.ScheduleRun
import com.thinnytt.pocket.core.model.DaemonAccess
import java.util.concurrent.atomic.AtomicLong
import kotlin.coroutines.cancellation.CancellationException

/**
 * The scheduled tasks of the Mac and their runs: the two lists, the runs read per task, the
 * switch and the run now. The events of the link keep everything fresh without a read; the
 * screens read the lists and the actions here, and nothing is written on disk.
 */
class TasksModel(
  private val access: DaemonAccess,
  private val notifier: Notifier,
  /** The words of an error of the daemon, as the state writes them. */
  private val words: (DaemonError) -> String,
) {

  /** The scheduled tasks, in the order of the daemon. */
  var schedules: List<Schedule> by mutableStateOf(emptyList())
    private set

  /** The projects a task can run on, in the order of the daemon. */
  var projects: List<Project> by mutableStateOf(emptyList())
    private set

  /** The runs known per task, the newest first. Only the tasks asked for hold runs. */
  val runs: SnapshotStateMap<String, List<ScheduleRun>> = mutableStateMapOf()

  /** The identifiers whose action is in flight: a second tap does nothing. */
  val busy: SnapshotStateSet<String> = mutableStateSetOf()

  var error: String? by mutableStateOf(null)
    private set

  /**
   * The generation of the model: [clear] bumps it, and a read that started in a generation
   * that is over writes nothing back, neither the state nor the words of an error (see
   * [SessionsModel]). Without it, a read of a dead pairing that answers after the unpairing
   * would fill the lists of the pairing that followed.
   */
  private val generation = AtomicLong(0L)

  /** Reads the tasks and their projects again: two reads, one per list. */
  suspend fun refresh() {
    val stamp = generation.get()
    asked(stamp) { reader -> reader.schedules() }?.let { list ->
      if (current(stamp)) {
        schedules = list
      }
    }
    asked(stamp) { reader -> reader.projects() }?.let { list ->
      if (current(stamp)) {
        projects = list
      }
    }
  }

  /** Reads the runs of one task into [runs], the newest first. */
  suspend fun loadRuns(id: String) {
    acted(id) { reader -> runs[id] = reader.scheduleRuns(id) }
  }

  /** Switches a task on or off: the call of the client, then the list follows its answer. */
  suspend fun setEnabled(id: String, enabled: Boolean) {
    acted(id) { reader -> upsert(reader.setScheduleEnabled(id, enabled)) }
  }

  /** Runs a task now, without moving its next run: the run stands first in [runs]. The event
   * of the daemon may have landed first (the link and the answer race): a run already held
   * stays where it is, and one run is never shown twice. */
  suspend fun runNow(id: String) {
    acted(id) { reader ->
      val run = reader.runSchedule(id)
      val known = runs[id] ?: emptyList()
      if (known.none { it.id == run.id }) {
        runs[id] = listOf(run) + known
      }
    }
  }

  /** One task of the list, by its identifier. */
  fun schedule(id: String): Schedule? {
    return schedules.firstOrNull { it.id == id }
  }

  /** One project, by its identifier. */
  fun project(id: String): Project? {
    return projects.firstOrNull { it.id == id }
  }

  /**
   * The rules of the link, one event at a time. Nothing here calls the daemon: the daemon
   * tells, the phone does not ask.
   */
  fun apply(event: DaemonEvent) {
    when (event) {
      is DaemonEvent.Snapshot -> {
        schedules = event.schedules
        projects = event.projects
        // The snapshot is the state of the moment: the runs and the marks of the tasks it
        // no longer carries leave with it.
        val kept = event.schedules.map { it.id }.toHashSet()
        for (id in runs.keys.toList()) {
          if (id !in kept) {
            runs.remove(id)
          }
        }
        for (id in busy.toList()) {
          if (id !in kept) {
            busy.remove(id)
          }
        }
      }
      is DaemonEvent.ScheduleUpdated -> upsert(event.schedule)
      is DaemonEvent.ScheduleDeleted -> leave(event.id)
      is DaemonEvent.ScheduleRunRecorded -> recorded(event.run)
      else -> Unit
    }
  }

  /** Everything forgotten: an unpairing, or a token the daemon refused. The reads of the
   * generation that ends are left behind: their answers will write nothing. */
  fun clear() {
    generation.incrementAndGet()
    schedules = emptyList()
    projects = emptyList()
    runs.clear()
    busy.clear()
    error = null
  }

  /** True while the generation this read started in is still the one at work: its writes may land. */
  private fun current(stamp: Long): Boolean {
    return stamp == generation.get()
  }

  /**
   * One call to the daemon: a refusal hands the device back to the application, any other
   * failure of the daemon is said in words, and the cancellation of the coroutine is never
   * swallowed. A read that the generation left behind writes nothing.
   */
  private suspend fun <T> asked(stamp: Long = generation.get(), block: suspend (DaemonClient) -> T): T? {
    val reader = access.client() ?: return null
    if (current(stamp)) {
      error = null
    }
    return try {
      block(reader)
    } catch (failure: DaemonError.Refused) {
      if (current(stamp)) {
        access.revoked()
      }
      null
    } catch (failure: CancellationException) {
      throw failure
    } catch (failure: DaemonError) {
      if (current(stamp)) {
        error = words(failure)
      }
      null
    }
  }

  /**
   * One action on a task: [busy] holds its identifier while it runs, so a second tap on the
   * same one does nothing.
   */
  private suspend fun acted(id: String, block: suspend (DaemonClient) -> Unit) {
    if (!busy.add(id)) {
      return
    }
    try {
      asked { reader -> block(reader) }
    } finally {
      busy.remove(id)
    }
  }

  /** One task upserted from an event or from the answer of a switch: a row it never held
   * joins the list, one it held is replaced. */
  private fun upsert(schedule: Schedule) {
    val known = schedules.any { it.id == schedule.id }
    schedules = if (known) {
      schedules.map { row -> if (row.id == schedule.id) schedule else row }
    } else {
      schedules + schedule
    }
  }

  /** A task that left: its row and the runs it held go. */
  private fun leave(id: String) {
    schedules = schedules.filterNot { it.id == id }
    runs.remove(id)
  }

  /** One run the daemon recorded: it stands first in the runs of its task, and a failed one
   * is told, with the title of the task it belongs to. A run the answer of a run now already
   * inserted replaces its row (an update carries the same identifier), and one run is never
   * shown twice. */
  private fun recorded(run: ScheduleRun) {
    runs[run.scheduleId] = listOf(run) + (runs[run.scheduleId] ?: emptyList()).filterNot { it.id == run.id }
    if (run.status == "failed") {
      notifier.taskRunFailed(run, schedule(run.scheduleId)?.title ?: "")
    }
  }
}
