import SwiftUI
import AVFoundation
import MercuryCore

// Loading media in a reply and the slider (Mercury Desktop's useArtifactBlob + the tile loaders):
// one shared download per file, how far it got, and what a tile shows until it's in.

/// Downloads in flight, shared by the tiles and the slider so a file is fetched once, with how
/// far each got (0…1) while it downloads.
@MainActor @Observable final class MediaDownloads {
  static let shared = MediaDownloads()
  private(set) var progress: [URL: Double] = [:]
  @ObservationIgnored private var running: [URL: Task<URL, Error>] = [:]

  /// The file at `url`, downloaded once (later calls wait for the same download).
  func file(_ url: URL, name: String?, client: MercuryClient) async throws -> URL {
    if url.isFileURL { return url }
    if let t = running[url] { return try await t.value }
    let t = Task<URL, Error> {
      try await client.cachedFile(url, name: name) { f in
        Task { @MainActor in
          let me = MediaDownloads.shared
          if me.running[url] != nil, f < 1 { me.progress[url] = f }
        }
      }
    }
    running[url] = t
    defer { running[url] = nil; progress[url] = nil }
    return try await t.value
  }

  /// Already on the phone: no loader needed.
  func isCached(_ url: URL, name: String?, client: MercuryClient) -> Bool {
    url.isFileURL || FileManager.default.fileExists(atPath: client.cachedFileLocation(url, name: name).path)
  }
}

/// What a tile shows until its file is in: a shimmer with a spinner, a ring with the percentage
/// for a big file, or the failure with Retry and Open in another app.
struct MediaLoadingView: View {
  var progress: Double?
  /// The file's size in bytes, when known: the percentage shows from 1.5 MB.
  var size: Int?
  var failed = false
  /// A small tile: no words, just icons.
  var compact = false
  /// On the slider's black background.
  var dark = false
  /// "picture" or "video", for "Couldn't load the picture".
  var what = "picture"
  var retry: (() -> Void)?
  var openElsewhere: (() -> Void)?

  private var ink: Color { dark ? .white.opacity(0.75) : Theme.ink3 }

  var body: some View {
    ZStack {
      if failed {
        (dark ? Color.white.opacity(0.06) : Theme.surface2)
        failure
      } else {
        Shimmer(dark: dark)
        if MediaLoadingView.showsRing(size: size, progress: progress), let progress {
          VStack(spacing: 6) {
            DownloadRing(value: progress, color: dark ? .white : Theme.ink2, track: dark ? .white.opacity(0.2) : Theme.ink4.opacity(0.35))
              .frame(width: compact ? 30 : 40, height: compact ? 30 : 40)
            if !compact {
              Text(MediaLoadingView.label(progress: progress, size: size))
                .font(.system(size: 11, design: .monospaced)).foregroundStyle(ink)
            }
          }
        } else {
          TurnSpinner(color: ink).frame(width: 20, height: 20)
        }
      }
    }
    .accessibilityElement(children: failed ? .contain : .ignore)
    .accessibilityLabel(failed ? "" : progress.map { "Loading, \(DownloadProgress.percent($0)) percent" } ?? "Loading")
  }

  private var failure: some View {
    VStack(spacing: 8) {
      Image(systemName: "exclamationmark.triangle").font(.system(size: compact ? 16 : 20, weight: .regular)).foregroundStyle(ink)
      if !compact {
        Text("Couldn't load the \(what)").font(.system(size: 12)).foregroundStyle(ink).multilineTextAlignment(.center)
      }
      HStack(spacing: 6) {
        if let retry { pill("Retry", icon: "arrow.clockwise", action: retry) }
        if let openElsewhere { pill(compact ? nil : "Open", icon: "arrow.up.forward.app", label: "Open in another app", action: openElsewhere) }
      }
    }
    .padding(8)
  }

  private func pill(_ title: String?, icon: String, label: String? = nil, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      HStack(spacing: 4) {
        Image(systemName: icon).font(.system(size: 11, weight: .semibold))
        if let title { Text(title).font(.system(size: 12, weight: .medium)) }
      }
      .foregroundStyle(dark ? .white : Theme.ink2)
      .padding(.horizontal, title == nil ? 7 : 9).frame(height: 26)
      .background(dark ? Color.white.opacity(0.14) : Theme.surface, in: Capsule())
      .overlay(Capsule().stroke(dark ? Color.white.opacity(0.12) : Theme.line))
    }
    .buttonStyle(.plain)
    .accessibilityLabel(label ?? title ?? "")
  }

  /// The ring shows once the size is known to be big (or unknown, but the download says how far).
  static func showsRing(size: Int?, progress: Double?) -> Bool {
    progress != nil && (size == nil || DownloadProgress.showsPercent(size: size))
  }

  /// "42% · 3.1 MB"
  static func label(progress: Double, size: Int?) -> String {
    "\(DownloadProgress.percent(progress))%" + (size.map { " · " + ByteCountFormatter.string(fromByteCount: Int64($0), countStyle: .file) } ?? "")
  }
}

