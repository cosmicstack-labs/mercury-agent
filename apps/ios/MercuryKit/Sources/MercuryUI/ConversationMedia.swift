import SwiftUI
import AVFoundation
import MercuryCore

/// How a reply's media is laid out (Mercury Desktop's ReplyMedia / ArtifactStrip): pictures and
/// videos together are "visuals", shown as one card or a grid that opens the slideshow; sounds are
/// compact players; everything else is a file card that opens natively.
enum ReplyMediaLayout {
  /// Tiles a reply shows; the rest open in the slideshow (the last tile counts them).
  static let shown = MediaText.maxTiles

  /// A picture or a video: a tile, opened in the slideshow.
  static func isVisual(_ a: ArtifactRef) -> Bool { kind(a) == "image" || kind(a) == "video" }
  static func isAudio(_ a: ArtifactRef) -> Bool { kind(a) == "audio" }

  /// The kind, falling back to the MIME type when Mercury didn't say.
  static func kind(_ a: ArtifactRef) -> String {
    if let k = a.kind, !k.isEmpty, k != "file" { return k }
    let m = a.mime ?? ""
    if m.hasPrefix("image/") { return "image" }
    if m.hasPrefix("video/") { return "video" }
    if m.hasPrefix("audio/") { return "audio" }
    return a.kind ?? "file"
  }

  /// Visuals, sounds and other files, each in the order Mercury gave them.
  static func split(_ items: [ArtifactRef]) -> (visuals: [ArtifactRef], audio: [ArtifactRef], files: [ArtifactRef]) {
    (items.filter(isVisual), items.filter(isAudio), items.filter { !isVisual($0) && !isAudio($0) })
  }

  /// Two columns for two or four, else three (one is a single card).
  static func columns(_ n: Int) -> Int { MediaText.columns(n) }

  /// How many tiles a grid of `n` draws.
  static func tiles(_ n: Int) -> Int { min(n, shown) }

  /// "+N" on the last tile: how many more there are past it (the last tile is covered, so it counts too).
  static func more(_ n: Int) -> Int? { n > shown ? n - shown + 1 : nil }

  /// The widest a grid of `n` gets (a single picture 380 pt).
  static func maxWidth(_ n: Int) -> CGFloat { n <= 1 ? 380 : (n == 2 || n == 4) ? 520 : 600 }

  /// "4 images", "2 videos", "2 images and a video" (Desktop's countLabel).
  static func countLabel(_ items: [ArtifactRef]) -> String {
    let images = items.filter { kind($0) == "image" }.count
    let videos = items.count - images
    if videos == 0 { return images == 1 ? "1 image" : "\(images) images" }
    if images == 0 { return videos == 1 ? "1 video" : "\(videos) videos" }
    let i = images == 1 ? "1 image" : "\(images) images"
    let v = videos == 1 ? "a video" : "\(videos) videos"
    return "\(i) and \(v)"
  }

  /// The line under a grid: what's in it, and the prompt they share, if any.
  static func caption(_ items: [ArtifactRef]) -> String? {
    guard items.count > 1 else { return nil }
    return countLabel(items) + (ReplyMedia.prompt(items).map { " · \($0)" } ?? "")
  }
}

/// What a reply made, under it. Pictures and videos are one card, or a grid of square tiles (nine
/// at most, the last "+N") with a caption; a video is its first frame with a play button, never a
/// player in the text. Any tile opens the slideshow at itself (swipe, "2 / 5", thumbnails; videos
/// play there). Sounds are compact players. Other files are cards that open in Quick Look.
/// While a file downloads its tile shimmers, and a big one shows how far it got.
struct ReplyMedia: View {
  var artifacts: [ArtifactRef]
  var client: MercuryClient
  var openFile: (ArtifactRef) -> Void = { _ in }
  /// Just made: the media arrives from soft to sharp, a batch one tile after another.
  var fresh = false
  @State private var viewing: SliderStart?
  @Environment(\.fileOpener) private var opener

  struct SliderStart: Identifiable { var index: Int; var id: Int { index } }

