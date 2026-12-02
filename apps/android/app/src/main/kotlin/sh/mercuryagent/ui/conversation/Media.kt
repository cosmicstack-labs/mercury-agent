package sh.mercuryagent.ui.conversation

import android.media.MediaPlayer
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.InsertDriveFile
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.automirrored.outlined.TextSnippet
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.GraphicEq
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.OndemandVideo
import androidx.compose.material.icons.outlined.PictureAsPdf
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import sh.mercuryagent.core.ArtifactFileName
import sh.mercuryagent.core.ArtifactRef
import sh.mercuryagent.core.DownloadProgress
import sh.mercuryagent.core.OutgoingAttachment
import sh.mercuryagent.core.SentAttachment
import sh.mercuryagent.core.artifactFileUrl
import sh.mercuryagent.core.fileSize
import sh.mercuryagent.core.uploadUrl
import sh.mercuryagent.ui.media.DownloadRing
import sh.mercuryagent.ui.media.FileOpener
import sh.mercuryagent.ui.media.FileOpenerDialog
import sh.mercuryagent.ui.media.LocalMediaLoader
import sh.mercuryagent.ui.media.MediaItem
import sh.mercuryagent.ui.media.MediaLoader
import sh.mercuryagent.ui.media.MediaLoadingView
import sh.mercuryagent.ui.media.MediaViewer
import sh.mercuryagent.ui.media.VideoPoster
import sh.mercuryagent.ui.media.rememberFileOpener
import sh.mercuryagent.ui.theme.Mercury

// What a reply made, under it (iOS: ConversationMedia.swift; Desktop's ReplyMedia.tsx). Pictures
// and videos together are "visuals": one is a single card (a picture at its own shape, a video as
// its first frame with a play button, never a player in the text); several are square tiles in a
// grid (nine at most, the last "+N") with a caption. Any tile opens the slideshow at itself
// (swipe, "2 / 5", thumbnails; videos play there). Sounds are compact players. Other files are
// cards that open in the phone's own app, or another app when that fails. While a file downloads
// its tile shimmers, and a big one shows how far it got.

/** How a reply's files are laid out: pure, so it's tested. */
object ReplyMediaLayout {
  /** Tiles a grid shows; the rest open in the slideshow (the last tile counts them). */
  const val SHOWN = MediaText.MAX_TILES

  /** The kind, falling back to the MIME type when Mercury didn't say. */
  fun kind(a: ArtifactRef): String {
    val k = a.kind
    if (!k.isNullOrEmpty() && k != "file") return k
    val m = a.mime?.lowercase() ?: ""
    return when {
      m.startsWith("image/") -> "image"
      m.startsWith("video/") -> "video"
      m.startsWith("audio/") -> "audio"
      else -> k ?: "file"
    }
  }

  /** A picture or a video: a tile, opened in the slideshow. */
  fun isVisual(a: ArtifactRef): Boolean = kind(a).let { it == "image" || it == "video" }
  fun isAudio(a: ArtifactRef): Boolean = kind(a) == "audio"

  data class Parts(val visuals: List<ArtifactRef>, val audio: List<ArtifactRef>, val files: List<ArtifactRef>)

  /** Visuals, sounds and other files, each in the order Mercury gave them. */
  fun split(items: List<ArtifactRef>) = Parts(items.filter(::isVisual), items.filter(::isAudio), items.filter { !isVisual(it) && !isAudio(it) })

  /** Two columns for two or four, else three (one is a single card). */
  fun columns(n: Int): Int = MediaText.columns(n)

  /** How many tiles a grid of [n] draws. */
  fun tiles(n: Int): Int = minOf(n, SHOWN)

  /** "+N" on the last tile: how many more past it (the last tile is covered, so it counts too). */
  fun more(n: Int): Int? = if (n > SHOWN) n - SHOWN + 1 else null

  /** The widest a grid of [n] gets, in dp (a single picture 380). */
  fun maxWidth(n: Int): Int = if (n <= 1) 380 else if (n == 2 || n == 4) 520 else 600

  /** "4 images", "2 videos", "2 images and a video" (Desktop's countLabel). */
  fun countLabel(items: List<ArtifactRef>): String {
    val images = items.count { kind(it) == "image" }
    val videos = items.size - images
    val i = if (images == 1) "1 image" else "$images images"
    if (videos == 0) return i
    if (images == 0) return if (videos == 1) "1 video" else "$videos videos"
    return "$i and ${if (videos == 1) "a video" else "$videos videos"}"
  }

