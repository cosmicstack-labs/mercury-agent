import Foundation
import Observation
import Security
import WatchConnectivity

/// A question Mercury is waiting on, in any chat.
struct WatchPrompt: Identifiable, Equatable {
  let id: String
  let text: String
  let options: [String]
  let sessionId: String?
  let chat: String?
}

/// A chat Mercury is working on now.
struct WatchRun: Identifiable, Equatable {
  let id: String
  let activity: String
  let startedAt: Date
  let steps: Int
}

/// The last task that changed files and can still be undone (ADR-054).
struct WatchUndo: Identifiable, Equatable {
  let id: String
  let title: String
  let summary: String
}

/// The watch's Mercury: the phone hands over its address and device token (WatchBridge on the
/// phone); the watch then talks to Mercury itself, over the phone's connection or Wi-Fi.
@MainActor @Observable
final class WatchModel: NSObject, WCSessionDelegate {
  var name: String?
  var prompts: [WatchPrompt] = []
  var running: [WatchRun] = []
  var undo: WatchUndo?
  var undoPlan: String?
  var undoResult: String?
  var error: String?
  var loading = false

  private var baseURL: URL?
  private var token: String?

  var paired: Bool { baseURL != nil && token != nil }

  override init() {
    super.init()
    if let url = UserDefaults.standard.string(forKey: "baseURL") { baseURL = URL(string: url) }
    name = UserDefaults.standard.string(forKey: "name")
    token = Self.keychainGet()
    if WCSession.isSupported() {
      WCSession.default.delegate = self
      WCSession.default.activate()
    }
  }

  // MARK: The phone's Mercury

  private func adopt(_ context: [String: Any]) {
    guard let url = (context["baseURL"] as? String).flatMap(URL.init(string:)), let t = context["token"] as? String, !t.isEmpty else { return }
    baseURL = url
    token = t
    name = context["name"] as? String
    UserDefaults.standard.set(url.absoluteString, forKey: "baseURL")
    UserDefaults.standard.set(name, forKey: "name")
    Self.keychainSet(t)
    Task { await refresh() }
  }

  /// Ask the phone for its Mercury (when the watch has none yet).
  func askPhone() {
    guard WCSession.default.activationState == .activated, WCSession.default.isReachable else {
      error = "Open Mercury on your iPhone once, so the watch can connect."
      return
    }
    WCSession.default.sendMessage(["want": "mercury"], replyHandler: { reply in
      Task { @MainActor in self.adopt(reply) }
    }, errorHandler: { err in
      Task { @MainActor in self.error = err.localizedDescription }
    })
  }

  nonisolated func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
    let context = session.receivedApplicationContext
    Task { @MainActor in
      if !context.isEmpty { self.adopt(context) } else if !self.paired { self.askPhone() }
    }
  }

  nonisolated func session(_ session: WCSession, didReceiveApplicationContext context: [String: Any]) {
    Task { @MainActor in self.adopt(context) }
  }

  // MARK: Mercury's API

  private func call(_ method: String, _ path: String, body: [String: Any]? = nil) async throws -> [String: Any] {
    guard let baseURL, let token else { throw WatchError.notPaired }
    guard let url = URL(string: baseURL.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + path) else { throw WatchError.notPaired }
    var r = URLRequest(url: url, timeoutInterval: 20)
    r.httpMethod = method
    r.setValue("application/json", forHTTPHeaderField: "Accept")
    r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    if let body {
      r.setValue("application/json", forHTTPHeaderField: "Content-Type")
      r.httpBody = try JSONSerialization.data(withJSONObject: body)
    }
    let (data, res) = try await URLSession.shared.data(for: r)
    let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
    let code = (res as? HTTPURLResponse)?.statusCode ?? 0
    if code == 401 { throw WatchError.unauthorized }
    guard (200..<300).contains(code) else { throw WatchError.server(json["error"] as? String ?? "Mercury answered \(code).") }
    return json
  }

  /// Everything the watch shows, at once.
  func refresh() async {
    guard paired else { return }
    loading = true
    defer { loading = false }
    do {
      async let p = call("GET", "/api/chat/pending?all=1")
      async let r = call("GET", "/api/chat/running")
      async let u = call("GET", "/api/undo/tasks")
      let (pj, rj) = try await (p, r)
      prompts = (pj["prompts"] as? [[String: Any]] ?? []).compactMap { e in
        guard let id = e["id"] as? String else { return nil }
        let text = (e["prompt"] ?? e["question"]) as? String ?? "Mercury needs you"
        let options = (e["options"] as? [String]) ?? ((e["options"] as? [[String: Any]])?.compactMap { $0["value"] as? String }) ?? ["yes", "no"]
        return WatchPrompt(id: id, text: text, options: options, sessionId: e["sessionId"] as? String, chat: e["chatTitle"] as? String)
      }
      running = (rj["running"] as? [[String: Any]] ?? []).map { e in
        WatchRun(id: (e["sessionId"] ?? e["channelId"]) as? String ?? UUID().uuidString, activity: e["activity"] as? String ?? "Working",
                 startedAt: Date(timeIntervalSince1970: ((e["startedAt"] as? Double) ?? 0) / 1000), steps: e["steps"] as? Int ?? 0)
      }
      // An older Mercury has no undo: the watch just doesn't offer it.
      if let uj = try? await u, let last = (uj["tasks"] as? [[String: Any]])?.first(where: { ($0["undoneAt"] as? String) == nil }),
         let id = last["id"] as? String {
        undo = WatchUndo(id: id, title: last["title"] as? String ?? "", summary: last["summary"] as? String ?? "files changed")
      } else {
        undo = nil
      }
      error = nil
    } catch {
      self.error = (error as? WatchError)?.message ?? error.localizedDescription
    }
  }

  func answer(_ prompt: WatchPrompt, _ action: String) async {
    do {
      _ = try await call("POST", "/api/chat/permission/\(prompt.id)", body: ["action": action, "targetId": prompt.sessionId ?? ""])
      prompts.removeAll { $0.id == prompt.id }
    } catch {
      self.error = (error as? WatchError)?.message ?? error.localizedDescription
    }
  }

  func askUndo() async {
    guard let undo else { return }
    do { undoPlan = try await call("GET", "/api/undo/tasks/\(undo.id)")["text"] as? String ?? "" } catch {
      self.error = (error as? WatchError)?.message ?? error.localizedDescription
    }
  }

  func confirmUndo() async {
    guard let undo else { return }
    undoPlan = nil
    do {
      undoResult = try await call("POST", "/api/undo/tasks/\(undo.id)", body: [:])["text"] as? String ?? "Undone."
      self.undo = nil
    } catch {
      self.error = (error as? WatchError)?.message ?? error.localizedDescription
    }
  }

  // MARK: Keychain (the device token)

  private static let account = "mercury-token"

  private static func keychainSet(_ value: String) {
    let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrAccount as String: account]
    SecItemDelete(base as CFDictionary)
    var add = base
    add[kSecValueData as String] = Data(value.utf8)
    add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    SecItemAdd(add as CFDictionary, nil)
  }

  private static func keychainGet() -> String? {
    let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrAccount as String: account,
                            kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
    var out: AnyObject?
    guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
    return String(data: d, encoding: .utf8)
  }
}

enum WatchError: Error {
  case notPaired, unauthorized, server(String)
  var message: String {
    switch self {
    case .notPaired: "Open Mercury on your iPhone once, so the watch can connect."
    case .unauthorized: "This iPhone's pairing was removed. Pair the iPhone again."
    case .server(let m): m
    }
  }
}