  /// Made by a media model (generate_image, _video, _music, _speech).
  static func isGenerated(_ a: ArtifactRef) -> Bool {
    (a.tool?.hasPrefix("generate_") ?? false) && ["image", "video", "audio"].contains(a.kind ?? "")
  }

  /// Pictures, clips and sounds are shown large and playable, generated or downloaded alike.
  static func isPlayable(_ a: ArtifactRef) -> Bool {
    ["image", "video", "audio"].contains(ReplyMediaLayout.kind(a))
  }

  var body: some View {
    let parts = ReplyMediaLayout.split(artifacts)
    VStack(alignment: .leading, spacing: 10) {
      if !parts.visuals.isEmpty {
        VisualMedia(items: parts.visuals, client: client, fresh: fresh, open: { viewing = .init(index: $0) }, openElsewhere: openElsewhere)
      }
      ForEach(parts.audio) { a in
        AudioCard(artifact: a, client: client, openFile: { openFile(a) }, openElsewhere: { openElsewhere(a) })
          .mediaReveal(id: a.id, active: fresh)
      }
      ForEach(parts.files) { a in
        Button { openFile(a) } label: {
          ArtifactCard(artifact: a, client: client, loading: opener?.opening == a.id, progress: opener?.opening == a.id ? opener?.progress : nil)
        }
        .buttonStyle(PressButtonStyle())
        .accessibilityHint("Opens a preview")
        .contextMenu {
          Button { openFile(a) } label: { Label("Preview", systemImage: "eye") }
          Button { openElsewhere(a) } label: { Label("Open in another app", systemImage: "arrow.up.forward.app") }
        }
      }
    }
    .mediaSlider(item: $viewing) { start in
      MediaSlider(items: parts.visuals.map { Self.sliderItem($0, client) }, start: start.index, client: client)
    }
  }

  private func openElsewhere(_ a: ArtifactRef) {
    opener?.openElsewhere(FileOpener.File(a), client: client)
  }

  static func prompt(_ items: [ArtifactRef]) -> String? {
    let p = Set(items.compactMap { $0.prompt?.trimmed }.filter { !$0.isEmpty })
    return p.count == 1 ? p.first : nil
  }

  static func sliderItem(_ a: ArtifactRef, _ client: MercuryClient) -> MediaSliderItem {
    let k = ReplyMediaLayout.kind(a)
    return MediaSliderItem(id: a.id, url: client.artifactFileURL(a.id), title: a.name,
                           kind: k == "video" ? .video : k == "audio" ? .audio : .image,
                           fileName: ArtifactFileName.name(a.name, kind: k, mime: a.mime), size: a.size)
  }
}

/// A reply's pictures and videos: one card at its own shape, or a grid of square tiles.
struct VisualMedia: View {
  var items: [ArtifactRef]
  var client: MercuryClient
  var fresh = false
  var open: (Int) -> Void
  var openElsewhere: (ArtifactRef) -> Void = { _ in }