  /** The line under a grid: what's in it, and the prompt they share, if any. */
  fun caption(items: List<ArtifactRef>): String? {
    if (items.size <= 1) return null
    return countLabel(items) + (ReplyMediaRules.prompt(items)?.let { " · $it" } ?: "")
  }

  /** "Image 3 of 12, and 3 more" for a tile. */
  fun tileLabel(items: List<ArtifactRef>, i: Int): String {
    val what = if (kind(items[i]) == "video") "Video" else "Image"
    val more = more(items.size)
    if (i == SHOWN - 1 && more != null) return "$what ${i + 1} of ${items.size}, and ${more - 1} more"
    return "$what ${i + 1} of ${items.size}"
  }

  /** The name it's downloaded under: its real name, with an extension other apps understand. */
  fun savedName(a: ArtifactRef): String = ArtifactFileName.name(a.name, kind(a), a.mime)

  /** "theme.mp3 · 1.4 MB" until it plays, then "0:12 / 1:30 · theme.mp3". */
  fun audioCaption(a: ArtifactRef, elapsed: Double, duration: Double, started: Boolean): String {
    if (started && duration > 0) return "${clock(elapsed)} / ${clock(duration)} · ${a.name}"
    return a.name + (a.size?.let { " · ${fileSize(it)}" } ?: "")
  }

  /** "1:05" */
  fun clock(s: Double): String {
    val t = if (s.isFinite()) maxOf(0, s.toInt()) else 0
    return "${t / 60}:${(t % 60).toString().padStart(2, '0')}"
  }
}

object ReplyMediaRules {
  /** Made by a media model (generate_image, _video, _music, _speech): shown large and playable. */
  fun isGenerated(a: ArtifactRef): Boolean = a.tool?.startsWith("generate_") == true && a.kind in setOf("image", "video", "audio")
  /** Pictures, clips and sounds are shown large and playable, generated or downloaded alike. */
  fun isPlayable(a: ArtifactRef): Boolean = ReplyMediaLayout.kind(a) in setOf("image", "video", "audio")

  fun prompt(items: List<ArtifactRef>): String? {
    val p = items.mapNotNull { it.prompt?.trim()?.ifEmpty { null } }.toSet()
    return if (p.size == 1) p.first() else null
  }

  /** "MD", "PDF", "TXT", "IMG" for a sent file. */
  fun tag(a: SentAttachment): String {
    val n = a.name.lowercase()
    return when {
      a.isImage -> "IMG"
      a.mime == "application/pdf" || n.endsWith(".pdf") -> "PDF"
      n.endsWith(".md") || n.endsWith(".markdown") || a.mime == "text/markdown" -> "MD"
      else -> "TXT"
    }
  }

  fun caption(a: ArtifactRef): String {
    val kind = (a.kind ?: "file").uppercase()
    return a.size?.let { "$kind · ${fileSize(it)}" } ?: kind
  }
}

@Composable
fun ReplyMedia(artifacts: List<ArtifactRef>, fresh: Boolean) {
  val loader = LocalMediaLoader.current ?: return
  val context = LocalContext.current
  val opener = rememberFileOpener(loader)
  var viewing by remember { mutableStateOf<Int?>(null) }
  val parts = ReplyMediaLayout.split(artifacts)
  val target = { a: ArtifactRef -> a.openTarget(loader) }
  Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
    if (parts.visuals.isNotEmpty()) {
      VisualMedia(parts.visuals, fresh, open = { viewing = it }, openElsewhere = { opener.openElsewhere(context, target(it)) })
    }
    parts.audio.forEach { a ->
      AudioCard(a, Modifier.mediaReveal(a.id, fresh), openElsewhere = { opener.openElsewhere(context, target(a)) })
    }
    parts.files.forEach { a ->
      val t = target(a)
      ArtifactCard(
        a, busy = opener.opening == a.id, progress = opener.progress(t),
        modifier = Modifier.clickable(onClickLabel = "Open", role = Role.Button) { opener.open(context, t) },
        openElsewhere = { opener.openElsewhere(context, t) },
      )
    }
  }
  FileOpenerDialog(opener)
  viewing?.let { start ->
    MediaViewer(parts.visuals.map { it.toMediaItem(loader.client.artifactFileUrl(it.id)) }, start, onDismiss = { viewing = null })
  }
}

