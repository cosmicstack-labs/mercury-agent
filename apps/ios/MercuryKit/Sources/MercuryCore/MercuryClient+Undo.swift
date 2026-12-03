import Foundation

/// A finished task that changed files, which the owner can undo (ADR-054, feature "undo.tasks").
public struct UndoOffer: Equatable, Sendable, Identifiable {
  public let id: String
  public let title: String
  /// "3 files changed, 1 created".
  public let summary: String
  public let undone: Bool

  public init(id: String, title: String, summary: String, undone: Bool = false) {
    self.id = id; self.title = title; self.summary = summary; self.undone = undone
  }

  public init?(_ j: [String: Any]) {
    guard let id = j["id"] as? String else { return nil }
    self.init(id: id, title: j["title"] as? String ?? "", summary: j["summary"] as? String ?? "files changed",
              undone: (j["undoneAt"] as? String).map { !$0.isEmpty } ?? false)
  }
}

extension MercuryClient {
  /// GET /api/undo/tasks?channelId=: this chat's tasks that changed files, newest first. Empty on an older runtime.
  public func undoTasks(threadId: String) async -> [UndoOffer] {
    guard let j = try? await json(request("GET", "/api/undo/tasks?channelId=\(Self.q(threadId))")) else { return [] }
    return (j["tasks"] as? [[String: Any]] ?? []).compactMap(UndoOffer.init)
  }

  /// GET /api/undo/tasks/:id: what undoing it would do, in words.
  public func undoPlan(_ id: String) async throws -> String {
    try await json(request("GET", "/api/undo/tasks/\(Self.q(id))"))["text"] as? String ?? ""
  }

  /// POST /api/undo/tasks/:id: undo it. Returns what was done, in words.
  public func undoTask(_ id: String) async throws -> String {
    try await json(request("POST", "/api/undo/tasks/\(Self.q(id))", body: [:], timeout: 60))["text"] as? String ?? ""
  }
}