  var body: some View {
    if items.count == 1, let a = items.first {
      Button { open(0) } label: {
        if ReplyMediaLayout.kind(a) == "video" {
          VisualTile(artifact: a, client: client, big: true, openElsewhere: { openElsewhere(a) })
            .aspectRatio(16.0 / 9, contentMode: .fit)
            .clipShape(RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(Theme.line))
            .frame(maxWidth: 520, alignment: .leading)
        } else {
          ArtifactImage(client: client, artifact: a, fill: false, reveal: fresh ? 0 : nil, openElsewhere: { openElsewhere(a) })
            .frame(maxWidth: ReplyMediaLayout.maxWidth(1), alignment: .leading)
            .clipShape(RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(Theme.line))
        }
      }
      .buttonStyle(PressButtonStyle())
      .mediaReveal(id: a.id + "#card", active: fresh && ReplyMediaLayout.kind(a) == "video")
      .accessibilityLabel(ReplyMediaLayout.kind(a) == "video" ? "Video: \(a.name). Plays full screen" : "Image: \(a.name). Opens full screen")
    } else {
      let n = items.count
      VStack(alignment: .leading, spacing: 6) {
        TileGrid(count: ReplyMediaLayout.tiles(n), columns: ReplyMediaLayout.columns(n)) { i in
          Button { open(i) } label: {
            Color.clear
              .overlay { VisualTile(artifact: items[i], client: client, reveal: fresh ? Double(i) * 0.09 : nil, openElsewhere: { openElsewhere(items[i]) }) }
              .overlay {
                if i == ReplyMediaLayout.shown - 1, let more = ReplyMediaLayout.more(n) {
                  ZStack {
                    Color.black.opacity(0.55)
                    Text("+\(more)").font(.system(size: 20, weight: .semibold)).foregroundStyle(.white)
                  }
                }
              }
              .clipShape(RoundedRectangle(cornerRadius: 12))
              .overlay(RoundedRectangle(cornerRadius: 12).stroke(Theme.line))
          }
          .buttonStyle(PressButtonStyle())
          .accessibilityLabel(Self.tileLabel(items, i))
        }
        .frame(maxWidth: ReplyMediaLayout.maxWidth(n))
        if let caption = ReplyMediaLayout.caption(items) {
          Text(caption).font(.system(size: 12)).foregroundStyle(Theme.ink4).lineLimit(1)
        }
      }
    }
  }

  static func tileLabel(_ items: [ArtifactRef], _ i: Int) -> String {
    let what = ReplyMediaLayout.kind(items[i]) == "video" ? "Video" : "Image"
    if i == ReplyMediaLayout.shown - 1, let more = ReplyMediaLayout.more(items.count) { return "\(what) \(i + 1) of \(items.count), and \(more - 1) more" }
    return "\(what) \(i + 1) of \(items.count)"
  }
}

/// One tile: a picture filling it, or a video's first frame with a play button.
struct VisualTile: View {
  var artifact: ArtifactRef
  var client: MercuryClient
  var big = false
  var reveal: Double?
  var openElsewhere: (() -> Void)?

  var body: some View {
    if ReplyMediaLayout.kind(artifact) == "video" {
      VideoPoster(item: ReplyMedia.sliderItem(artifact, client), client: client, big: big, openElsewhere: openElsewhere)
    } else {
      ArtifactImage(client: client, artifact: artifact, fill: true, reveal: reveal, compact: true, openElsewhere: openElsewhere)
    }
  }
}

/// A video as its first frame with a play button (it plays in the slideshow). The frame is read
/// over the network (only the start of the file); if that fails the file is downloaded, with
/// how far it got.
struct VideoPoster: View {
  var item: MediaSliderItem
  var client: MercuryClient
  var big = false
  var openElsewhere: (() -> Void)?
  @State private var poster: PlatformImage?
  @State private var ready = false
  @State private var failed = false
  @State private var attempt = 0

  var body: some View {
    ZStack {
      Color.black
      if let poster {
        Color.clear.overlay { Image(platform: poster).resizable().aspectRatio(contentMode: .fill) }.clipped()
      }
      if poster != nil || ready {
        PlayBadge(big: big)
      } else {
        MediaLoadingView(progress: MediaDownloads.shared.progress[item.url], size: item.size, failed: failed, compact: !big, dark: true,
                         what: "video", retry: { failed = false; attempt += 1 }, openElsewhere: openElsewhere)
      }
      if big, let t = item.title {
        VStack { Spacer(); HStack { Text(t).font(.system(size: 12)).foregroundStyle(.white.opacity(0.8)).lineLimit(1); Spacer() } }
          .padding(10).allowsHitTesting(false)
      }
    }
    .task(id: "\(item.url)#\(attempt)") { await load() }
  }

  private func load() async {
    if let hit = VideoPosters.cached(item.url) { poster = hit; return }
    let loader = MediaLoader(client: client)
    if let img = await VideoPosters.poster(item, loader: loader) { poster = img; return }
    // Couldn't read it over the network: download it, then read the downloaded file.
    do {
      let file = try await loader.file(item)
      poster = await VideoPosters.poster(file: file, for: item.url)
      ready = true
    } catch is CancellationError {
    } catch { failed = true }
  }
}

