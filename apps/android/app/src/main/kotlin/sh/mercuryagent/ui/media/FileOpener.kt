package sh.mercuryagent.ui.media

import android.content.Context
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * Opens a file Mercury made, natively (iOS: FileOpener.swift): downloads it under its real name
 * (with progress), then hands it to the app that shows its kind (ACTION_VIEW through the chooser,
 * with a FileProvider address). When no app opens it, or the download fails, it offers Open in
 * another app (the share sheet) and Retry. Show [FileOpenerDialog] next to whatever uses it.
 */
class FileOpener(private val loader: MediaLoader, private val scope: CoroutineScope) {
  /** A file to open: its URL on Mercury, the name it's saved under, and its type. */
  data class Target(val id: String, val url: String, val name: String, val savedName: String, val mime: String?)

  /** What went wrong, as a dialog with the ways forward. [local]: the file, when it's on the phone (only opening failed). */
  data class Problem(val target: Target, val local: File?, val title: String, val message: String)

  /** The file downloading now (its id). */
  var opening by mutableStateOf<String?>(null)
    private set
  var problem by mutableStateOf<Problem?>(null)

  /** How far the file downloading now got. */
  fun progress(t: Target): Float? = if (opening == t.id) loader.progress[t.url] else null

  /** Opens it in the app that shows it; offers another app when that fails. */
  fun open(context: Context, t: Target) = run(context, t, elsewhere = false)

  /** Straight to the share sheet, so another app can take it. */
  fun openElsewhere(context: Context, t: Target) = run(context, t, elsewhere = true)

  /** From the dialog: the share sheet with the file, downloading it again if needed. */
  fun openElsewhere(context: Context, p: Problem) {
    problem = null
    val f = p.local
    if (f != null) share(context, p.target, f) else openElsewhere(context, p.target)
  }

  fun retry(context: Context, p: Problem) {
    problem = null
    open(context, p.target)
  }

  private fun run(context: Context, t: Target, elsewhere: Boolean) {
    if (opening != null) return
    opening = t.id
    scope.launch {
      try {
        val f = loader.file(t.url, t.savedName)
        if (elsewhere) share(context, t, f)
        else if (loader.openNatively(context, f, t.mime) == MediaLoader.Opened.NoApp) {
          problem = Problem(t, f, "No app opens ${t.name}", "Open it in another app on this phone.")
        }
      } catch (e: CancellationException) {
        throw e
      } catch (e: Exception) {
        problem = Problem(t, null, "Couldn't download ${t.name}", e.message ?: "Check the connection and try again.")
      } finally {
        opening = null
      }
    }
  }

  private fun share(context: Context, t: Target, f: File) {
    try {
      loader.share(context, f, t.mime)
    } catch (e: Exception) {
      problem = Problem(t, f, "Couldn't share ${t.name}", e.message ?: "No app on this phone takes it.")
    }
  }
}

/** A file opener for the views under this point. */
@Composable
fun rememberFileOpener(loader: MediaLoader): FileOpener {
  val scope = rememberCoroutineScope()
  return remember(loader) { FileOpener(loader, scope) }
}

/** The opener's problem, with Open in another app, Retry (when the download failed) and Cancel. */
@Composable
fun FileOpenerDialog(opener: FileOpener) {
  val p = opener.problem ?: return
  val context = LocalContext.current
  AlertDialog(
    onDismissRequest = { opener.problem = null },
    title = { Text(p.title) },
    text = { Text(p.message) },
    confirmButton = { TextButton(onClick = { opener.openElsewhere(context, p) }) { Text("Open in another app") } },
    dismissButton = {
      if (p.local == null) TextButton(onClick = { opener.retry(context, p) }) { Text("Retry") }
      else TextButton(onClick = { opener.problem = null }) { Text("Cancel") }
    },
  )
}
