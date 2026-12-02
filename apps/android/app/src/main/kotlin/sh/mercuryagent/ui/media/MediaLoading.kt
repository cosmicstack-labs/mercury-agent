package sh.mercuryagent.ui.media

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import sh.mercuryagent.core.DownloadProgress
import sh.mercuryagent.ui.conversation.reduceMotion
import sh.mercuryagent.ui.theme.Mercury

// What a media tile shows until its file is in (iOS: MediaLoading.swift; Desktop's tile loaders):
// a shimmer with a spinner, a ring with "42% · 8.0 MB" for a big file, or the failure with Retry
// and Open in another app.

/**
 * A tile's loader. [progress]: 0…1 when the download says how far it got. [size]: the file's
 * bytes, when known (the percentage shows from 1.5 MB). [compact]: a small tile, icons only.
 * [dark]: on the slideshow's black. [what]: "picture" or "video", for "Couldn't load the picture".
 */
@Composable
fun MediaLoadingView(
  progress: Float?,
  size: Long?,
  modifier: Modifier = Modifier,
  failed: Boolean = false,
  compact: Boolean = false,
  dark: Boolean = false,
  what: String = "picture",
  retry: (() -> Unit)? = null,
  openElsewhere: (() -> Unit)? = null,
) {
  val ink = if (dark) Color.White.copy(alpha = 0.75f) else Mercury.colors.ink3
  Box(
    modifier.fillMaxSize().then(
      if (failed) Modifier else Modifier.clearAndSetSemantics {
        contentDescription = progress?.let { "Loading, ${DownloadProgress.percent(it)} percent" } ?: "Loading"
      },
    ),
    contentAlignment = Alignment.Center,
  ) {
    if (failed) {
      Box(Modifier.fillMaxSize().background(if (dark) Color.White.copy(alpha = 0.06f) else MaterialTheme.colorScheme.surfaceContainerHigh))
      Column(Modifier.padding(8.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Icon(Icons.Outlined.WarningAmber, if (compact) "Couldn't load the $what" else null, Modifier.size(if (compact) 18.dp else 22.dp), tint = ink)
        if (!compact) Text("Couldn't load the $what", fontSize = 12.sp, color = ink, textAlign = TextAlign.Center)
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
          if (retry != null) Pill(if (compact) null else "Retry", Icons.Outlined.Refresh, "Retry", dark, retry)
          if (openElsewhere != null) Pill(if (compact) null else "Open", Icons.AutoMirrored.Outlined.OpenInNew, "Open in another app", dark, openElsewhere)
        }
      }
    } else {
      Shimmer(dark)
      val p = progress
      if (p != null && DownloadProgress.showsRing(size, p)) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
          DownloadRing(p, if (dark) Color.White else MaterialTheme.colorScheme.onSurface, if (dark) Color.White.copy(alpha = 0.2f) else Mercury.colors.ink4.copy(alpha = 0.35f),
            Modifier.size(if (compact) 30.dp else 40.dp))
          if (!compact) Text(DownloadProgress.label(p, size), fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = ink)
        }
      } else {
        CircularProgressIndicator(Modifier.size(20.dp), color = ink, strokeWidth = 2.dp)
      }
    }
  }
}

@Composable
private fun Pill(title: String?, icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, dark: Boolean, onClick: () -> Unit) {
  val fg = if (dark) Color.White else MaterialTheme.colorScheme.onSurface
  Row(
    Modifier.height(28.dp).clip(CircleShape)
      .background(if (dark) Color.White.copy(alpha = 0.14f) else MaterialTheme.colorScheme.surfaceContainerLow)
      .border(1.dp, if (dark) Color.White.copy(alpha = 0.12f) else Mercury.colors.line, CircleShape)
      .clickable(onClickLabel = label, onClick = onClick)
      .semantics { contentDescription = label }
      .padding(horizontal = if (title == null) 8.dp else 10.dp),
    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp),
  ) {
    Icon(icon, null, Modifier.size(13.dp), tint = fg)
    if (title != null) Text(title, fontSize = 12.sp, fontWeight = FontWeight.Medium, color = fg)
  }
}

