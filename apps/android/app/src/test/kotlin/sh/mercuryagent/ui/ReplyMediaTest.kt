package sh.mercuryagent.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import sh.mercuryagent.core.ArtifactRef
import sh.mercuryagent.ui.conversation.ReplyMediaLayout
import sh.mercuryagent.ui.conversation.ReplyMediaRules
import sh.mercuryagent.ui.conversation.toMediaItem
import sh.mercuryagent.ui.media.MediaItem

class ReplyMediaTest {
  private fun img(id: String, prompt: String? = null) = ArtifactRef(id, "$id.png", kind = "image", prompt = prompt)
  private fun vid(id: String, prompt: String? = null) = ArtifactRef(id, "$id.mp4", kind = "video", prompt = prompt)

  @Test fun gridColumnsTilesAndMore() {
    assertEquals(listOf(1, 2, 3, 2, 3, 3, 3, 3, 3), (1..9).map(ReplyMediaLayout::columns))
    assertEquals(4, ReplyMediaLayout.tiles(4))
    assertEquals(9, ReplyMediaLayout.tiles(9))
    assertEquals(9, ReplyMediaLayout.tiles(12))
    assertNull(ReplyMediaLayout.more(9))
    assertEquals(2, ReplyMediaLayout.more(10))
    assertEquals(4, ReplyMediaLayout.more(12))
    assertEquals(380, ReplyMediaLayout.maxWidth(1))
    assertEquals(520, ReplyMediaLayout.maxWidth(4))
    assertEquals(600, ReplyMediaLayout.maxWidth(5))
  }

  @Test fun captions() {
    assertNull(ReplyMediaLayout.caption(listOf(img("1"))))
    assertEquals("4 images", ReplyMediaLayout.caption((1..4).map { img("$it") }))
    assertEquals("2 videos", ReplyMediaLayout.caption(listOf(vid("1"), vid("2"))))
    assertEquals("2 images and a video", ReplyMediaLayout.caption(listOf(img("1"), vid("2"), img("3"))))
    assertEquals("1 image and 2 videos", ReplyMediaLayout.caption(listOf(img("1"), vid("2"), vid("3"))))
    assertEquals("2 images · a fox", ReplyMediaLayout.caption(listOf(img("1", "a fox"), img("2", " a fox "))))
    assertEquals("2 images", ReplyMediaLayout.caption(listOf(img("1", "a fox"), img("2", "a cat"))))
    val twelve = (1..12).map { img("$it") }
    assertEquals("Image 9 of 12, and 3 more", ReplyMediaLayout.tileLabel(twelve, 8))
    assertEquals("Image 2 of 12", ReplyMediaLayout.tileLabel(twelve, 1))
  }

  @Test fun visualsAudioAndFilesWithMimeFallback() {
    val pic = ArtifactRef("1", "a", kind = "file", mime = "image/jpeg")
    val clip = ArtifactRef("2", "b", mime = "video/mp4")
    val song = ArtifactRef("3", "c", kind = null, mime = "audio/mpeg")
    val pdf = ArtifactRef("4", "d.pdf", kind = "pdf", mime = "application/pdf")
    val page = ArtifactRef("5", "e.html", kind = "file", mime = "text/html")
    val gen = ArtifactRef("6", "f.png", kind = "image")
    assertEquals("image", ReplyMediaLayout.kind(pic))
    assertEquals("video", ReplyMediaLayout.kind(clip))
    assertEquals("audio", ReplyMediaLayout.kind(song))
    assertEquals("file", ReplyMediaLayout.kind(page))
    assertEquals("file", ReplyMediaLayout.kind(ArtifactRef("7", "g")))
    val parts = ReplyMediaLayout.split(listOf(pdf, pic, song, clip, page, gen))
    assertEquals(listOf("1", "2", "6"), parts.visuals.map { it.id })
    assertEquals(listOf("3"), parts.audio.map { it.id })
    assertEquals(listOf("4", "5"), parts.files.map { it.id })
    assertTrue(ReplyMediaRules.isPlayable(pic))
    assertFalse(ReplyMediaRules.isPlayable(pdf))
    assertEquals("a.jpg", ReplyMediaLayout.savedName(pic))
    assertEquals("b.mp4", ReplyMediaLayout.savedName(clip))
    assertEquals(MediaItem.Kind.Video, clip.toMediaItem("u").kind)
    assertEquals("b.mp4", clip.toMediaItem("u").fileName)
  }

  @Test fun audioCaption() {
    val a = ArtifactRef("1", "theme.mp3", kind = "audio", size = 1_400_000)
    assertEquals("theme.mp3 · 1.4 MB", ReplyMediaLayout.audioCaption(a, 0.0, 0.0, false))
    assertEquals("0:12 / 1:30 · theme.mp3", ReplyMediaLayout.audioCaption(a, 12.4, 90.0, true))
    assertEquals("1:05", ReplyMediaLayout.clock(65.9))
    assertEquals("0:00", ReplyMediaLayout.clock(Double.NaN))
    assertEquals("0:00", ReplyMediaLayout.clock(-3.0))
  }
}
