package sh.mercuryagent.ui.media

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadataRetriever
import android.util.LruCache
import android.webkit.MimeTypeMap
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.core.content.FileProvider
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import sh.mercuryagent.core.ArtifactFileName
import sh.mercuryagent.core.DownloadCache
import sh.mercuryagent.core.DownloadProgress
import sh.mercuryagent.core.MercuryClient
import sh.mercuryagent.core.cachedFile

/**
 * Loads Mercury's files (they need the device token, so no plain URL loading): downloaded once into
 * the app's cache folder, pictures decoded at a sensible size and kept in memory while it allows,
 * so the conversation, the slideshow and the artifacts grid share one download (iOS: MediaLoader,
 * MediaDownloads). [progress] says how far each download got, for the tiles' rings. Opening and
 * sharing go through a FileProvider.
 */
class MediaLoader(val client: MercuryClient, private val context: Context) {
  private val cacheDir: File get() = context.cacheDir
  /** Downloads outlive the tile that asked: scrolling away doesn't throw a half-done download away. */
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private val running = mutableMapOf<String, Deferred<File>>()

  /** How far each running download got (0…1), by URL; absent when unknown or not running. */
  val progress = mutableStateMapOf<String, Float>()

  init {
    scope.launch { runCatching { DownloadCache.prune(listOf(DownloadCache.root(context.cacheDir))) } }
  }

  /** The file for [url], downloaded with the token when it's this Mercury's (once: later calls wait for it). */
  suspend fun file(url: String, name: String? = null): File {
    val job = synchronized(running) {
      running[url]?.takeIf { it.isActive } ?: scope.async { download(url, name) }.also { running[url] = it }
    }
    return job.await()
  }

  private suspend fun download(url: String, name: String?): File {
    var last: Float? = null
    try {
      return client.cachedFile(url, name, cacheDir) { received, expected ->
        val f = DownloadProgress.fraction(received, expected) ?: return@cachedFile
        if (!DownloadProgress.worthReporting(f, last)) return@cachedFile
        last = f
        scope.launch(Dispatchers.Main) { if (f < 1f) progress[url] = f }
      }
    } finally {
      synchronized(running) { running.remove(url) }
      withContext(Dispatchers.Main + kotlinx.coroutines.NonCancellable) { progress.remove(url) }
    }
  }

  /** A picture at most [maxSide] px on its longest side; null when it can't be read. Throws when the download fails. */
  suspend fun imageOrThrow(url: String, name: String? = null, maxSide: Int = 2048): ImageBitmap? {
    val key = "$url@$maxSide"
    images.get(key)?.let { return it }
    val f = file(url, name)
    val bmp = withContext(Dispatchers.IO) { decode(f, maxSide) } ?: return null
    val img = bmp.asImageBitmap()
    images.put(key, img)
    return img
  }

  /** A picture at most [maxSide] px on its longest side; null when it can't be had. */
  suspend fun image(url: String, name: String? = null, maxSide: Int = 2048): ImageBitmap? =
    try { imageOrThrow(url, name, maxSide) } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (_: Exception) { null }

  fun cached(url: String, maxSide: Int = 2048): ImageBitmap? = images.get("$url@$maxSide")

  fun cachedPoster(url: String): ImageBitmap? = images.get("$url#poster")

  /**
   * A video's first frame. Read from the downloaded file when it's on the phone, else over the
   * network with the token (the server answers Range requests, so only part of it comes); null
   * when neither works (the caller then downloads it and asks again with [file]).
   */
  suspend fun poster(url: String, name: String?, file: File? = null): ImageBitmap? {
    cachedPoster(url)?.let { return it }
    val bmp = withContext(Dispatchers.IO) {
      val local = file ?: DownloadCache.location(url, name, cacheDir).takeIf { it.exists() && it.length() > 0 }
      val r = MediaMetadataRetriever()
      try {
        if (local != null) r.setDataSource(local.path) else r.setDataSource(url, headers(url))
        val frame = r.getFrameAtTime(100_000, MediaMetadataRetriever.OPTION_CLOSEST_SYNC) ?: return@withContext null
        val side = maxOf(frame.width, frame.height)
        if (side > 900) Bitmap.createScaledBitmap(frame, frame.width * 900 / side, frame.height * 900 / side, true) else frame
      } catch (_: Exception) {
        null
      } finally {
        runCatching { r.release() }
      }
    } ?: return null
    val img = bmp.asImageBitmap()
    images.put("$url#poster", img)
    return img
  }

  /** The token, for this Mercury's URLs only. */
  private fun headers(url: String): Map<String, String> =
    if (client.owns(url)) client.token?.let { mapOf("Authorization" to "Bearer $it") } ?: emptyMap() else emptyMap()

  /** A content:// address other apps may read (FileProvider), for open and share. */
  fun shareUri(f: File) = FileProvider.getUriForFile(context, "${context.packageName}.files", f)

  enum class Opened { Yes, NoApp }

  /**
   * Opens [f] in the app that shows its kind (a PDF reader, a player…), through the chooser so the
   * person picks one. [Opened.NoApp] when nothing on the phone opens it.
   */
  fun openNatively(context: Context, f: File, mime: String?): Opened {
    val type = typeFor(f, mime)
    val i = Intent(Intent.ACTION_VIEW).setDataAndType(shareUri(f), type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    if (i.resolveActivity(context.packageManager) == null) return Opened.NoApp
    return try {
      context.startActivity(Intent.createChooser(i, null).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
      Opened.Yes
    } catch (_: ActivityNotFoundException) {
      Opened.NoApp
    }
  }

  /** Opens [f] in another app (a PDF reader, a player), or says why not. */
  fun open(context: Context, f: File, mime: String?): String? = when (openNatively(context, f, mime)) {
    Opened.Yes -> null
    Opened.NoApp -> "No app on this phone opens ${f.extension.uppercase().ifEmpty { "this file" }} files."
  }

  /** The system share sheet for [f], so another app can take it. */
  fun share(context: Context, f: File, mime: String?) {
    val i = Intent(Intent.ACTION_SEND).setType(typeFor(f, mime))
      .putExtra(Intent.EXTRA_STREAM, shareUri(f)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    context.startActivity(Intent.createChooser(i, null).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
  }

  companion object {
    /** Decoded pictures and video frames, by URL and size, about 48 MB of them. */
    private val images = object : LruCache<String, ImageBitmap>(48 * 1024 * 1024) {
      override fun sizeOf(key: String, value: ImageBitmap) = value.width * value.height * 4
    }

    fun mimeOf(name: String): String =
      MimeTypeMap.getSingleton().getMimeTypeFromExtension(ArtifactFileName.extension(name).lowercase()) ?: "application/octet-stream"

    /** The type to hand another app: a real one Mercury gave, else from the extension. */
    fun typeFor(f: File, mime: String?): String =
      mime?.takeIf { it.isNotBlank() && it != "application/octet-stream" } ?: mimeOf(f.name)

    /** Decodes with a power-of-two sample size so a 4K picture never takes 64 MB. */
    fun decode(f: File, maxSide: Int): Bitmap? {
      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeFile(f.path, bounds)
      if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
      var sample = 1
      while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= maxSide) sample *= 2
      return BitmapFactory.decodeFile(f.path, BitmapFactory.Options().apply { inSampleSize = sample })
    }
  }
}

/** The loader for the Mercury on screen (set once per connection in MercuryRoot). */
val LocalMediaLoader = staticCompositionLocalOf<MediaLoader?> { null }
