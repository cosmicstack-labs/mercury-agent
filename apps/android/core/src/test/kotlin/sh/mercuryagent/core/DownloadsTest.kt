package sh.mercuryagent.core

import java.io.File
import java.nio.file.Files
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okio.Buffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DownloadsTest {
  @Test fun progressMath() {
    assertNull(DownloadProgress.fraction(10, -1))
    assertNull(DownloadProgress.fraction(10, 0))
    assertEquals(0.42f, DownloadProgress.fraction(42, 100)!!, 0.0001f)
    assertEquals(1f, DownloadProgress.fraction(200, 100)!!, 0f)
    assertEquals(42, DownloadProgress.percent(0.429f))
    assertEquals(100, DownloadProgress.percent(1.5f))
    assertEquals(0, DownloadProgress.percent(-1f))
    assertFalse(DownloadProgress.showsPercent(1_000_000))
    assertTrue(DownloadProgress.showsPercent(1_572_864))
    assertFalse(DownloadProgress.showsPercent(null))
    assertTrue(DownloadProgress.showsRing(null, 0.3f))
    assertTrue(DownloadProgress.showsRing(8_000_000, 0.3f))
    assertFalse(DownloadProgress.showsRing(500_000, 0.3f))
    assertFalse(DownloadProgress.showsRing(8_000_000, null))
    assertTrue(DownloadProgress.worthReporting(0.001f, null))
    assertFalse(DownloadProgress.worthReporting(0.425f, 0.42f))
    assertTrue(DownloadProgress.worthReporting(0.43f, 0.42f))
    assertTrue(DownloadProgress.worthReporting(1f, 0.999f))
    assertEquals("42% · 8.0 MB", DownloadProgress.label(0.42f, 8_000_000))
    assertEquals("7%", DownloadProgress.label(0.07f, null))
  }

  @Test fun savedNames() {
    assertEquals("report.pdf", ArtifactFileName.name("report.pdf", "pdf", "application/pdf"))
    assertEquals("report.pdf", ArtifactFileName.name("report", "document", "application/pdf"))
    assertEquals("cat.png", ArtifactFileName.name("cat", "image", null))
    assertEquals("clip.mp4", ArtifactFileName.name("clip", "video", null))
    assertEquals("clip.webm", ArtifactFileName.name("clip", "video", "video/webm"))
    assertEquals("song.mp3", ArtifactFileName.name("song", "audio", "audio/mpeg"))
    assertEquals("page.html", ArtifactFileName.name("page", "file", "text/html; charset=utf-8"))
    assertEquals("a-b-c.txt", ArtifactFileName.name("a/b:c.txt", "text", null))
    assertEquals("file", ArtifactFileName.name("  ", null, null))
    assertEquals("file", ArtifactFileName.name("..", null, null))
    assertEquals("notes", ArtifactFileName.name("notes", "file", "application/x-unknown"))
    assertEquals(".env.txt", ArtifactFileName.name(".env", "text", "text/plain"))
    assertEquals("", ArtifactFileName.extension("noext."))
  }

  @Test fun cacheLocationIsStablePerUrl() {
    val dir = File("/tmp/c")
    val a = DownloadCache.location("https://m.example/api/artifacts/1/file", "x.png", dir)
    val b = DownloadCache.location("https://m.example/api/artifacts/1/file", "x.png", dir)
    val c = DownloadCache.location("https://m.example/api/artifacts/2/file", "x.png", dir)
    assertEquals(a, b)
    assertTrue(a.path.startsWith("/tmp/c/media/"))
    assertEquals("x.png", a.name)
    assertTrue(a.parentFile != c.parentFile)
    assertEquals("file", DownloadCache.location("https://m.example/api/artifacts/1/file", null, dir).name)
  }

  @Test fun pruneByAgeThenSize() {
    val root = Files.createTempDirectory("dl").toFile()
    val now = 1_000_000_000_000L
    val day = 24L * 60 * 60 * 1000
    fun put(key: String, bytes: Int, ageDays: Long): File =
      File(File(root, key), "f.bin").apply { parentFile!!.mkdirs(); writeBytes(ByteArray(bytes)); setLastModified(now - ageDays * day) }
    val old = put("a", 10, 8)
    val oldest = put("b", 100, 5)
    val mid = put("c", 100, 3)
    val fresh = put("d", 100, 1)
    val removed = DownloadCache.prune(listOf(root), maxAgeMs = 7 * day, maxBytes = 250, now = now)
    assertEquals(2, removed)
    assertFalse(old.exists())
    assertFalse(oldest.exists())
    assertTrue(mid.exists())
    assertTrue(fresh.exists())
    assertFalse(File(root, "a").exists())
    assertFalse(File(root, "b").exists())
    assertEquals(0, DownloadCache.prune(listOf(File(root, "missing"))))
    root.deleteRecursively()
  }

  @Test fun downloadReportsProgressAndReusesTheFile(): Unit = runBlocking {
    val server = MockWebServer().apply { start() }
    try {
      val body = ByteArray(300_000) { (it % 251).toByte() }
      server.enqueue(MockResponse().setBody(Buffer().write(body)))
      val base = MercuryClient.normalize(server.url("/").toString())!!
      val client = MercuryClient(base, "mdt_x")
      val dir = Files.createTempDirectory("cache").toFile()
      val url = client.artifactFileUrl("a1")
      val seen = mutableListOf<Pair<Long, Long>>()
      val f = client.cachedFile(url, "pic.png", dir) { r, e -> seen += r to e }
      assertEquals(body.size.toLong(), f.length())
      assertEquals("pic.png", f.name)
      assertEquals(body.size.toLong() to body.size.toLong(), seen.last())
      assertEquals(0L, seen.first().first)
      assertEquals("Bearer mdt_x", server.takeRequest().getHeader("Authorization"))
      // On the phone already: no second request.
      val again = client.cachedFile(url, "pic.png", dir)
      assertEquals(f, again)
      assertEquals(1, server.requestCount)
      assertFalse(File(f.parentFile, "pic.png.part").exists())
      dir.deleteRecursively()
    } finally {
      server.shutdown()
    }
  }
}
