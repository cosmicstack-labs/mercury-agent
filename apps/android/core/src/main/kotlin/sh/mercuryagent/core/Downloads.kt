package sh.mercuryagent.core

import java.io.File

// Downloads of Mercury's files (iOS: Downloads.swift; Desktop's artifactProgress): how far one
// got, the name it's saved under, and keeping the cache folder from growing forever.

/** How far a download got, for the loaders on media tiles and file cards. */
object DownloadProgress {
  /** Files at least this big show a ring with the percentage; smaller ones just a spinner. */
  const val PERCENT_FROM = 1_572_864L // 1.5 MB

  /** 0…1, or null when the size isn't known (no Content-Length): show a spinner then. */
  fun fraction(received: Long, expected: Long): Float? {
    if (expected <= 0) return null
    return (received.toDouble() / expected).coerceIn(0.0, 1.0).toFloat()
  }

  /** Whole percent, 0…100. */
  fun percent(fraction: Float): Int = (fraction.coerceIn(0f, 1f) * 100).toInt()

  /** Whether a file of [size] bytes is big enough to show the percentage. */
  fun showsPercent(size: Long?): Boolean = (size ?: 0) >= PERCENT_FROM

  /** The ring shows once the size is known to be big (or unknown, but the download says how far). */
  fun showsRing(size: Long?, progress: Float?): Boolean = progress != null && (size == null || showsPercent(size))

  /** Whether a new fraction is worth telling the screen: a whole percent more, or done. */
  fun worthReporting(new: Float, old: Float?): Boolean = old == null || new >= 1f || percent(new) > percent(old)

  /** "42% · 8.0 MB" */
  fun label(progress: Float, size: Long?): String = "${percent(progress)}%" + (size?.let { " · ${fileSize(it)}" } ?: "")
}

/**
 * The name a downloaded file is saved under: its real name, with an extension when it has none
 * (other apps go by the extension). No regexes: Android's engine differs from the JVM's.
 */
object ArtifactFileName {
  private val byMime = mapOf(
    "image/png" to "png", "image/jpeg" to "jpg", "image/jpg" to "jpg", "image/gif" to "gif", "image/webp" to "webp",
    "image/heic" to "heic", "image/svg+xml" to "svg", "image/bmp" to "bmp", "image/avif" to "avif",
    "video/mp4" to "mp4", "video/quicktime" to "mov", "video/webm" to "webm", "video/x-matroska" to "mkv", "video/3gpp" to "3gp",
    "audio/mpeg" to "mp3", "audio/mp3" to "mp3", "audio/wav" to "wav", "audio/x-wav" to "wav", "audio/wave" to "wav",
    "audio/ogg" to "ogg", "audio/aac" to "aac", "audio/mp4" to "m4a", "audio/x-m4a" to "m4a", "audio/flac" to "flac", "audio/webm" to "weba",
    "application/pdf" to "pdf", "text/html" to "html", "text/plain" to "txt", "text/markdown" to "md", "text/csv" to "csv",
    "application/json" to "json", "application/zip" to "zip", "application/xml" to "xml", "text/xml" to "xml",
    "application/msword" to "doc",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document" to "docx",
    "application/vnd.ms-excel" to "xls",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" to "xlsx",
    "application/vnd.ms-powerpoint" to "ppt",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation" to "pptx",
  )

  fun extension(name: String): String {
    val dot = name.lastIndexOf('.')
    return if (dot <= 0 || dot == name.length - 1) "" else name.substring(dot + 1)
  }

  /** The extension for a MIME type, when it's a common one. */
  fun extensionFor(mime: String?): String? = mime?.substringBefore(';')?.trim()?.lowercase()?.let { byMime[it] }

  fun name(name: String, kind: String?, mime: String?): String {
    var clean = name.replace('/', '-').replace(':', '-').replace('\\', '-').trim()
    if (clean.isEmpty() || clean == "." || clean == "..") clean = "file"
    if (extension(clean).isNotEmpty()) return clean
    extensionFor(mime)?.let { return "$clean.$it" }
    return when (kind) {
      "image" -> "$clean.png"
      "video" -> "$clean.mp4"
      "audio" -> "$clean.mp3"
      "pdf" -> "$clean.pdf"
      "html" -> "$clean.html"
      else -> clean
    }
  }
}

/**
 * Downloaded media and files live under the app's cache folder (Android may clear it any time),
 * one folder per URL. Pruned at start so a phone that opens many files doesn't keep them forever.
 */
object DownloadCache {
  const val MAX_AGE_MS = 7L * 24 * 60 * 60 * 1000
  const val MAX_BYTES = 500L * 1000 * 1000

  /** The folder downloads go to (shared with the FileProvider's `media/` path). */
  fun root(cacheDir: File) = File(cacheDir, "media")

  /** Where [url] is kept, saved as [name]. */
  fun location(url: String, name: String?, cacheDir: File): File {
    val key = java.lang.Long.toString(fnv1a(url) ushr 1, 36)
    val fallback = url.substringAfterLast('/').substringBefore('?').let { if (it.isEmpty()) "file" else it }
    val clean = (name?.takeIf { it.isNotEmpty() } ?: fallback).replace('/', '-')
    return File(File(root(cacheDir), key), clean)
  }

  /**
   * Removes downloads older than [maxAgeMs], then the oldest until what's left fits in [maxBytes],
   * then empty folders. Returns how many files went.
   */
  fun prune(roots: List<File>, maxAgeMs: Long = MAX_AGE_MS, maxBytes: Long = MAX_BYTES, now: Long = System.currentTimeMillis()): Int {
    val files = roots.flatMap { r -> r.walkTopDown().filter { it.isFile }.toList() }
    var removed = 0
    val kept = mutableListOf<File>()
    for (f in files) {
      if (now - f.lastModified() > maxAgeMs && f.delete()) removed++ else kept += f
    }
    var total = kept.sumOf { it.length() }
    for (f in kept.sortedBy { it.lastModified() }) {
      if (total <= maxBytes) break
      val size = f.length()
      if (f.delete()) { removed++; total -= size }
    }
    for (r in roots) r.listFiles()?.forEach { d -> if (d.isDirectory && d.list()?.isEmpty() == true) d.delete() }
    return removed
  }
}
