import Foundation
import UniformTypeIdentifiers

/// How far a download got, for the loaders on media tiles and file cards (Mercury Desktop's
/// artifactProgress): bytes received against Content-Length.
public enum DownloadProgress {
  /// Files at least this big show a ring with the percentage; smaller ones just a spinner.
  public static let percentFrom = 1_572_864 // 1.5 MB

  /// 0…1, or nil when the size isn't known (no Content-Length): show a spinner then.
  public static func fraction(received: Int64, expected: Int64) -> Double? {
    guard expected > 0 else { return nil }
    return min(1, max(0, Double(received) / Double(expected)))
  }

  /// Whole percent, 0…100.
  public static func percent(_ fraction: Double) -> Int {
    Int((min(1, max(0, fraction)) * 100).rounded(.down))
  }

  /// Whether a file of `size` bytes is big enough to show the percentage.
  public static func showsPercent(size: Int?) -> Bool {
    (size ?? 0) >= percentFrom
  }

  /// Whether a new fraction is worth telling the screen about: a whole percent more, or done.
  /// Keeps a fast download from redrawing the tile thousands of times.
  public static func worthReporting(_ new: Double, after old: Double?) -> Bool {
    guard let old else { return true }
    return new >= 1 || percent(new) > percent(old)
  }
}

/// The name a downloaded file is saved under: its real name, with an extension when it has none
/// (Quick Look and other apps go by the extension).
public enum ArtifactFileName {
  public static func name(_ name: String, kind: String?, mime: String?) -> String {
    var clean = name.replacingOccurrences(of: "/", with: "-").replacingOccurrences(of: ":", with: "-")
      .trimmingCharacters(in: .whitespacesAndNewlines)
    if clean.isEmpty || clean == "." || clean == ".." { clean = "file" }
    if !(clean as NSString).pathExtension.isEmpty { return clean }
    if let mime, let ext = UTType(mimeType: mime)?.preferredFilenameExtension { return clean + "." + ext }
    switch kind ?? "" {
    case "image": return clean + ".png"
    case "video": return clean + ".mp4"
    case "audio": return clean + ".mp3"
    case "pdf": return clean + ".pdf"
    case "html": return clean + ".html"
    default: return clean
    }
  }
}

/// Downloaded media and files live under Caches (the system may clear it any time). They are
/// pruned at launch so a phone that opens many files doesn't keep them forever.
public enum DownloadCache {
  /// The folders downloads go to: slider/tile media and opened files.
  public static var folders: [URL] {
    let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
    return [caches.appending(path: "media"), caches.appending(path: "artifacts")]
  }

  /// Removes downloads older than `maxAge`, then the oldest until what's left fits in `maxBytes`.
  /// Returns how many files went.
  @discardableResult
  public static func prune(_ roots: [URL] = folders, maxAge: TimeInterval = 7 * 86_400, maxBytes: Int64 = 500_000_000, now: Date = .now) -> Int {
    let fm = FileManager.default
    let keys: Set<URLResourceKey> = [.isRegularFileKey, .contentModificationDateKey, .totalFileAllocatedSizeKey, .fileSizeKey]
    var files: [(url: URL, date: Date, size: Int64)] = []
    for root in roots {
      guard let walk = fm.enumerator(at: root, includingPropertiesForKeys: Array(keys)) else { continue }
      for case let url as URL in walk {
        guard let v = try? url.resourceValues(forKeys: keys), v.isRegularFile == true else { continue }
        files.append((url, v.contentModificationDate ?? .distantPast, Int64(v.totalFileAllocatedSize ?? v.fileSize ?? 0)))
      }
    }
    var removed = 0
    var kept: [(url: URL, date: Date, size: Int64)] = []
    for f in files {
      if now.timeIntervalSince(f.date) > maxAge, (try? fm.removeItem(at: f.url)) != nil { removed += 1 } else { kept.append(f) }
    }
    var total = kept.reduce(Int64(0)) { $0 + $1.size }
    for f in kept.sorted(by: { $0.date < $1.date }) where total > maxBytes {
      if (try? fm.removeItem(at: f.url)) != nil { removed += 1; total -= f.size }
    }
    // Empty per-file folders go too.
    for root in roots {
      for dir in (try? fm.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)) ?? [] {
        if (try? fm.contentsOfDirectory(atPath: dir.path))?.isEmpty == true { try? fm.removeItem(at: dir) }
      }
    }
    return removed
  }
}

/// One download that reports progress as bytes arrive (URLSessionDownloadDelegate), on its own
/// session built from the client's configuration, so test stubs and timeouts still apply.
final class ProgressDownload: NSObject, URLSessionDownloadDelegate, @unchecked Sendable {
  private let report: (@Sendable (Double) -> Void)?
  private var continuation: CheckedContinuation<URL, Error>?
  private var staged: Result<URL, Error>?
  private var last: Double?
  private let lock = NSLock()

  private init(report: (@Sendable (Double) -> Void)?) { self.report = report }

  /// Downloads `request` to a temporary file the caller then moves. Throws on a non-200 answer.
  static func run(_ request: URLRequest, configuration: URLSessionConfiguration, progress: (@Sendable (Double) -> Void)?) async throws -> URL {
    let d = ProgressDownload(report: progress)
    let session = URLSession(configuration: configuration, delegate: d, delegateQueue: nil)
    defer { session.finishTasksAndInvalidate() }
    let task = session.downloadTask(with: request)
    return try await withTaskCancellationHandler {
      try await withCheckedThrowingContinuation { (c: CheckedContinuation<URL, Error>) in
        d.lock.lock(); d.continuation = c; d.lock.unlock()
        task.resume()
      }
    } onCancel: { task.cancel() }
  }

  func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64, totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
    guard let report, let f = DownloadProgress.fraction(received: totalBytesWritten, expected: totalBytesExpectedToWrite) else { return }
    lock.lock()
    let tell = DownloadProgress.worthReporting(f, after: last)
    if tell { last = f }
    lock.unlock()
    if tell { report(f) }
  }

  func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
    // The system deletes `location` when this returns: move it somewhere of ours first.
    let status = (downloadTask.response as? HTTPURLResponse)?.statusCode ?? 200
    let result: Result<URL, Error>
    if status != 200 {
      result = .failure(MercuryError.server(status, "Couldn't download it."))
    } else {
      let dest = FileManager.default.temporaryDirectory.appending(path: "dl-\(UUID().uuidString)")
      do { try FileManager.default.moveItem(at: location, to: dest); result = .success(dest) }
      catch { result = .failure(error) }
    }
    lock.lock(); staged = result; lock.unlock()
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    lock.lock()
    let c = continuation
    continuation = nil
    let result = error.map { .failure($0) } ?? staged ?? .failure(MercuryError.server(0, "Couldn't download it."))
    lock.unlock()
    if case .success = result { report?(1) }
    c?.resume(with: result)
  }
}

extension MercuryClient {
  /// Downloads `request` and moves the file to `dest`, reporting progress (0…1) as it goes.
  func downloadFile(_ request: URLRequest, to dest: URL, progress: (@Sendable (Double) -> Void)?) async throws -> URL {
    let tmp = try await ProgressDownload.run(request, configuration: session.configuration, progress: progress)
    let fm = FileManager.default
    try fm.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
    try? fm.removeItem(at: dest)
    do { try fm.moveItem(at: tmp, to: dest) } catch { try? fm.removeItem(at: tmp); throw error }
    return dest
  }
}
