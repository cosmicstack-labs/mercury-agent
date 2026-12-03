import SwiftUI
import UIKit
import MercuryUI

@main
struct MercuryApp: App {
  @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate
  @Environment(\.scenePhase) private var phase

  var body: some Scene {
    WindowGroup {
      #if DEBUG
      if let name = UserDefaults.standard.string(forKey: "gallery"), let screen = Gallery.live(name) { screen } else { RootView() }
      #else
      RootView()
      #endif
    }
    // The Apple Watch app gets the active Mercury whenever the phone app comes forward.
    .onChange(of: phase) { _, now in if now == .active { WatchBridge.shared.sync() } }
  }
}

/// Hands the Home Screen quick actions (Call Mercury) to the app: SwiftUI has no hook for them,
/// so the scene gets a delegate that sees the one picked at launch and those picked later.
final class AppDelegate: NSObject, UIApplicationDelegate {
  // The watch's question wakes the app in the background (no scene): answer it from here too.
  func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    MainActor.assumeIsolated { WatchBridge.shared.start() }
    return true
  }

  func application(_ application: UIApplication, configurationForConnecting connectingSceneSession: UISceneSession,
                   options: UIScene.ConnectionOptions) -> UISceneConfiguration {
    if let item = options.shortcutItem { MainActor.assumeIsolated { _ = HomeScreenActions.shared.perform(item.type) } }
    let config = UISceneConfiguration(name: nil, sessionRole: connectingSceneSession.role)
    config.delegateClass = SceneDelegate.self
    return config
  }
}

final class SceneDelegate: NSObject, UIWindowSceneDelegate {
  func windowScene(_ windowScene: UIWindowScene, performActionFor shortcutItem: UIApplicationShortcutItem,
                   completionHandler: @escaping (Bool) -> Void) {
    completionHandler(MainActor.assumeIsolated { HomeScreenActions.shared.perform(shortcutItem.type) })
  }
}