private fun ArtifactRef.openTarget(loader: MediaLoader) =
  FileOpener.Target(id, loader.client.artifactFileUrl(id), name, ReplyMediaLayout.savedName(this), mime)

fun ArtifactRef.toMediaItem(url: String) = MediaItem(
  id, url, name,
  when (ReplyMediaLayout.kind(this)) { "video" -> MediaItem.Kind.Video; "audio" -> MediaItem.Kind.Audio; else -> MediaItem.Kind.Image },
  mime, ReplyMediaLayout.savedName(this), size,
)

/** A reply's pictures and videos: one card at its own shape, or a grid of square tiles with a caption. */
@Composable
fun VisualMedia(items: List<ArtifactRef>, fresh: Boolean, open: (Int) -> Unit, openElsewhere: (ArtifactRef) -> Unit) {
  val loader = LocalMediaLoader.current ?: return
  if (items.size == 1) {
    val a = items[0]
    val video = ReplyMediaLayout.kind(a) == "video"
    val shape = RoundedCornerShape(14.dp)
    val tap = Modifier.clip(shape).border(1.dp, Mercury.colors.line, shape)
      .clickable(onClickLabel = if (video) "Play full screen" else "Open full screen", role = Role.Image) { open(0) }
      .semantics { contentDescription = if (video) "Video: ${a.name}" else "Image: ${a.name}" }
    if (video) {
      VideoPoster(
        loader.client.artifactFileUrl(a.id), ReplyMediaLayout.savedName(a), a.size, big = true, title = a.name,
        modifier = Modifier.widthIn(max = 520.dp).fillMaxWidth().aspectRatio(16f / 9).then(tap).mediaReveal(a.id, fresh),
        openElsewhere = { openElsewhere(a) },
      )
    } else {
      MediaImage(
        a, fill = false, compact = false,
        modifier = Modifier.widthIn(max = ReplyMediaLayout.maxWidth(1).dp).then(tap).mediaReveal(a.id, fresh),
        openElsewhere = { openElsewhere(a) },
      )
    }
    return
  }
  val n = items.size
  Column(Modifier.widthIn(max = ReplyMediaLayout.maxWidth(n).dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
    TileGrid(ReplyMediaLayout.tiles(n), ReplyMediaLayout.columns(n)) { i ->
      val a = items[i]
      val shape = RoundedCornerShape(12.dp)
      Box(
        Modifier.fillMaxSize().clip(shape).border(1.dp, Mercury.colors.line, shape)
          .clickable(onClickLabel = "Open full screen", role = Role.Image) { open(i) }
          .semantics { contentDescription = ReplyMediaLayout.tileLabel(items, i) },
      ) {
        val reveal = Modifier.fillMaxSize().mediaReveal(a.id, fresh, i * 90)
        if (ReplyMediaLayout.kind(a) == "video") {
          VideoPoster(loader.client.artifactFileUrl(a.id), ReplyMediaLayout.savedName(a), a.size, big = false, title = null, modifier = reveal,
            openElsewhere = { openElsewhere(a) })
        } else {
          MediaImage(a, fill = true, compact = true, maxSide = 1024, modifier = reveal, openElsewhere = { openElsewhere(a) })
        }
        val more = ReplyMediaLayout.more(n)
        if (i == ReplyMediaLayout.SHOWN - 1 && more != null) Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.55f)), Alignment.Center) {
          Text("+$more", color = Color.White, fontSize = 20.sp, fontWeight = FontWeight.SemiBold)
        }
      }
    }
    ReplyMediaLayout.caption(items)?.let {
      Text(it, style = MaterialTheme.typography.bodySmall, color = Mercury.colors.ink4, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
  }
}

/**
 * A picture Mercury made, with its loader: a shimmer (and how far it got, for a big one) until
 * it's in, or the failure with Retry and Open in another app. [fill]: crop to its frame; else its
 * own shape. [compact]: a small tile (icons only on failure).
 */
