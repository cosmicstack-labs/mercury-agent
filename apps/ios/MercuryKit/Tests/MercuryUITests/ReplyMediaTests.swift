import Testing
import Foundation
@testable import MercuryUI
@testable import MercuryCore

/// A reply's pictures, videos, sounds and files: Mercury Desktop's ReplyMedia rules.
@MainActor
struct ReplyMediaTests {
  func a(_ id: String, _ kind: String?, mime: String? = nil, prompt: String? = nil, size: Int? = nil) -> ArtifactRef {
    ArtifactRef(id: id, name: "\(id).bin", kind: kind, mime: mime, size: size, tool: nil, prompt: prompt)
  }

  @Test func picturesAndVideosAreVisualsSoundsAndFilesAreNot() {
    let items = [a("i", "image"), a("p", "pdf"), a("v", "video"), a("s", "audio"), a("h", "html"), a("m", nil, mime: "image/jpeg")]
    let parts = ReplyMediaLayout.split(items)
    #expect(parts.visuals.map(\.id) == ["i", "v", "m"])
    #expect(parts.audio.map(\.id) == ["s"])
    #expect(parts.files.map(\.id) == ["p", "h"])
    // A file with no kind falls back to its MIME type.
    #expect(ReplyMediaLayout.isVisual(a("x", "file", mime: "video/mp4")))
    #expect(ReplyMediaLayout.isAudio(a("y", nil, mime: "audio/mpeg")))
    #expect(!ReplyMediaLayout.isVisual(a("z", "document", mime: "application/pdf")))
  }

  @Test func gridColumnsTilesAndMore() {
    #expect(ReplyMediaLayout.columns(2) == 2)
    #expect(ReplyMediaLayout.columns(3) == 3)
    #expect(ReplyMediaLayout.columns(4) == 2)
    #expect(ReplyMediaLayout.columns(5) == 3)
    #expect(ReplyMediaLayout.columns(12) == 3)
    #expect(ReplyMediaLayout.tiles(4) == 4)
    #expect(ReplyMediaLayout.tiles(9) == 9)
    #expect(ReplyMediaLayout.tiles(14) == 9)
    #expect(ReplyMediaLayout.more(9) == nil)
    // The ninth tile is covered by "+N", so it counts: 10 → "+2", 14 → "+6".
    #expect(ReplyMediaLayout.more(10) == 2)
    #expect(ReplyMediaLayout.more(14) == 6)
    #expect(ReplyMediaLayout.maxWidth(1) == 380)
    #expect(ReplyMediaLayout.maxWidth(4) == 520)
    #expect(ReplyMediaLayout.maxWidth(6) == 600)
  }

  @Test func captionCountsImagesAndVideos() {
    let img = (1...4).map { a("i\($0)", "image") }
    let vid = (1...2).map { a("v\($0)", "video") }
    #expect(ReplyMediaLayout.countLabel(img) == "4 images")
    #expect(ReplyMediaLayout.countLabel(vid) == "2 videos")
    #expect(ReplyMediaLayout.countLabel(Array(img.prefix(2)) + [vid[0]]) == "2 images and a video")
    #expect(ReplyMediaLayout.countLabel([img[0]] + vid) == "1 image and 2 videos")
    // One visual is a card: no caption.
    #expect(ReplyMediaLayout.caption([img[0]]) == nil)
    #expect(ReplyMediaLayout.caption(img) == "4 images")
  }

  @Test func captionAddsTheSharedPrompt() {
    let same = (1...3).map { a("i\($0)", "image", prompt: "A fox in snow") }
    #expect(ReplyMediaLayout.caption(same) == "3 images · A fox in snow")
    let mixed = [a("i1", "image", prompt: "A fox"), a("i2", "image", prompt: "A cat")]
    #expect(ReplyMediaLayout.caption(mixed) == "2 images")
  }

  @Test func tileLabelsSayWhatAndWhere() {
    let items = (1...12).map { a("i\($0)", $0 == 2 ? "video" : "image") }
    #expect(VisualMedia.tileLabel(items, 0) == "Image 1 of 12")
    #expect(VisualMedia.tileLabel(items, 1) == "Video 2 of 12")
    #expect(VisualMedia.tileLabel(items, 8) == "Image 9 of 12, and 3 more")
  }

  @Test func sliderItemsKeepKindNameAndSize() {
    let client = MercuryClient(baseURL: URL(string: "http://localhost")!)
    let v = ReplyMedia.sliderItem(ArtifactRef(id: "v1", name: "drone", kind: "video", mime: "video/mp4", size: 8_000_000), client)
    #expect(v.kind == .video)
    #expect(v.fileName == "drone.mp4")
    #expect(v.size == 8_000_000)
    #expect(v.url.path == "/api/artifacts/v1/file")
  }

  @Test func loaderShowsARingOnlyForBigFiles() {
    #expect(!MediaLoadingView.showsRing(size: 500_000, progress: 0.3))
    #expect(MediaLoadingView.showsRing(size: 3_000_000, progress: 0.3))
    #expect(!MediaLoadingView.showsRing(size: 3_000_000, progress: nil))
    // Size unknown, but the download says how far: the ring.
    #expect(MediaLoadingView.showsRing(size: nil, progress: 0.3))
    #expect(MediaLoadingView.label(progress: 0.42, size: nil) == "42%")
    #expect(MediaLoadingView.label(progress: 0.42, size: 3_100_000).hasPrefix("42% · "))
  }

  @Test func fileCardsSayOpeningWhileTheyDownload() {
    let big = a("p", "pdf", size: 5_000_000)
    #expect(ArtifactCard.loadingCaption(big, progress: nil) == "Opening…")
    #expect(ArtifactCard.loadingCaption(big, progress: 0.5) == "Opening… 50%")
    #expect(ArtifactCard.loadingCaption(a("q", "pdf", size: 20_000), progress: 0.5) == "Opening…")
  }

  @Test func audioCaptionAndClock() {
    let s = ArtifactRef(id: "s", name: "theme.mp3", kind: "audio", mime: "audio/mpeg", size: nil)
    #expect(AudioCard.caption(s, elapsed: 0, duration: 0, started: false) == "theme.mp3")
    #expect(AudioCard.caption(s, elapsed: 12, duration: 90, started: true) == "0:12 / 1:30 · theme.mp3")
    #expect(AudioCard.clock(65) == "1:05")
    #expect(AudioCard.clock(.nan) == "0:00")
  }

  @Test func filesToOpenGetARealExtension() {
    #expect(FileOpener.File(id: "1", name: "Report", kind: "pdf", mime: "application/pdf").savedName == "Report.pdf")
    #expect(FileOpener.File(id: "2", name: "page.html", kind: "html", mime: "text/html").savedName == "page.html")
  }
}
