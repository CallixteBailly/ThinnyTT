package com.thinnytt.pocket.app

import com.thinnytt.pocket.core.Approval
import com.thinnytt.pocket.core.ScheduleRun
import com.thinnytt.pocket.core.SessionSummary
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The decision to notify, on the JVM: the same key is told once, the words of the test stand
 * for the resources, and nothing of a tool reaches the notice.
 */
class NoticeRulesTest {

  companion object {

    /** A word that only the description and the payload of the specimen hold. */
    const val MARKER = "input-of-the-tool-7f3k"
  }

  /** The words of the test: fixed strings the assertions read back. */
  private class FixedWords : NoticeWords {
    override fun sessionEnded(title: String) = "$title ended"
    override fun sessionFailed(title: String) = "$title failed"
    override fun approvalWaiting(tool: String, sessionTitle: String) = "$tool in $sessionTitle"
    override fun taskFailed(title: String) = "The task $title failed"
    override fun sessionTitleFallback() = "Session"
    override fun approvalTitle() = "An approval waits"
  }

  @Test
  fun aSessionThatEndsIsToldOnce() {
    val rules = NoticeRules(FixedWords())
    val ended = rules.turnEnded(aSession("s-1", "completed"))
    assertNotNull(ended)
    assertEquals(NoticeChannels.SESSIONS, ended!!.channel)
    assertEquals("session", ended.page)
    assertEquals("s-1", ended.sessionId)
    assertEquals("s-1|ended", ended.key)
    assertEquals("Veille du jardin", ended.title)
    assertEquals("Veille du jardin ended", ended.body)
    // The same session again says nothing.
    assertNull(rules.turnEnded(aSession("s-1", "completed")))
    // A session that failed carries its own words.
    val failed = rules.turnEnded(aSession("s-2", "error"))
    assertNotNull(failed)
    assertEquals("Veille du jardin failed", failed!!.body)
    assertEquals(2, rules.told)
  }

  @Test
  fun anApprovalIsToldOnceWithTheToolAlone() {
    val rules = NoticeRules(FixedWords())
    val notice = rules.approvalWaiting(anApproval("a-1", "s-1"), "Veille du jardin")
    assertNotNull(notice)
    assertEquals(NoticeChannels.APPROVALS, notice!!.channel)
    assertEquals("a-1|approval", notice.key)
    assertEquals("An approval waits", notice.title)
    assertTrue(notice.body.contains("Bash"))
    assertTrue(notice.body.contains("Veille du jardin"))
    assertEquals("a-1", notice.approvalId)
    assertEquals("s-1", notice.sessionId)
    // The same approval again says nothing.
    assertNull(rules.approvalWaiting(anApproval("a-1", "s-1"), "Veille du jardin"))
  }

  @Test
  fun aTaskThatFailsIsToldOncePerRun() {
    val rules = NoticeRules(FixedWords())
    val failed = rules.taskRunFailed(aRun("r-1"), "Veille du matin")
    assertNotNull(failed)
    assertEquals(NoticeChannels.TASKS, failed!!.channel)
    assertEquals("r-1|task", failed.key)
    assertEquals("The task Veille du matin failed", failed.body)
    // The same run again says nothing.
    assertNull(rules.taskRunFailed(aRun("r-1"), "Veille du matin"))
    // A second run of the same task is a news of its own.
    val again = rules.taskRunFailed(aRun("r-2"), "Veille du matin")
    assertNotNull(again)
    assertEquals("r-2|task", again!!.key)
    assertEquals(2, rules.told)
  }

  @Test
  fun theKeysToldAreBounded() {
    val rules = NoticeRules(FixedWords(), limit = 3)
    assertNotNull(rules.turnEnded(aSession("s-1", "completed")))
    assertNotNull(rules.turnEnded(aSession("s-2", "completed")))
    assertNotNull(rules.turnEnded(aSession("s-3", "completed")))
    assertNotNull(rules.turnEnded(aSession("s-4", "completed")))
    // The first key was evicted: the same news can be told again.
    assertNotNull(rules.turnEnded(aSession("s-1", "completed")))
    assertEquals(3, rules.told)
  }

  @Test
  fun aMessageIsToldEveryTime() {
    val rules = NoticeRules(FixedWords())
    val first = rules.message("A word from the daemon", "The run is over")
    val second = rules.message("A word from the daemon", "The run is over")
    assertNotNull(first)
    assertNotNull(second)
    // A message never fills the keys told: each one is a news of its own.
    assertEquals(0, rules.told)
  }

  @Test
  fun anApprovalWithNoSessionTitleTakesTheFallback() {
    val rules = NoticeRules(FixedWords())
    // The session is not in the list yet: the fallback word stands in the body, never a
    // blank where its title should be.
    val notice = rules.approvalWaiting(anApproval("a-1", "s-1"), "")!!
    assertEquals("Bash in Session", notice.body)
    // A title that is there is kept as it is.
    val named = rules.approvalWaiting(anApproval("a-2", "s-1"), "Veille du jardin")!!
    assertEquals("Bash in Veille du jardin", named.body)
  }

  @Test
  fun aNoticeCarriesOneLineAndNothingOfTheTool() {
    val rules = NoticeRules(FixedWords())
    val approval = anApproval("a-1", "s-1").copy(description = MARKER, payloadJson = MARKER)
    val notice = rules.approvalWaiting(approval, "Veille du jardin")
    assertNotNull(notice)
    assertFalse(notice!!.title.contains(MARKER))
    assertFalse(notice.body.contains(MARKER))
    // One line: no newline in the body.
    assertFalse(notice.body.contains('\n'))
  }

  /** One session of the tests, at work in the garden of the examples. */
  private fun aSession(id: String, status: String): SessionSummary {
    return SessionSummary(
      id = id,
      title = "Veille du jardin",
      agent = "claude",
      projectId = "project-jardin",
      projectName = "Jardin",
      status = status,
      summary = "",
      progress = "",
      model = "",
      origin = "managed",
      parentSessionId = "",
      closedAt = null,
      lastActivityAt = null,
      statusSince = null,
      createdAt = null,
      costUsd = 0.0,
      lastTurnMs = 0,
    )
  }

  /** One approval that waits, of the tests. */
  private fun anApproval(id: String, sessionId: String): Approval {
    return Approval(
      id = id,
      sessionId = sessionId,
      agent = "claude",
      toolName = "Bash",
      description = "Lire le capteur du jardin",
      payloadJson = "{}",
      status = "pending",
      createdAt = null,
    )
  }

  /** One run of a task of the tests, failed. */
  private fun aRun(id: String): ScheduleRun {
    return ScheduleRun(
      id = id,
      scheduleId = "t-1",
      sessionId = "s-1",
      status = "failed",
      reason = "",
      error = "",
      createdAt = null,
      endedAt = null,
    )
  }
}