@Composable
fun MediaImage(a: ArtifactRef, fill: Boolean, compact: Boolean, modifier: Modifier = Modifier, maxSide: Int = 2048, openElsewhere: (() -> Unit)? = null) {
  val loader = LocalMediaLoader.current ?: return
  val url = loader.client.artifactFileUrl(a.id)
  val fileName = ReplyMediaLayout.savedName(a)
  var image by remember(url, maxSide) { mutableStateOf(loader.cached(url, maxSide)) }
  var failed by remember(url) { mutableStateOf(false) }
  var attempt by remember(url) { mutableIntStateOf(0) }
  LaunchedEffect(url, maxSide, attempt) {
    if (image != null) return@LaunchedEffect
    try {
      val img = loader.imageOrThrow(url, fileName, maxSide)
      if (img == null) failed = true else image = img
    } catch (e: CancellationException) {
      throw e
    } catch (_: Exception) {
      failed = true
    }
  }
  val img = image
  if (img != null) {
    Image(
      img, a.name, contentScale = if (fill) ContentScale.Crop else ContentScale.Fit,
      modifier = if (fill) modifier else modifier.aspectRatio(img.width.toFloat() / img.height.coerceAtLeast(1)),
    )
  } else {
    Box(if (fill) modifier else modifier.fillMaxWidth().aspectRatio(1f)) {
      MediaLoadingView(loader.progress[url], a.size, failed = failed, compact = compact, retry = { failed = false; attempt++ }, openElsewhere = openElsewhere)
    }
  }
}

/** Plays one sound in a reply with the platform's player; starting another pauses this one. */
class AudioPlayback {
  var playing by mutableStateOf(false)
    private set
  var waiting by mutableStateOf(false)
    private set
  var failed by mutableStateOf(false)
    private set
  var started by mutableStateOf(false)
    private set
  var elapsed by mutableDoubleStateOf(0.0)
    private set
  var duration by mutableDoubleStateOf(0.0)
    private set
  val fraction: Float get() = if (duration > 0) (elapsed / duration).coerceIn(0.0, 1.0).toFloat() else 0f
  private var player: MediaPlayer? = null

  fun toggle(scope: CoroutineScope, file: suspend () -> File) {
    val p = player
    if (playing) { pause(); return }
    if (p != null) { play(p); return }
    if (waiting) return
    failed = false
    waiting = true
    scope.launch {
      try {
        val f = file()
        val mp = MediaPlayer()
        withContext(Dispatchers.IO) { mp.setDataSource(f.path) }
        mp.setOnPreparedListener { duration = it.duration / 1000.0; waiting = false; play(it) }
        mp.setOnCompletionListener { playing = false; started = false; elapsed = 0.0; runCatching { it.seekTo(0) } }
        mp.setOnErrorListener { _, _, _ -> failed = true; playing = false; waiting = false; true }
        player = mp
        mp.prepareAsync()
      } catch (e: CancellationException) {
        waiting = false
        throw e
      } catch (_: Exception) {
        failed = true
        waiting = false
      }
    }
  }

  private fun play(p: MediaPlayer) {
    current?.get()?.takeIf { it !== this }?.pause()
    current = java.lang.ref.WeakReference(this)
    runCatching { p.start() }.onSuccess { playing = true; started = true }.onFailure { failed = true }
  }

  fun pause() {
    runCatching { player?.pause() }
    playing = false
  }

  /** Reads how far it played (called while it plays). */
  fun tick() {
    player?.let { p -> runCatching { elapsed = p.currentPosition / 1000.0 } }
  }

  fun stop() {
    runCatching { player?.release() }
    player = null
    playing = false; waiting = false; started = false; elapsed = 0.0
  }

  companion object {
    private var current: java.lang.ref.WeakReference<AudioPlayback>? = null
  }
}