/// How far a download got, as a ring filling clockwise from the top.
struct DownloadRing: View {
  var value: Double
  var color: Color
  var track: Color
  var body: some View {
    ZStack {
      Circle().stroke(track, lineWidth: 3)
      Circle().trim(from: 0, to: max(0.02, min(1, value)))
        .stroke(color, style: StrokeStyle(lineWidth: 3, lineCap: .round))
        .rotationEffect(.degrees(-90))
        .animation(.easeOut(duration: 0.2), value: value)
    }
    .padding(1.5)
    .accessibilityHidden(true)
  }
}

/// A soft light crossing a waiting tile (Desktop's .media-sweep); still under Reduce Motion.
struct Shimmer: View {
  var dark = false
  @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
  @Environment(\.stillMedia) private var stillMedia
  private var still: Bool { systemReduceMotion || stillMedia }

  var body: some View {
    let base = dark ? Color.white.opacity(0.06) : Theme.surface2
    let light = dark ? Color.white.opacity(0.10) : Theme.ink.opacity(0.05)
    TimelineView(.animation(minimumInterval: 1 / 30, paused: still)) { ctx in
      let t = still ? 0.5 : ctx.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 1.6) / 1.6
      GeometryReader { g in
        base.overlay {
          LinearGradient(colors: [.clear, light, .clear], startPoint: .leading, endPoint: .trailing)
            .frame(width: g.size.width * 0.6, height: g.size.height * 1.6)
            .rotationEffect(.degrees(12))
            .offset(x: (t * 1.8 - 0.9) * g.size.width)
        }
        .clipped()
      }
    }
    .accessibilityHidden(true)
  }
}

/// The play button over a video's first frame.
struct PlayBadge: View {
  var big = false
  var body: some View {
    Image(systemName: "play.fill").font(.system(size: big ? 22 : 14)).foregroundStyle(.white)
      .offset(x: big ? 2 : 1)
      .frame(width: big ? 56 : 36, height: big ? 56 : 36)
      .background(.black.opacity(0.55), in: Circle())
      .shadow(color: .black.opacity(0.3), radius: 8, y: 2)
      .accessibilityHidden(true)
  }
}

// MARK: - Video first frames

/// Videos' first frames, read over the network (the server answers Range requests, so only the
/// start of the file is fetched) or from the downloaded file.
@MainActor enum VideoPosters {
  static func key(_ url: URL) -> NSURL { NSURL(string: url.absoluteString + "#poster") ?? url as NSURL }

  static func cached(_ url: URL) -> PlatformImage? { MediaImageCache.cache.object(forKey: key(url)) }

  /// The first frame of `item`: from the downloaded file if it's on the phone, else streamed.
  static func poster(_ item: MediaSliderItem, loader: MediaLoader) async -> PlatformImage? {
    if let hit = cached(item.url) { return hit }
    let local = loader.localFile(item)
    let asset = local.map { AVURLAsset(url: $0) } ?? loader.asset(item)
    guard let img = await frame(asset) else { return nil }
    MediaImageCache.cache.setObject(img, forKey: key(item.url))
    return img
  }

  /// The first frame of a downloaded file.
  static func poster(file: URL, for url: URL) async -> PlatformImage? {
    guard let img = await frame(AVURLAsset(url: file)) else { return nil }
    MediaImageCache.cache.setObject(img, forKey: key(url))
    return img
  }

  nonisolated static func frame(_ asset: AVAsset) async -> PlatformImage? {
    let g = AVAssetImageGenerator(asset: asset)
    g.appliesPreferredTrackTransform = true
    g.maximumSize = CGSize(width: 900, height: 900)
    g.requestedTimeToleranceBefore = .zero
    g.requestedTimeToleranceAfter = CMTime(seconds: 1, preferredTimescale: 600)
    guard let r = try? await g.image(at: CMTime(seconds: 0.1, preferredTimescale: 600)) else { return nil }
    let cg = r.image
    #if canImport(UIKit)
    return UIImage(cgImage: cg)
    #else
    return NSImage(cgImage: cg, size: CGSize(width: cg.width, height: cg.height))
    #endif
  }
}
