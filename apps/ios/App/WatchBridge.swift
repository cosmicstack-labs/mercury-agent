import Foundation
import MercuryCore
import Observation
import WatchConnectivity

/// Keeps the Apple Watch on the same Mercury as the phone.
///
/// The phone sends the watch every paired Mercury (name, address, this phone's device token) and
/// which one is active, as the application context (the watch gets the latest even when it was
/// asleep), whenever the list or the active one changes. When you switch on the watch, it tells the
/// phone (a message now, and a queued transfer in case the phone is away), and the phone switches
/// too, so whichever you open next shows the same Mercury. A watch's message wakes this app in the
/// background, so nobody has to open it.
@MainActor
final class WatchBridge: NSObject, WCSessionDelegate {
  static let shared = WatchBridge()
  private var store: ConnectionStore { ConnectionStore.shared }

  func start() {
    guard WCSession.isSupported() else { return }
    WCSession.default.delegate = self
    WCSession.default.activate()
    follow()
  }

  /// Re-send whenever the phone's Mercurys or the active one change.
  private func follow() {
    withObservationTracking {
      _ = store.activeId
      _ = store.connections
    } onChange: {
      Task { @MainActor in
        self.sync()
        self.follow()
      }
    }
  }

  /// Every Mercury and the active one, as the watch needs them.
  private func context() -> [String: Any] {
    let list: [[String: Any]] = store.connections.compactMap { c in
      guard let token = store.client(for: c).token else { return nil }
      return ["id": c.id, "name": c.name, "baseURL": c.baseURL.absoluteString, "token": token, "logo": c.logo ?? ""]
    }
    guard let active = store.active, list.contains(where: { $0["id"] as? String == active.id }) else { return list.isEmpty ? [:] : ["connections": list] }
    // The active one's fields at the top too: a watch app from before the switcher reads only these.
    let first = list.first { $0["id"] as? String == active.id } ?? [:]
    return ["connections": list, "activeId": active.id, "baseURL": first["baseURL"] ?? "", "token": first["token"] ?? "", "name": first["name"] ?? ""]
  }

  func sync() {
    let s = WCSession.default
    guard WCSession.isSupported(), s.activationState == .activated, s.isPaired, s.isWatchAppInstalled else { return }
    try? s.updateApplicationContext(context())
  }

  /// The watch switched Mercury: the phone follows.
  private func apply(_ message: [String: Any]) {
    guard let id = message["activate"] as? String, id != store.activeId, store.connections.contains(where: { $0.id == id }) else { return }
    store.activate(id)
  }

  nonisolated func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
    Task { @MainActor in self.sync() }
  }

  nonisolated func session(_ session: WCSession, didReceiveMessage message: [String: Any], replyHandler: @escaping ([String: Any]) -> Void) {
    let reply = replyHandler
    Task { @MainActor in
      self.apply(message)
      reply(self.context())
    }
  }

  nonisolated func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
    Task { @MainActor in self.apply(userInfo) }
  }

  nonisolated func sessionDidBecomeInactive(_ session: WCSession) {}
  nonisolated func sessionDidDeactivate(_ session: WCSession) { session.activate() }
}
