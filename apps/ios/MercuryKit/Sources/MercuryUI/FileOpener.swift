import SwiftUI
import QuickLook
import MercuryCore

/// Opens a file Mercury made, natively: downloads it under its real name (with progress), then
/// previews it in Quick Look (PDF, Office, pictures, video, sound, text, web pages). When Quick
/// Look can't show it, or the download fails, it offers Open in another app (the share sheet, so
/// the phone's own apps can take it). Hosted once per screen with `.fileOpener(_:)`; views under
/// it find it in the environment.
@MainActor @Observable final class FileOpener {
  /// A file to open: an artifact's id, name and type.
  struct File: Equatable, Sendable {
    var id: String
    var name: String
    var kind: String?
    var mime: String?
    /// The name it's saved under, with an extension Quick Look and other apps understand.
    var savedName: String { ArtifactFileName.name(name, kind: kind, mime: mime) }
  }

  /// What went wrong, as a dialog with the ways forward.
  struct Problem: Identifiable {
    let id = UUID()
    let file: File
    /// The downloaded file, when it is on the phone (only the preview failed).
    let local: URL?
    let title: String
    let message: String
  }

  var preview: URL?
  var sharing: SharedFile?
  var problem: Problem?
  /// The file downloading now, and how far it got.
  private(set) var opening: String?
  private(set) var progress: Double?

  /// Previews it in Quick Look; offers another app when it can't.
  func open(_ file: File, client: MercuryClient) {
    guard opening == nil else { return }
    Task { await run(file, client: client, elsewhere: false) }
  }

  /// Straight to the share sheet, so another app can open it.
  func openElsewhere(_ file: File, client: MercuryClient) {
    guard opening == nil else { return }
    Task { await run(file, client: client, elsewhere: true) }
  }

  /// From a problem dialog: the share sheet with the file, downloading it again if needed.
  func openElsewhere(_ problem: Problem, client: MercuryClient) {
    if let local = problem.local { sharing = SharedFile(url: local) } else { openElsewhere(problem.file, client: client) }
  }

  private func run(_ file: File, client: MercuryClient, elsewhere: Bool) async {
    opening = file.id
    progress = nil
    defer { opening = nil; progress = nil }
    let id = file.id
    do {
      let url = try await client.download(file.id, name: file.savedName) { f in
        Task { @MainActor [weak self] in if self?.opening == id { self?.progress = f } }
      }
      if elsewhere { sharing = SharedFile(url: url) }
      else if Self.canPreview(url) { preview = url }
      else { problem = Problem(file: file, local: url, title: "No preview for \(file.name)", message: "Open it in another app on this phone.") }
    } catch is CancellationError {
    } catch {
      problem = Problem(file: file, local: nil, title: "Couldn't download \(file.name)", message: error.localizedDescription)
    }
  }

  /// Whether Quick Look can show the file (by its type).
  static func canPreview(_ url: URL) -> Bool {
    #if canImport(UIKit)
    QLPreviewController.canPreview(url as NSURL)
    #else
    true
    #endif
  }
}

extension FileOpener.File {
  init(_ a: ArtifactRef) { self.init(id: a.id, name: a.name, kind: a.kind, mime: a.mime) }
  init(_ a: ArtifactItem) { self.init(id: a.id, name: a.name, kind: a.kind, mime: a.mime) }
}

private struct FileOpenerKey: EnvironmentKey { static let defaultValue: FileOpener? = nil }
extension EnvironmentValues {
  var fileOpener: FileOpener? {
    get { self[FileOpenerKey.self] }
    set { self[FileOpenerKey.self] = newValue }
  }
}

extension View {
  /// Hosts `opener`: Quick Look, the share sheet and its dialogs, for the views under it.
  func fileOpener(_ opener: FileOpener, client: MercuryClient) -> some View {
    modifier(FileOpenerHost(opener: opener, client: client))
  }
}

private struct FileOpenerHost: ViewModifier {
  @Bindable var opener: FileOpener
  var client: MercuryClient

  func body(content: Content) -> some View {
    content
      .environment(\.fileOpener, opener)
      .quickLookPreview($opener.preview)
      #if canImport(UIKit)
      .sheet(item: $opener.sharing) { f in ShareSheet(url: f.url).presentationDetents([.medium, .large]) }
      #endif
      .confirmationDialog(opener.problem?.title ?? "", isPresented: Binding(get: { opener.problem != nil }, set: { if !$0 { opener.problem = nil } }),
                          titleVisibility: .visible, presenting: opener.problem) { p in
        Button("Open in another app") { opener.openElsewhere(p, client: client) }
        if p.local == nil { Button("Retry") { opener.open(p.file, client: client) } }
        Button("Cancel", role: .cancel) {}
      } message: { p in
        Text(p.message)
      }
  }
}