/// A sound or voice: a compact player in the reply (play / pause, how far, the length), streamed.
struct AudioCard: View {
  var artifact: ArtifactRef
  var client: MercuryClient
  var openFile: () -> Void = {}
  var openElsewhere: (() -> Void)?
  @State private var playback = AudioPlayback()

  var body: some View {
    HStack(spacing: 12) {
      Button { playback.toggle { MediaLoader(client: client).asset(ReplyMedia.sliderItem(artifact, client)) } } label: {
        ZStack {
          Circle().fill(Theme.accent)
          if playback.waiting {
            TurnSpinner(color: Theme.onAccent).frame(width: 16, height: 16)
          } else {
            Image(systemName: playback.playing ? "pause.fill" : "play.fill").font(.system(size: 14))
              .foregroundStyle(Theme.onAccent).offset(x: playback.playing ? 0 : 1)
          }
        }
        .frame(width: 38, height: 38)
      }
      .buttonStyle(PressButtonStyle())
      .accessibilityLabel(playback.playing ? "Pause \(artifact.name)" : "Play \(artifact.name)")
      VStack(alignment: .leading, spacing: 4) {
        Waveform(progress: playback.fraction).frame(height: 22)
        if playback.failed {
          HStack(spacing: 8) {
            Text("Couldn't play it").font(.system(size: 12)).foregroundStyle(Theme.red)
            if let openElsewhere {
              Button("Open in another app", action: openElsewhere).font(.system(size: 12, weight: .medium)).foregroundStyle(Theme.ink2)
            }
          }
        } else {
          Button(action: openFile) {
            Text(AudioCard.caption(artifact, elapsed: playback.elapsed, duration: playback.duration, started: playback.started))
              .font(.system(size: 12).monospacedDigit()).foregroundStyle(Theme.ink4).lineLimit(1)
          }
          .buttonStyle(.plain)
          .accessibilityHint("Opens a preview")
        }
      }
      Spacer(minLength: 0)
    }
    .padding(10)
    .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14))
    .overlay(RoundedRectangle(cornerRadius: 14).stroke(Theme.line))
    .frame(maxWidth: 420)
    .onDisappear { playback.stop() }
  }

  /// "theme.mp3 · 1.4 MB" until it plays, then "0:12 / 1:30 · theme.mp3".
  static func caption(_ a: ArtifactRef, elapsed: Double, duration: Double, started: Bool) -> String {
    if started, duration > 0 { return "\(clock(elapsed)) / \(clock(duration)) · \(a.name)" }
    return a.name + (a.size.map { " · " + ByteCountFormatter.string(fromByteCount: Int64($0), countStyle: .file) } ?? "")
  }

  /// "1:05"
  static func clock(_ s: Double) -> String {
    let t = max(0, Int(s.isFinite ? s : 0))
    return "\(t / 60):" + String(format: "%02d", t % 60)
  }
}

/// The decorative bars of a sound, filled up to how far it played.
private struct Waveform: View {
  var progress: Double
  var body: some View {
    HStack(alignment: .center, spacing: 3) {
      ForEach(0..<30, id: \.self) { i in
        Capsule().fill(Double(i) / 30 < progress ? Theme.ink.opacity(0.75) : Theme.ink.opacity(0.25))
          .frame(width: 3, height: 5 + CGFloat((i * 53) % 60) / 60 * 16)
      }
    }
    .accessibilityHidden(true)
  }
}

/// Plays one sound in a reply; starting another pauses this one.
@MainActor @Observable final class AudioPlayback {
  private(set) var playing = false
  private(set) var waiting = false
  private(set) var failed = false
  private(set) var started = false
  private(set) var elapsed: Double = 0
  private(set) var duration: Double = 0
  var fraction: Double { duration > 0 ? min(1, elapsed / duration) : 0 }

