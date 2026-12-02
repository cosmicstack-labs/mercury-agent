import Testing
import Foundation
@testable import MercuryCore

/// A file of `DownloadStub.bytes` bytes, sent in four parts with a Content-Length (or a 404).
final class DownloadStub: URLProtocol {
  nonisolated(unsafe) static var bytes = 400_000
  nonisolated(unsafe) static var status = 200
  nonisolated(unsafe) static var lastAuth: String?
  override class func canInit(with request: URLRequest) -> Bool { true }
  override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
  override func startLoading() {
    Self.lastAuth = request.value(forHTTPHeaderField: "Authorization")
    let body = Data(repeating: 7, count: Self.status == 200 ? Self.bytes : 10)
    let res = HTTPURLResponse(url: request.url!, statusCode: Self.status, httpVersion: nil,
                              headerFields: ["Content-Length": String(body.count), "Content-Type": "application/octet-stream"])!
    client?.urlProtocol(self, didReceive: res, cacheStoragePolicy: .notAllowed)
    let part = max(1, body.count / 4)
    var at = 0
    while at < body.count {
      client?.urlProtocol(self, didLoad: body.subdata(in: at..<min(at + part, body.count)))
      at += part
    }
    client?.urlProtocolDidFinishLoading(self)
  }
  override func stopLoading() {}
}

/// How far downloads got, the names files are saved under, and cleaning the cache.
@Suite(.serialized)
struct DownloadsTests {
  @Test func progressIsReceivedOverExpected() {
    #expect(DownloadProgress.fraction(received: 50, expected: 200) == 0.25)
    #expect(DownloadProgress.fraction(received: 300, expected: 200) == 1)
    // No Content-Length: unknown, so a spinner, not a ring.
    #expect(DownloadProgress.fraction(received: 50, expected: -1) == nil)
    #expect(DownloadProgress.fraction(received: 50, expected: 0) == nil)
    #expect(DownloadProgress.percent(0.426) == 42)
    #expect(DownloadProgress.percent(1.2) == 100)
    #expect(DownloadProgress.percent(-1) == 0)
  }

  @Test func percentShowsFromOnePointFiveMegabytes() {
    #expect(!DownloadProgress.showsPercent(size: nil))
    #expect(!DownloadProgress.showsPercent(size: 1_500_000))
    #expect(DownloadProgress.showsPercent(size: 1_572_864))
    #expect(DownloadProgress.showsPercent(size: 8_000_000))
  }

  @Test func onlyWholePercentStepsAreReported() {
    #expect(DownloadProgress.worthReporting(0.001, after: nil))
    #expect(!DownloadProgress.worthReporting(0.0105, after: 0.01))
    #expect(DownloadProgress.worthReporting(0.02, after: 0.0199))
    #expect(DownloadProgress.worthReporting(1, after: 0.999))
  }

  @Test func savedNamesKeepAnExtension() {
    #expect(ArtifactFileName.name("report.pdf", kind: "pdf", mime: "application/pdf") == "report.pdf")
    #expect(ArtifactFileName.name("report", kind: "pdf", mime: "application/pdf") == "report.pdf")
    #expect(ArtifactFileName.name("Q3 numbers", kind: "document", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") == "Q3 numbers.xlsx")
    #expect(ArtifactFileName.name("fox", kind: "video", mime: nil) == "fox.mp4")
    #expect(ArtifactFileName.name("a/b:c.txt", kind: nil, mime: nil) == "a-b-c.txt")
    #expect(ArtifactFileName.name("  ", kind: nil, mime: nil) == "file")
  }

  @Test func downloadsReportProgressAndKeepTheName() async throws {
    DownloadStub.bytes = 400_000; DownloadStub.status = 200
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [DownloadStub.self]
    let client = MercuryClient(baseURL: URL(string: "http://mercury.test")!, token: "tok", session: URLSession(configuration: config))
    let id = "dl-\(UUID().uuidString)"
    final class Box: @unchecked Sendable { var seen: [Double] = []; let lock = NSLock() }
    let box = Box()
    let url = try await client.download(id, name: "notes.pdf") { f in box.lock.lock(); box.seen.append(f); box.lock.unlock() }
    defer { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
    #expect(url.lastPathComponent == "notes.pdf")
    #expect((try? Data(contentsOf: url).count) == 400_000)
    #expect(DownloadStub.lastAuth == "Bearer tok")
    #expect(box.seen.last == 1)
    #expect(box.seen == box.seen.sorted())
    // A second ask is the file on the phone: no download.
    DownloadStub.lastAuth = nil
    _ = try await client.download(id, name: "notes.pdf")
    #expect(DownloadStub.lastAuth == nil)
  }

  @Test func aFailedDownloadThrowsAndLeavesNothing() async {
    DownloadStub.status = 404
    defer { DownloadStub.status = 200 }
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [DownloadStub.self]
    let client = MercuryClient(baseURL: URL(string: "http://mercury.test")!, token: "tok", session: URLSession(configuration: config))
    let url = URL(string: "http://mercury.test/api/artifacts/missing-\(UUID().uuidString)/file")!
    await #expect(throws: (any Error).self) { try await client.cachedFile(url, name: "x.png") }
    #expect(!FileManager.default.fileExists(atPath: client.cachedFileLocation(url, name: "x.png").path))
  }

  @Test func pruneRemovesOldFilesThenTheOldestPastTheLimit() throws {
    let root = FileManager.default.temporaryDirectory.appending(path: "prune-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: root) }
    let now = Date()
    func file(_ name: String, age: TimeInterval, bytes: Int) throws -> URL {
      let dir = root.appending(path: name + "-dir")
      try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
      let url = dir.appending(path: name)
      try Data(repeating: 1, count: bytes).write(to: url)
      try FileManager.default.setAttributes([.modificationDate: now.addingTimeInterval(-age)], ofItemAtPath: url.path)
      return url
    }
    let old = try file("old.png", age: 10 * 86_400, bytes: 10)
    let older = try file("older.mp4", age: 3 * 86_400, bytes: 200_000)
    let newer = try file("newer.pdf", age: 60, bytes: 200_000)
    let removed = DownloadCache.prune([root], maxAge: 7 * 86_400, maxBytes: 300_000, now: now)
    #expect(removed == 2)
    #expect(!FileManager.default.fileExists(atPath: old.path))
    #expect(!FileManager.default.fileExists(atPath: older.path))
    #expect(FileManager.default.fileExists(atPath: newer.path))
    // Its emptied folder went too.
    #expect(!FileManager.default.fileExists(atPath: old.deletingLastPathComponent().path))
  }
}
