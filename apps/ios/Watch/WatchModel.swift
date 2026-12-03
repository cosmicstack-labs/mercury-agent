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

/// A recent chat: its title and the last thing said.
struct WatchThread: Identifiable, Equatable {
  let id: String
  let title: String
  let preview: String
  let fromMercury: Bool
  let updatedAt: Date
}

/// One of your Mercurys (the iPhone's list).
struct WatchConnection: Identifiable, Equatable, Codable {
  let id: String
  let name: String
  let baseURL: String
}

/// One line of a chat, as the watch shows it.
struct WatchLine: Identifiable, Equatable {
  let id: String
  let mine: Bool
  let text: String
}

/// The watch's Mercury. The first time, the iPhone hands over its address and device token
/// (WatchBridge on the phone; asking wakes the iPhone app in the background, nobody has to open
/// it). From then on the watch talks to Mercury itself, kept in its own Keychain.
@MainActor @Observable
final class WatchModel: NSObject, WCSessionDelegate {
  var name: String?
  /// Every Mercury the iPhone is paired with, and the one in use (the same as the iPhone's).
  var connections: [WatchConnection] = []
  var activeId: String?
  var prompts: [WatchPrompt] = []
  var threads: [WatchThread] = []
  var error: String?
  /// Waiting for the iPhone's first handover.
  var connecting = false

  private(set) var baseURL: URL?
  private(set) var token: String?

  var paired: Bool { baseURL != nil && token != nil }

  override init() {
    super.init()
    let d = UserDefaults.standard
    if let data = d.data(forKey: "connections"), let list = try? JSONDecoder().decode([WatchConnection].self, from: data) { connections = list }
    activeId = d.string(forKey: "activeId")
    if let c = connections.first(where: { $0.id == activeId }) ?? connections.first {
      use(c)
    } else if let url = d.string(forKey: "baseURL") {
      // Saved before the switcher: the one Mercury the phone handed over.
      baseURL = URL(string: url)
      name = d.string(forKey: "name")
      token = Keychain.get()
    }
    if WCSession.isSupported() {
      WCSession.default.delegate = self
      WCSession.default.activate()
    }
  }

  // MARK: The iPhone's handover