  @ObservationIgnored private var player: AVPlayer?
  @ObservationIgnored private var timeToken: Any?
  @ObservationIgnored private var watchers: [NSKeyValueObservation] = []
  @ObservationIgnored private var ended: NSObjectProtocol?
  @ObservationIgnored private static weak var current: AudioPlayback?

  func toggle(_ asset: () -> AVURLAsset) {
    if playing { player?.pause(); return }
    if failed { stop(); failed = false }
    if player == nil { start(AVPlayerItem(asset: asset())) }
    if Self.current !== self { Self.current?.player?.pause() }
    Self.current = self
    started = true
    player?.play()
  }

  private func start(_ item: AVPlayerItem) {
    let p = AVPlayer(playerItem: item)
    player = p
    timeToken = p.addPeriodicTimeObserver(forInterval: CMTime(seconds: 0.25, preferredTimescale: 600), queue: .main) { [weak self] t in
      MainActor.assumeIsolated {
        guard let self else { return }
        self.elapsed = t.seconds
        let d = item.duration.seconds
        if d.isFinite, d > 0 { self.duration = d }
      }
    }
    watchers.append(p.observe(\.timeControlStatus, options: [.initial, .new]) { [weak self] p, _ in
      let status = p.timeControlStatus
      DispatchQueue.main.async {
        self?.playing = status != .paused
        self?.waiting = status == .waitingToPlayAtSpecifiedRate
      }
    })
    watchers.append(item.observe(\.status, options: [.new]) { [weak self] item, _ in
      let bad = item.status == .failed
      DispatchQueue.main.async { if bad { self?.failed = true; self?.playing = false; self?.waiting = false } }
    })
    ended = NotificationCenter.default.addObserver(forName: AVPlayerItem.didPlayToEndTimeNotification, object: item, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated {
        self?.player?.seek(to: .zero)
        self?.elapsed = 0
        self?.started = false
      }
    }
  }

  func stop() {
    player?.pause()
    if let timeToken { player?.removeTimeObserver(timeToken) }
    if let ended { NotificationCenter.default.removeObserver(ended) }
    watchers.forEach { $0.invalidate() }
    watchers = []; timeToken = nil; ended = nil; player = nil
    playing = false; waiting = false; started = false; elapsed = 0
  }
}

/// An artifact's picture (it needs the device token), at its own shape or filling its frame.
struct ArtifactImage: View {
  var client: MercuryClient
  var artifact: ArtifactRef
  var fill: Bool
  /// Just made: shown from soft to sharp after this delay once it loads.
  var reveal: Double?
  var compact = false
  var openElsewhere: (() -> Void)?
  var body: some View {
    RemoteImage(client: client, url: client.artifactFileURL(artifact.id), name: ArtifactFileName.name(artifact.name, kind: "image", mime: artifact.mime),
                fill: fill, generated: ReplyMedia.isGenerated(artifact), reveal: reveal, size: artifact.size, compact: compact, openElsewhere: openElsewhere)
  }
}

/// A picture on this Mercury, loaded with the token and cached (shared with the slider's cache).
/// Until it's in: a shimmer and spinner, or a ring with the percentage for a big file; if it
/// fails, Retry and Open in another app.
struct RemoteImage: View {
  var client: MercuryClient
  var url: URL
  var name: String?
  var fill: Bool
  /// Made by a media model: while it loads it keeps the look it had while being made.
  var generated = false
  /// Reveal it from soft to sharp (after this delay) when it arrives over the network.
  var reveal: Double?
  /// The file's size, when known (the percentage shows from 1.5 MB).
  var size: Int?
  var compact = false
  var openElsewhere: (() -> Void)?
  @State private var image: PlatformImage?
  @State private var failed = false
  @State private var fetched = false
  @State private var attempt = 0

  var body: some View {
    Group {
      if let image {
        Image(platform: image).resizable().aspectRatio(contentMode: fill ? .fill : .fit)
          .mediaReveal(id: url.absoluteString, active: fetched && reveal != nil, delay: reveal ?? 0)
      } else if fill {
        placeholder
      } else {
        placeholder.aspectRatio(1, contentMode: .fit)
      }
    }
    .task(id: "\(url)#\(attempt)") { await load() }
  }

