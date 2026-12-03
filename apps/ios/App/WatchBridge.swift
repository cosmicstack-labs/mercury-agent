import Foundation
import MercuryCore
import WatchConnectivity

/// Hands the Apple Watch app the active Mercury: its address and this phone's device token.
/// A watch has no camera for the pairing code, so it uses the phone's pairing. Sent as the
/// application context (the watch gets the latest even if it was asleep) and in reply when the
/// watch asks. Nothing is sent when no watch is paired or the Watch app isn't installed.
@MainActor
final class WatchBridge: NSObject, WCSessionDelegate {
  static let shared = WatchBridge()

  func start() {
    guard WCSession.isSupported() else { return }
    WCSession.default.delegate = self
    WCSession.default.activate()
  }

  /// The active Mercury, as the watch needs it; empty when none is paired.
  private func credentials() -> [String: Any] {
    let store = ConnectionStore()
    guard let c = store.active, let token = store.client(for: c).token else { return [:] }
    return ["baseURL": c.baseURL.absoluteString, "token": token, "name": c.name]
  }

  /// Send the active Mercury to the watch (on launch and whenever the app comes forward).
  func sync() {
    let s = WCSession.default
    guard WCSession.isSupported(), s.activationState == .activated, s.isPaired, s.isWatchAppInstalled else { return }
    try? s.updateApplicationContext(credentials())
  }

  nonisolated func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
    Task { @MainActor in self.sync() }
  }

  nonisolated func session(_ session: WCSession, didReceiveMessage message: [String: Any], replyHandler: @escaping ([String: Any]) -> Void) {
    // The watch asks for the Mercury when it has none yet.
    let reply = replyHandler
    Task { @MainActor in reply(self.credentials()) }
  }

  nonisolated func sessionDidBecomeInactive(_ session: WCSession) {}
  nonisolated func sessionDidDeactivate(_ session: WCSession) { session.activate() }
}
