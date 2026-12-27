package com.thinnytt.pocket.app

import android.content.Context
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.glance.GlanceTheme
import androidx.glance.appwidget.testing.unit.hasStartActivityClickAction
import androidx.glance.appwidget.testing.unit.runGlanceAppWidgetUnitTest
import androidx.glance.testing.unit.assertHasText
import androidx.glance.testing.unit.hasText
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.thinnytt.pocket.app.widget.WidgetSurface
import com.thinnytt.pocket.app.widget.WidgetTarget
import java.io.File
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The render of the widget of the home, through glance-appwidget-testing: the widget is
 * drawn on the glance of the seeds (read by the test on the first ear), and the test
 * asserts the texts of the counts and the intent of the tap. The size is the tall one, the
 * one that carries the running line and the last result. The counts are also written under
 * the external files of the application: the script of the rehearsal reads them back to
 * prove the tile of the quick settings after a fresh process.
 */
@RunWith(AndroidJUnit4::class)
class WidgetRenderTest {

  /** The context the render takes its words from. */
  private val context: Context = Rehearsal.targetContext

  @Test
  fun rendersTheGlanceOfTheSeeds() {
    val glance = Rehearsal.glance()
    val data = WidgetGlance.Content(glance)
    val counts = glance.countsText(glanceLanguage())
    val last = glance.lastStateText(glanceLanguage())
    val intent = WidgetTarget.intent(context, data)
    runGlanceAppWidgetUnitTest {
      setContext(context)
      setAppWidgetSize(DpSize(180.dp, 80.dp))
      provideComposable {
        GlanceTheme {
          WidgetSurface(context, data)
        }
      }
      // The counts of the glance as the widget draws them.
      onNode(hasText(counts)).assertHasText(counts)
      // The last result at the foot of the tall variant.
      onNode(hasText(last)).assertHasText(last)
      // The intent of the tap: the page the widget opens.
      onNode(hasStartActivityClickAction(intent)).assertExists()
    }
    // The counts, for the tile evidence of the script that runs after the tests. They
    // travel through the door at once: the gradle run uninstalls the application at its
    // end and the uninstall takes the external files with it.
    val folder = context.getExternalFilesDir(null)
    if (folder != null) {
      val file = File(folder, "tile-counts.txt")
      file.writeText(counts)
      Rehearsal.postCapture(file)
    }
  }
}