  @ViewBuilder
  private var placeholder: some View {
    let progress = MediaDownloads.shared.progress[url]
    if generated && !failed {
      GeneratingField(kind: "image").background(Theme.ink.opacity(0.035))
        .overlay {
          if MediaLoadingView.showsRing(size: size, progress: progress), let progress {
            DownloadRing(value: progress, color: Theme.ink2, track: Theme.ink4.opacity(0.35)).frame(width: 34, height: 34)
          }
        }
    } else {
      MediaLoadingView(progress: progress, size: size, failed: failed, compact: compact,
                       retry: { failed = false; attempt += 1 }, openElsewhere: openElsewhere)
    }
  }

  private func load() async {
    if let hit = MediaImageCache.cache.object(forKey: url as NSURL) { image = hit; return }
    let item = MediaSliderItem(id: url.absoluteString, url: url, title: name, kind: .image)
    do {
      let file = try await MediaLoader(client: client).file(item)
      guard let img = PlatformImage(contentsOfFile: file.path) else { failed = true; return }
      MediaImageCache.cache.setObject(img, forKey: url as NSURL)
      fetched = true
      image = img
    } catch is CancellationError {
    } catch { failed = true }
  }
}

/// Files the person sent with a message: photos as thumbnails, documents as small tagged chips.
struct SentAttachments: View {
  var items: [SentAttachment]
  var client: MercuryClient
  var body: some View {
    HStack(spacing: 6) {
      ForEach(Array(items.enumerated()), id: \.offset) { _, a in
        if a.isImage, let path = a.url, let url = client.uploadURL(path) {
          RemoteImage(client: client, url: url, name: a.name, fill: true)
            .frame(width: 64, height: 64).clipShape(RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(Theme.line))
            .accessibilityLabel("Photo: \(a.name)")
        } else {
          FileChip(tag: Self.tag(a), name: a.name)
        }
      }
    }
  }

  static func tag(_ a: SentAttachment) -> String {
    if a.isImage { return "IMG" }
    if a.mime == "application/pdf" || a.name.lowercased().hasSuffix(".pdf") { return "PDF" }
    let n = a.name.lowercased()
    return n.hasSuffix(".md") || n.hasSuffix(".markdown") || a.mime == "text/markdown" ? "MD" : "TXT"
  }
}

/// "MD notes.md": a file in a message or the composer.
struct FileChip: View {
  var tag: String
  var name: String
  var onRemove: (() -> Void)?
  var body: some View {
    HStack(spacing: 7) {
      Text(tag).font(.system(size: 10, weight: .semibold, design: .monospaced)).foregroundStyle(tag == "PDF" ? Theme.red : Theme.ink2)
        .padding(.horizontal, 5).frame(height: 20)
        .background((tag == "PDF" ? Theme.red : Theme.ink).opacity(0.08), in: RoundedRectangle(cornerRadius: 5))
      Text(name).font(.system(size: 13)).foregroundStyle(Theme.ink).lineLimit(1).truncationMode(.middle)
      if let onRemove {
        Button(action: onRemove) { Image(systemName: "xmark").font(.system(size: 10, weight: .bold)).frame(width: 20, height: 20) }
          .buttonStyle(IconButtonStyle()).accessibilityLabel("Remove \(name)")
      }
    }
    .padding(.leading, 6).padding(.trailing, onRemove == nil ? 10 : 4).frame(height: 32)
    .frame(maxWidth: 180, alignment: .leading)
    .background(Theme.surface2, in: RoundedRectangle(cornerRadius: 9))
    .accessibilityElement(children: .combine)
  }
}

extension View {
  /// The full-screen slider: a cover on the phone, a sheet where covers don't exist.
  @ViewBuilder
  func mediaSlider<Item: Identifiable, Content: View>(item: Binding<Item?>, @ViewBuilder content: @escaping (Item) -> Content) -> some View {
    #if os(iOS)
    fullScreenCover(item: item, content: content)
    #else
    sheet(item: item, content: content)
    #endif
  }
}