/** A sound or voice: a compact player in the reply (play / pause, how far, the length). */
@Composable
fun AudioCard(a: ArtifactRef, modifier: Modifier = Modifier, openElsewhere: (() -> Unit)? = null) {
  val loader = LocalMediaLoader.current ?: return
  val scope = rememberCoroutineScope()
  val playback = remember(a.id) { AudioPlayback() }
  DisposableEffect(a.id) { onDispose { playback.stop() } }
  LaunchedEffect(playback.playing) { while (playback.playing) { playback.tick(); delay(250) } }
  val url = loader.client.artifactFileUrl(a.id)
  Row(
    modifier.widthIn(max = 420.dp).fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(MaterialTheme.colorScheme.surfaceContainer)
      .border(1.dp, Mercury.colors.line, RoundedCornerShape(14.dp)).padding(10.dp),
    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
  ) {
    Box(
      Modifier.size(40.dp).clip(CircleShape).background(MaterialTheme.colorScheme.primary)
        .clickable(onClickLabel = if (playback.playing) "Pause" else "Play", role = Role.Button) {
          playback.toggle(scope) { loader.file(url, ReplyMediaLayout.savedName(a)) }
        }
        .semantics { contentDescription = (if (playback.playing) "Pause " else "Play ") + a.name },
      Alignment.Center,
    ) {
      val p = loader.progress[url]
      when {
        playback.waiting && p != null -> DownloadRing(p, MaterialTheme.colorScheme.onPrimary, MaterialTheme.colorScheme.onPrimary.copy(alpha = 0.3f), Modifier.size(22.dp))
        playback.waiting -> CircularProgressIndicator(Modifier.size(16.dp), color = MaterialTheme.colorScheme.onPrimary, strokeWidth = 2.dp)
        else -> Icon(if (playback.playing) Icons.Filled.Pause else Icons.Filled.PlayArrow, null, tint = MaterialTheme.colorScheme.onPrimary)
      }
    }
    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
      val ink = MaterialTheme.colorScheme.onSurface
      val played = playback.fraction
      Row(Modifier.height(22.dp), horizontalArrangement = Arrangement.spacedBy(3.dp), verticalAlignment = Alignment.CenterVertically) {
        repeat(30) { i ->
          Box(Modifier.width(3.dp).height((5 + ((i * 53) % 60) / 60f * 16).dp).clip(CircleShape)
            .background(ink.copy(alpha = if (i / 30f < played) 0.75f else 0.25f)))
        }
      }
      if (playback.failed) Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text("Couldn't play it", style = MaterialTheme.typography.bodySmall, color = Mercury.colors.red)
        if (openElsewhere != null) Text(
          "Open in another app", style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Medium,
          color = MaterialTheme.colorScheme.onSurface, modifier = Modifier.clickable(role = Role.Button, onClick = openElsewhere),
        )
      } else Text(
        ReplyMediaLayout.audioCaption(a, playback.elapsed, playback.duration, playback.started),
        style = MaterialTheme.typography.bodySmall, color = Mercury.colors.ink4, maxLines = 1, overflow = TextOverflow.Ellipsis,
      )
    }
  }
}

