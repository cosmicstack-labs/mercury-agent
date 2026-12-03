import SwiftUI

/// Mercury on the Apple Watch: what Mercury needs from you, what it's doing, and undo for the
/// last task that changed files. It uses the iPhone's pairing (WatchBridge) and talks to your
/// Mercury directly.
@main
struct MercuryWatchApp: App {
  @State private var model = WatchModel()
  @Environment(\.scenePhase) private var phase

  var body: some Scene {
    WindowGroup {
      WatchRoot(model: model)
        .onChange(of: phase) { _, now in if now == .active { Task { await model.refresh() } } }
    }
  }
}

struct WatchRoot: View {
  @Bindable var model: WatchModel

  var body: some View {
    if !model.paired {
      VStack(spacing: 10) {
        Image(systemName: "iphone.and.arrow.forward").font(.title2)
        Text("Open Mercury on your iPhone").font(.headline).multilineTextAlignment(.center)
        Text("The watch uses your iPhone's Mercury.").font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
        Button("Try again") { model.askPhone() }
        if let e = model.error { Text(e).font(.footnote).foregroundStyle(.orange).multilineTextAlignment(.center) }
      }
      .padding()
    } else {
      TabView {
        NeedsYouPage(model: model)
        StatusPage(model: model)
        UndoPage(model: model)
      }
      .tabViewStyle(.verticalPage)
      .task {
        // Keep it fresh while it's on the wrist.
        while !Task.isCancelled {
          await model.refresh()
          try? await Task.sleep(for: .seconds(10))
        }
      }
    }
  }
}

struct NeedsYouPage: View {
  @Bindable var model: WatchModel

  var body: some View {
    NavigationStack {
      List {
        if model.prompts.isEmpty {
          Label("Nothing needs you", systemImage: "checkmark.circle").foregroundStyle(.secondary)
        }
        ForEach(model.prompts) { p in
          VStack(alignment: .leading, spacing: 6) {
            if let chat = p.chat, !chat.isEmpty { Text(chat).font(.caption2).foregroundStyle(.secondary) }
            Text(p.text.split(separator: "\n").prefix(3).joined(separator: "\n")).font(.footnote)
            ForEach(p.options.prefix(3), id: \.self) { o in
              Button(label(o)) { Task { await model.answer(p, o) } }
                .tint(o == "no" ? .red : o == "yes" ? .green : .accentColor)
            }
          }
          .padding(.vertical, 4)
        }
        if let e = model.error { Text(e).font(.footnote).foregroundStyle(.orange) }
      }
      .navigationTitle(model.prompts.isEmpty ? "Mercury" : "Needs you (\(model.prompts.count))")
    }
  }

  private func label(_ option: String) -> String {
    switch option { case "yes": "Allow"; case "no": "Deny"; case "always": "Always allow"; default: option.capitalized }
  }
}

struct StatusPage: View {
  @Bindable var model: WatchModel

  var body: some View {
    NavigationStack {
      List {
        if model.running.isEmpty {
          Label("Idle", systemImage: "moon.zzz").foregroundStyle(.secondary)
        }
        ForEach(model.running) { r in
          VStack(alignment: .leading, spacing: 2) {
            Text(r.activity.isEmpty ? "Working" : r.activity).font(.footnote).lineLimit(3)
            HStack {
              Text(r.startedAt, style: .relative)
              if r.steps > 0 { Text("· \(r.steps) steps") }
            }
            .font(.caption2).foregroundStyle(.secondary)
          }
        }
      }
      .navigationTitle(model.name ?? "Status")
    }
  }
}

struct UndoPage: View {
  @Bindable var model: WatchModel

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 10) {
          if let result = model.undoResult {
            Label("Undone", systemImage: "checkmark.circle").font(.headline)
            Text(result).font(.footnote).foregroundStyle(.secondary)
          } else if let u = model.undo {
            Text(u.title).font(.footnote).lineLimit(3)
            Text(u.summary).font(.caption2).foregroundStyle(.secondary)
            Button {
              Task { await model.askUndo() }
            } label: {
              Label("Undo changes", systemImage: "clock.arrow.circlepath")
            }
          } else {
            Label("Nothing to undo", systemImage: "clock.arrow.circlepath").foregroundStyle(.secondary)
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      .navigationTitle("Undo")
      .sheet(isPresented: Binding(get: { model.undoPlan != nil }, set: { if !$0 { model.undoPlan = nil } })) {
        ScrollView {
          VStack(alignment: .leading, spacing: 10) {
            Text(model.undoPlan ?? "").font(.footnote)
            Text("Files changed again since then are left as they are.").font(.caption2).foregroundStyle(.secondary)
            Button("Undo changes", role: .destructive) { Task { await model.confirmUndo() } }
            Button("Keep them", role: .cancel) { model.undoPlan = nil }
          }
        }
      }
    }
  }
}