  /// The iPhone's Mercurys: keep them all, and follow the one it uses.
  private func adopt(_ context: [String: Any]) {
    var list: [WatchConnection] = []
    for e in context["connections"] as? [[String: Any]] ?? [] {
      guard let id = e["id"] as? String, let url = e["baseURL"] as? String, let t = e["token"] as? String, !t.isEmpty else { continue }
      list.append(WatchConnection(id: id, name: (e["name"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "Mercury", baseURL: url))
      Keychain.set(t, for: id)
    }
    if list.isEmpty, let url = context["baseURL"] as? String, let t = context["token"] as? String, !t.isEmpty {
      // An iPhone app from before the switcher sends only the active one.
      list = [WatchConnection(id: "phone", name: context["name"] as? String ?? "Mercury", baseURL: url)]
      Keychain.set(t, for: "phone")
    }
    guard !list.isEmpty else { return }
    connections = list
    let follow = (context["activeId"] as? String).flatMap { id in list.first { $0.id == id } } ?? list.first { $0.id == activeId } ?? list[0]
    let changed = follow.id != activeId
    use(follow)
    save()
    connecting = false
    error = nil
    if changed { prompts = []; threads = [] }
    Task { await refresh() }
  }

  /// Talk to this Mercury from now on.
  private func use(_ c: WatchConnection) {
    activeId = c.id
    baseURL = URL(string: c.baseURL)
    token = Keychain.get(c.id)
    name = c.name
  }

  private func save() {
    let d = UserDefaults.standard
    d.set(try? JSONEncoder().encode(connections), forKey: "connections")
    d.set(activeId, forKey: "activeId")
  }

  /// Switch Mercury on the watch: the iPhone switches too (now if it's nearby, else when it next is).
  func switchTo(_ id: String) {
    guard id != activeId, let c = connections.first(where: { $0.id == id }) else { return }
    use(c)
    save()
    prompts = []
    threads = []
    error = nil
    let s = WCSession.default
    if s.activationState == .activated {
      if s.isReachable { s.sendMessage(["activate": id], replyHandler: nil, errorHandler: { _ in s.transferUserInfo(["activate": id]) }) }
      else { s.transferUserInfo(["activate": id]) }
    }
    Task { await refresh() }
  }

  /// Ask the iPhone for its Mercury. The message wakes the iPhone app in the background.
  func askPhone() {
    let s = WCSession.default
    guard s.activationState == .activated else { return }
    connecting = true
    guard s.isReachable else {
      connecting = false
      error = "Your iPhone isn't nearby. Bring it close, with Bluetooth on."
      return
    }
    s.sendMessage(["want": "mercury"], replyHandler: { reply in
      Task { @MainActor in
        if reply.isEmpty { self.connecting = false; self.error = "Pair your iPhone with Mercury first (Settings › Remote access › Pair a phone)." }
        else { self.adopt(reply) }
      }
    }, errorHandler: { err in
      Task { @MainActor in self.connecting = false; self.error = err.localizedDescription }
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

  nonisolated func sessionReachabilityDidChange(_ session: WCSession) {
    let reachable = session.isReachable
    Task { @MainActor in if reachable && !self.paired { self.askPhone() } }
  }

  // MARK: Mercury's API

  func call(_ method: String, _ path: String, body: [String: Any]? = nil, timeout: TimeInterval = 20) async throws -> [String: Any] {
    guard let baseURL, let token else { throw WatchError.notPaired }
    guard let url = URL(string: baseURL.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + path) else { throw WatchError.notPaired }
    var r = URLRequest(url: url, timeoutInterval: timeout)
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

  /// One exchange of a live call (POST /api/voice/relay/:id): your audio in, Mercury's audio and news out.
  func relay(_ id: String, _ audio: Data) async throws -> [String: Any] {
    guard let baseURL, let token, let url = URL(string: baseURL.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + "/api/voice/relay/\(id)") else { throw WatchError.notPaired }
    var r = URLRequest(url: url, timeoutInterval: 8)
    r.httpMethod = "POST"
    r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    r.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
    let (body, res) = try await URLSession.shared.upload(for: r, from: audio)
    let code = (res as? HTTPURLResponse)?.statusCode ?? 0
    let json = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] ?? [:]
    if code == 404 { return ["state": "ended", "ended": ""] }
    guard (200..<300).contains(code) else { throw WatchError.server(json["error"] as? String ?? "Mercury answered \(code).") }
    return json
  }

  /// POST raw bytes (speech for /api/transcribe).
  func upload(_ path: String, data: Data, type: String) async throws -> [String: Any] {
    guard let baseURL, let token, let url = URL(string: baseURL.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + path) else { throw WatchError.notPaired }
    var r = URLRequest(url: url, timeoutInterval: 60)
    r.httpMethod = "POST"
    r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    r.setValue(type, forHTTPHeaderField: "Content-Type")
    let (body, res) = try await URLSession.shared.upload(for: r, from: data)
    let json = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] ?? [:]
    let code = (res as? HTTPURLResponse)?.statusCode ?? 0
    if code == 401 { throw WatchError.unauthorized }
    if code == 412 { throw WatchError.server("Mercury has no speech service. Add one in Settings › Voice.") }
    guard (200..<300).contains(code) else { throw WatchError.server(json["error"] as? String ?? "Mercury answered \(code).") }
    return json
  }

  /// Mercury's voice reading `text` (POST /api/speak): audio to play.
  func speech(_ text: String) async throws -> Data {
    guard let baseURL, let token, let url = URL(string: baseURL.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + "/api/speak") else { throw WatchError.notPaired }
    var r = URLRequest(url: url, timeoutInterval: 60)
    r.httpMethod = "POST"
    r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    r.setValue("application/json", forHTTPHeaderField: "Content-Type")
    r.httpBody = try JSONSerialization.data(withJSONObject: ["text": text])
    let (data, res) = try await URLSession.shared.data(for: r)
    let code = (res as? HTTPURLResponse)?.statusCode ?? 0
    guard (200..<300).contains(code), !data.isEmpty else { throw WatchError.server(code == 412 ? "Mercury has no speech service." : "Mercury couldn't speak (\(code)).") }
    return data
  }

  /// What Mercury needs from you, and the recent chats.
  func refresh() async {
    guard paired else { return }
    do {
      async let p = call("GET", "/api/chat/pending?all=1")
      async let t = call("GET", "/api/chat/threads")
      let (pj, tj) = try await (p, t)
      prompts = (pj["prompts"] as? [[String: Any]] ?? []).compactMap(Self.prompt)
      threads = (tj["threads"] as? [[String: Any]] ?? []).prefix(12).compactMap { e in
        guard let id = e["id"] as? String else { return nil }
        let preview = (e["preview"] as? String ?? "").replacingOccurrences(of: "\n", with: " ")
        return WatchThread(id: id, title: (e["title"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "Chat", preview: preview,
                           fromMercury: e["lastRole"] as? String == "assistant", updatedAt: Self.date(e["updatedAt"]))
      }
      error = nil
    } catch {
      self.error = Self.message(error)
    }
  }

  static func prompt(_ e: [String: Any]) -> WatchPrompt? {
    guard let id = e["id"] as? String else { return nil }
    let text = (e["prompt"] ?? e["question"]) as? String ?? "Mercury needs you"
    let options = (e["options"] as? [String]) ?? ((e["options"] as? [[String: Any]])?.compactMap { $0["value"] as? String }) ?? ["yes", "no"]
    return WatchPrompt(id: id, text: text, options: options, sessionId: e["sessionId"] as? String, chat: e["chatTitle"] as? String)
  }

  func answer(_ prompt: WatchPrompt, _ action: String) async {
    do {
      _ = try await call("POST", "/api/chat/permission/\(prompt.id)", body: ["action": action, "targetId": prompt.sessionId ?? ""])
      prompts.removeAll { $0.id == prompt.id }
    } catch {
      self.error = Self.message(error)
    }
  }

  /// A chat's last lines.
  func lines(_ threadId: String) async -> [WatchLine] {
    guard let t = try? await call("GET", "/api/chat/threads/\(threadId)") else { return [] }
    return (t["messages"] as? [[String: Any]] ?? []).compactMap { m in
      let role = m["role"] as? String
      // Only what a person reads: not tool activity, summaries or other bookkeeping (as on the iPhone).
      let kind = m["kind"] as? String
      guard role == "user" || role == "assistant", kind == nil || kind == "message",
            let text = m["content"] as? String, !text.isEmpty else { return nil }
      return WatchLine(id: m["id"] as? String ?? UUID().uuidString, mine: role == "user", text: text)
    }.suffix(12)
  }

  // MARK: Asking Mercury

  /// Send a message and wait for Mercury's reply (up to five minutes: a task can take a while).
  /// `voiceCall`: the call it belongs to, so the thread is named "Voice call · <time>".
  func ask(_ text: String, threadId: String? = nil, voiceCall: String? = nil) async throws -> (reply: String, threadId: String) {
    let thread: String
    if let threadId { thread = threadId } else {
      let created = try await call("POST", "/api/chat/threads", body: [:])
      guard let id = created["id"] as? String else { throw WatchError.server("Mercury didn't start a chat.") }
      thread = id
    }
    let before = (try? await call("GET", "/api/chat/threads/\(thread)"))?["messages"] as? [[String: Any]] ?? []
    let seen = Set(before.compactMap { $0["id"] as? String })
    var body: [String: Any] = ["content": text, "sessionId": thread]
    if let voiceCall { body["voiceCall"] = voiceCall }
    _ = try await call("POST", "/api/chat/send", body: body)
    let deadline = Date.now.addingTimeInterval(300)
    while Date.now < deadline {
      try await Task.sleep(for: .seconds(1.5))
      let messages = (try? await call("GET", "/api/chat/threads/\(thread)"))?["messages"] as? [[String: Any]] ?? []
      if let reply = messages.last(where: { ($0["role"] as? String) == "assistant" && (($0["kind"] as? String) ?? "message") == "message" && !seen.contains($0["id"] as? String ?? "") }),
         let text = reply["content"] as? String, !text.isEmpty {
        return (text, thread)
      }
    }
    throw WatchError.server("Mercury is still working on it. The answer will be in the chat.")
  }

  static func message(_ error: Error) -> String { (error as? WatchError)?.message ?? error.localizedDescription }

  private static func date(_ v: Any?) -> Date {
    guard let s = v as? String else { return .distantPast }
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return f.date(from: s) ?? .distantPast
  }
}

enum WatchError: Error {
  case notPaired, unauthorized, server(String)
  var message: String {
    switch self {
    case .notPaired: "Mercury isn't connected yet."
    case .unauthorized: "Your iPhone's pairing was removed. Pair the iPhone again."
    case .server(let m): m
    }
  }
}

/// Device tokens, in the watch's own Keychain (one per Mercury).
enum Keychain {
  private static let account = "mercury-token"

  static func set(_ value: String, for id: String? = nil) {
    let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrAccount as String: id.map { "\(account):\($0)" } ?? account]
    SecItemDelete(base as CFDictionary)
    var add = base
    add[kSecValueData as String] = Data(value.utf8)
    add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    SecItemAdd(add as CFDictionary, nil)
  }

  static func get(_ id: String? = nil) -> String? {
    let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrAccount as String: id.map { "\(account):\($0)" } ?? account,
                            kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
    var out: AnyObject?
    guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
    return String(data: d, encoding: .utf8)
  }
}