/** A file Mercury made, shown under the reply: it opens in the phone's own app, or another one. */
@Composable
fun ArtifactCard(a: ArtifactRef, busy: Boolean, modifier: Modifier = Modifier, progress: Float? = null, openElsewhere: (() -> Unit)? = null) {
  Surface(
    color = MaterialTheme.colorScheme.surfaceContainerLow, shape = RoundedCornerShape(16.dp),
    border = androidx.compose.foundation.BorderStroke(1.dp, Mercury.colors.line), modifier = Modifier.widthIn(max = 420.dp).fillMaxWidth(),
  ) {
    Row(modifier.padding(10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
      Box(Modifier.size(44.dp).clip(RoundedCornerShape(10.dp)).background(MaterialTheme.colorScheme.surfaceContainerHigh), Alignment.Center) {
        when {
          busy && progress != null && DownloadProgress.showsRing(a.size, progress) ->
            DownloadRing(progress, MaterialTheme.colorScheme.onSurface, Mercury.colors.ink4.copy(alpha = 0.35f), Modifier.size(24.dp))
          busy -> CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
          else -> Icon(artifactIcon(a.kind, a.mime), null, tint = MaterialTheme.colorScheme.onSurface)
        }
      }
      Column(Modifier.weight(1f)) {
        Text(a.name, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(
          if (busy && progress != null && DownloadProgress.showsRing(a.size, progress)) DownloadProgress.label(progress, a.size) else ReplyMediaRules.caption(a),
          style = MaterialTheme.typography.bodySmall, color = Mercury.colors.ink3,
        )
      }
      if (openElsewhere != null) IconButton(onClick = openElsewhere, enabled = !busy) {
        Icon(Icons.AutoMirrored.Outlined.OpenInNew, "Open in another app", Modifier.size(18.dp), tint = Mercury.colors.ink3)
      }
    }
  }
}

fun artifactIcon(kind: String?, mime: String?) = when (kind) {
  "image" -> Icons.Outlined.Image
  "video" -> Icons.Outlined.OndemandVideo
  "audio" -> Icons.Outlined.GraphicEq
  "pdf" -> Icons.Outlined.PictureAsPdf
  "document", "text" -> Icons.AutoMirrored.Outlined.TextSnippet
  else -> if (mime?.startsWith("image/") == true) Icons.Outlined.Image else Icons.AutoMirrored.Outlined.InsertDriveFile
}

/**
 * A picture on this Mercury, loaded with the token and cached. [fill]: crop to its frame; else
 * its own shape. [generated]: while it loads it keeps the look it had while being made.
 */
@Composable
fun RemoteImage(url: String, name: String?, fill: Boolean, modifier: Modifier = Modifier, generated: Boolean = false, maxSide: Int = 2048) {
  val loader = LocalMediaLoader.current
  var image by remember(url) { mutableStateOf<ImageBitmap?>(loader?.cached(url, maxSide)) }
  var failed by remember(url) { mutableStateOf(false) }
  LaunchedEffect(url) {
    if (image != null || loader == null) return@LaunchedEffect
    val img = loader.image(url, name, maxSide)
    if (img == null) failed = true else image = img
  }
  val img = image
  when {
    img != null -> Image(
      img, name, contentScale = if (fill) ContentScale.Crop else ContentScale.Fit,
      modifier = if (fill) modifier else modifier.aspectRatio(img.width.toFloat() / img.height.coerceAtLeast(1)),
    )
    generated && !failed -> Box(if (fill) modifier else modifier.aspectRatio(1f)) { GeneratingField("image") }
    else -> Box(
      (if (fill) modifier else modifier.aspectRatio(1f)).background(MaterialTheme.colorScheme.surfaceContainerHigh), Alignment.Center,
    ) {
      Icon(if (failed) Icons.Outlined.WarningAmber else Icons.Outlined.Image, if (failed) "Couldn't load the picture" else null, tint = Mercury.colors.ink4)
    }
  }
}

/** Files the person sent with a message: photos as thumbnails, documents as small tagged chips. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SentAttachments(items: List<SentAttachment>) {
  val loader = LocalMediaLoader.current
  var viewing by remember { mutableStateOf<Int?>(null) }
  val photos = items.mapNotNull { a -> if (a.isImage) a.url?.let { loader?.client?.uploadUrl(it) }?.let { a to it } else null }
  FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.End), verticalArrangement = Arrangement.spacedBy(6.dp)) {
    items.forEach { a ->
      val url = if (a.isImage) a.url?.let { loader?.client?.uploadUrl(it) } else null
      if (url != null) {
        RemoteImage(
          url, a.name, fill = true, maxSide = 512,
          modifier = Modifier.size(64.dp).clip(RoundedCornerShape(10.dp)).border(1.dp, Mercury.colors.line, RoundedCornerShape(10.dp))
            .clickable(onClickLabel = "Open full screen") { viewing = photos.indexOfFirst { it.second == url } }
            .semantics { contentDescription = "Photo: ${a.name}" },
        )
      } else FileChip(ReplyMediaRules.tag(a), a.name)
    }
  }
  viewing?.let { start ->
    MediaViewer(photos.map { (a, u) -> MediaItem(u, u, a.name, MediaItem.Kind.Image, a.mime) }, start, onDismiss = { viewing = null })
  }
}

/** "MD notes.md": a file in a message or the composer; with [onRemove], an × to take it out. */
@Composable
fun FileChip(tag: String, name: String, onRemove: (() -> Unit)? = null) {
  val red = Mercury.colors.red
  Row(
    Modifier.heightIn(min = 32.dp).widthIn(max = 200.dp).clip(RoundedCornerShape(9.dp)).background(MaterialTheme.colorScheme.surfaceContainerHigh)
      .padding(start = 6.dp, end = if (onRemove == null) 10.dp else 0.dp),
    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp),
  ) {
    Text(
      tag, fontFamily = FontFamily.Monospace, fontSize = 10.sp, fontWeight = FontWeight.SemiBold,
      color = if (tag == "PDF") red else MaterialTheme.colorScheme.onSurfaceVariant,
      modifier = Modifier.clip(RoundedCornerShape(5.dp)).background((if (tag == "PDF") red else MaterialTheme.colorScheme.onSurface).copy(alpha = 0.08f))
        .padding(horizontal = 5.dp, vertical = 3.dp),
    )
    Text(name, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.MiddleEllipsis, modifier = Modifier.weight(1f, fill = false))
    if (onRemove != null) IconButton(onClick = onRemove, Modifier.size(36.dp)) { Icon(Icons.Outlined.Close, "Remove $name", Modifier.size(14.dp)) }
  }
}

/** A file waiting in the composer: a photo as a thumbnail, else a chip. */
@Composable
fun PendingAttachmentChip(a: OutgoingAttachment, onRemove: () -> Unit) {
  FileChip(a.tag, a.name, onRemove)
}