/** How far a download got, as a ring filling clockwise from the top. */
@Composable
fun DownloadRing(value: Float, color: Color, track: Color, modifier: Modifier = Modifier) {
  val v by animateFloatAsState(value.coerceIn(0.02f, 1f), tween(200), label = "ring")
  Canvas(modifier.padding(1.5.dp)) {
    val w = 3.dp.toPx()
    drawCircle(track, style = Stroke(w))
    drawArc(color, -90f, 360f * v, false, style = Stroke(w, cap = StrokeCap.Round))
  }
}

/** A soft light crossing a waiting tile (Desktop's .media-sweep); still with animations off. */
@Composable
fun Shimmer(dark: Boolean, modifier: Modifier = Modifier) {
  val still = reduceMotion()
  val base = if (dark) Color.White.copy(alpha = 0.06f) else MaterialTheme.colorScheme.surfaceContainerHigh
  val light = if (dark) Color.White.copy(alpha = 0.10f) else MaterialTheme.colorScheme.onSurface.copy(alpha = 0.05f)
  val t = if (still) 0.5f else rememberInfiniteTransition(label = "shimmer")
    .animateFloat(0f, 1f, infiniteRepeatable(tween(1600, easing = LinearEasing), RepeatMode.Restart), label = "sweep").value
  Canvas(modifier.fillMaxSize()) {
    drawRect(base)
    val w = size.width
    val x = (t * 1.8f - 0.9f) * w + w * 0.2f
    drawRect(Brush.linearGradient(listOf(Color.Transparent, light, Color.Transparent), start = Offset(x, 0f), end = Offset(x + w * 0.6f, size.height * 0.2f)))
  }
}

/** The play button over a video's first frame. */
@Composable
fun PlayBadge(big: Boolean, modifier: Modifier = Modifier) {
  Box(modifier.size(if (big) 56.dp else 36.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.55f)), Alignment.Center) {
    Icon(Icons.Filled.PlayArrow, null, Modifier.size(if (big) 30.dp else 20.dp), tint = Color.White)
  }
}

/**
 * A video as its first frame with a play button (it plays in the slideshow, never in the text).
 * The frame is read over the network (only part of the file); if that fails the file is
 * downloaded, with how far it got, and the frame read from it.
 */
@Composable
fun VideoPoster(url: String, fileName: String?, size: Long?, big: Boolean, title: String?, modifier: Modifier = Modifier, openElsewhere: (() -> Unit)? = null) {
  val loader = LocalMediaLoader.current ?: return
  var poster by remember(url) { mutableStateOf<ImageBitmap?>(loader.cachedPoster(url)) }
  var ready by remember(url) { mutableStateOf(false) }
  var failed by remember(url) { mutableStateOf(false) }
  var attempt by remember(url) { mutableIntStateOf(0) }
  LaunchedEffect(url, attempt) {
    if (poster != null) return@LaunchedEffect
    loader.poster(url, fileName)?.let { poster = it; return@LaunchedEffect }
    try {
      val f = loader.file(url, fileName)
      poster = loader.poster(url, fileName, f)
      ready = true
    } catch (e: kotlinx.coroutines.CancellationException) {
      throw e
    } catch (_: Exception) {
      failed = true
    }
  }
  Box(modifier.fillMaxSize().background(Color.Black), Alignment.Center) {
    poster?.let { Image(it, null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize()) }
    if (poster != null || ready) PlayBadge(big)
    else MediaLoadingView(
      loader.progress[url], size, failed = failed, compact = !big, dark = true, what = "video",
      retry = { failed = false; attempt++ }, openElsewhere = openElsewhere,
    )
    if (big && !title.isNullOrEmpty()) Text(
      title, color = Color.White.copy(alpha = 0.8f), fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
      modifier = Modifier.align(Alignment.BottomStart).padding(10.dp),
    )
  }
}
