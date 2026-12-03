import AVFAudio
import SwiftUI

extension Color {
  /// Mercury's green (the iPhone app's dark-mode Theme.green): the mark and live states.
  static let mercuryGreen = Color(.sRGB, red: 0x34 / 255, green: 0xE1 / 255, blue: 0xA1 / 255)
}

/// Mercury on the Apple Watch: call Mercury, ask it something by voice, answer what it needs from
/// you, and read your recent chats. It uses the iPhone's pairing once (WatchBridge), then talks to
/// your Mercury on its own.
@main
struct MercuryWatchApp: App {
  @State private var model = WatchModel()
  @Environment(\.scenePhase) private var phase

  var body: some Scene {
    WindowGroup {
      Home(model: model)
        .onChange(of: phase) { _, now in if now == .active { Task { await model.refresh() } } }
    }
  }
}

// MARK: Home

struct Home: View {
  @Bindable var model: WatchModel
  @State private var call: WatchCall?
  @State private var asked: String?

  var body: some View {
    NavigationStack {
      if model.paired {
        List {
          header.listRowBackground(Color.clear)
          if !model.prompts.isEmpty {
            NavigationLink { NeedsYou(model: model) } label: {
              Label(model.prompts.count == 1 ? "Mercury needs you" : "\(model.prompts.count) things need you", systemImage: "exclamationmark.circle.fill")
                .foregroundStyle(.orange).font(.footnote.weight(.semibold))
            }
          }
          Button {
            let c = WatchCall(model: model)
            call = c
            Task { await c.start() }
          } label: {
            Label("Call Mercury", systemImage: "phone.fill").font(.headline).frame(maxWidth: .infinity, minHeight: 44)
          }
          .listRowBackground(Capsule().fill(Color.mercuryGreen.opacity(0.9)))
          .foregroundStyle(.black)

          TextFieldLink(prompt: Text("Ask Mercury")) {
            Label("Ask", systemImage: "mic.fill").frame(maxWidth: .infinity, minHeight: 36)
          } onSubmit: { text in
            let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
            if !t.isEmpty { asked = t }
          }

          if !model.threads.isEmpty {
            Section("Recent") {
              ForEach(model.threads) { t in
                NavigationLink { ThreadScreen(model: model, thread: t) } label: {
                  VStack(alignment: .leading, spacing: 2) {
                    Text(t.title).font(.footnote.weight(.semibold)).lineLimit(1)
                    if !t.preview.isEmpty { Text(t.preview).font(.caption2).foregroundStyle(.secondary).lineLimit(2) }
                  }
                }
              }
            }
          }
          if let e = model.error { Text(e).font(.caption2).foregroundStyle(.orange) }
        }
        .navigationDestination(item: $asked) { q in AskScreen(model: model, question: q) }
        .task {
          while !Task.isCancelled {
            await model.refresh()
            try? await Task.sleep(for: .seconds(15))
          }
        }
      } else {
        Connecting(model: model)
      }
    }
    .fullScreenCover(item: $call) { c in CallScreen(call: c) { call = nil } }
  }

  /// The logo and which Mercury this is; with more than one, tap to switch (the iPhone follows).
  @ViewBuilder private var header: some View {
    let row = HStack(spacing: 8) {
      MercuryMark().frame(width: 26, height: 32)
      VStack(alignment: .leading, spacing: 0) {
        Text(model.name ?? "Mercury").font(.headline).lineLimit(1)
        if model.connections.count > 1 {
          Text("Switch Mercury ›").font(.caption2).foregroundStyle(.secondary)
        }
      }
    }
    if model.connections.count > 1 {
      NavigationLink { ServerPicker(model: model) } label: { row }
    } else {
      row
    }
  }
}

extension WatchCall: Identifiable {
  nonisolated var id: ObjectIdentifier { ObjectIdentifier(self) }
}

extension String: @retroactive Identifiable {
  public var id: String { self }
}

/// Your Mercurys (the iPhone's list). Switching here switches the iPhone too.
struct ServerPicker: View {
  @Bindable var model: WatchModel
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    List(model.connections) { c in
      Button {
        model.switchTo(c.id)
        dismiss()
      } label: {
        HStack {
          VStack(alignment: .leading, spacing: 1) {
            Text(c.name).font(.footnote.weight(.semibold)).lineLimit(1)
            Text(URL(string: c.baseURL)?.host() ?? c.baseURL).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
          }
          Spacer()
          if c.id == model.activeId { Image(systemName: "checkmark").foregroundStyle(Color.mercuryGreen) }
        }
      }
    }
    .navigationTitle("Mercury")
  }
}

/// The first time only: the iPhone hands its Mercury to the watch.
struct Connecting: View {
  @Bindable var model: WatchModel

  var body: some View {
    VStack(spacing: 10) {
      MercuryMark().frame(width: 44, height: 56)
      Text("Mercury").font(.headline)
      if model.connecting {
        ProgressView()
        Text("Connecting through your iPhone…").font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
      } else {
        Text(model.error ?? "Keep your iPhone nearby to connect.").font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
        Button("Connect") { model.askPhone() }
      }
    }
    .padding()
  }
}

// MARK: Call

struct CallScreen: View {
  @Bindable var call: WatchCall
  var done: () -> Void

  var body: some View {
    VStack(spacing: 6) {
      ZStack {
        // Your voice as a ring around the mark: you can see it hears you.
        Circle().stroke(Color.mercuryGreen.opacity(0.25), lineWidth: 3)
        Circle().trim(from: 0, to: call.phase == .listening ? call.level : 0)
          .stroke(Color.mercuryGreen, style: StrokeStyle(lineWidth: 3, lineCap: .round))
          .rotationEffect(.degrees(-90))
          .animation(.linear(duration: 0.1), value: call.level)
        MercuryMark(color: tint)
          .frame(width: 34, height: 44)
          .scaleEffect(call.phase == .speaking ? 1.08 : 1)
          .animation(call.phase == .speaking ? .easeInOut(duration: 0.5).repeatForever(autoreverses: true) : .default, value: call.phase == .speaking)
      }
      .frame(width: 62, height: 62)
      Text(status).font(.footnote.weight(.semibold)).multilineTextAlignment(.center)
      if let started = call.started, call.active {
        Text(started, style: .timer).font(.caption2.monospacedDigit()).foregroundStyle(.secondary)
      }
      if call.active, !(call.said.isEmpty && call.heard.isEmpty) {
        ScrollView {
          VStack(alignment: .leading, spacing: 3) {
            if !call.heard.isEmpty { Text("You: \(call.heard)").font(.caption2).foregroundStyle(.secondary) }
            if !call.said.isEmpty { Text(call.said).font(.caption2) }
          }
          .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(maxHeight: 44)
      }
      Spacer(minLength: 0)
      if call.active {
        HStack(spacing: 14) {
          Button { call.toggleMute() } label: { Image(systemName: call.muted ? "mic.slash.fill" : "mic.fill") }
            .buttonStyle(.bordered).tint(call.muted ? .orange : .gray)
          Button { call.hangUp() } label: { Image(systemName: "phone.down.fill") }
            .buttonStyle(.borderedProminent).tint(.red)
        }
      } else {
        Button("Done", action: done)
      }
    }
    .padding(.horizontal, 6)
  }

  private var tint: Color {
    switch call.phase {
    case .listening, .speaking: .mercuryGreen
    case .working: .yellow
    case .ended: .gray
    default: .mercuryGreen.opacity(0.5)
    }
  }

  private var status: String {
    switch call.phase {
    case .idle, .connecting: "Calling Mercury…"
    case .listening: call.muted ? "Muted" : "Listening"
    case .speaking: "Mercury"
    case .working: "Mercury is on it…"
    case .ended(let why): why ?? "Call ended"
    }
  }
}

// MARK: Ask

/// You asked by voice (dictation): Mercury's answer, read aloud.
struct AskScreen: View {
  @Bindable var model: WatchModel
  let question: String
  @State private var reply: String?
  @State private var failed: String?
  @State private var speaker = AVSpeechSynthesizer()
  @State private var player: AVAudioPlayer?

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 10) {
        Text(question).font(.footnote).foregroundStyle(.secondary)
        if let reply {
          WatchMarkdown(text: reply)
        } else if let failed {
          Text(failed).font(.footnote).foregroundStyle(.orange)
        } else {
          HStack(spacing: 6) { ProgressView().frame(width: 18); Text("Mercury is on it…").font(.footnote) }
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .navigationTitle("Mercury")
    .task {
      do {
        let (text, _) = try await model.ask(question)
        reply = text
        speak(Self.spokenOnly(text))
      } catch {
        failed = WatchModel.message(error)
      }
    }
    .onDisappear { speaker.stopSpeaking(at: .immediate); player?.stop() }
  }

  /// What gets read aloud: the answer without code, links and tables.
  static func spokenOnly(_ reply: String) -> String {
    var t = reply.replacingOccurrences(of: #"```[\s\S]*?```"#, with: " ", options: .regularExpression)
    t = t.replacingOccurrences(of: #"\[([^\]]+)\]\([^)]+\)"#, with: "$1", options: .regularExpression)
    t = t.replacingOccurrences(of: #"https?://\S+"#, with: " ", options: .regularExpression)
    t = t.components(separatedBy: "\n").filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("|") }.joined(separator: "\n")
    t = t.replacingOccurrences(of: #"[*_#>`]"#, with: "", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
    if t.count > 900 { t = String(t.prefix(900)) + "… The rest is in your Mercury chat." }
    return t.isEmpty ? "Done. The details are in your Mercury chat." : t
  }

  private func speak(_ text: String) {
    try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
    Task {
      if let audio = try? await model.speech(text), let p = try? AVAudioPlayer(data: audio) {
        player = p
        p.play()
      } else {
        speaker.speak(AVSpeechUtterance(string: text))
      }
    }
  }
}

// MARK: Needs you

struct NeedsYou: View {
  @Bindable var model: WatchModel

  var body: some View {
    List {
      if model.prompts.isEmpty { Text("Nothing needs you now.").foregroundStyle(.secondary) }
      ForEach(model.prompts) { p in
        VStack(alignment: .leading, spacing: 6) {
          if let chat = p.chat, !chat.isEmpty { Text(chat).font(.caption2).foregroundStyle(.secondary) }
          Text(p.text.split(separator: "\n").prefix(4).joined(separator: "\n")).font(.footnote)
          HStack {
            ForEach(p.options.filter { $0 == "yes" || $0 == "no" }, id: \.self) { o in
              Button(o == "yes" ? "Allow" : "Deny") { Task { await model.answer(p, o) } }
                .tint(o == "yes" ? .mercuryGreen : .red)
            }
          }
          ForEach(p.options.filter { $0 != "yes" && $0 != "no" }.prefix(3), id: \.self) { o in
            Button(o == "always" ? "Always allow" : o.capitalized) { Task { await model.answer(p, o) } }
          }
        }
        .padding(.vertical, 4)
      }
    }
    .navigationTitle("Needs you")
  }
}

// MARK: A chat

struct ThreadScreen: View {
  @Bindable var model: WatchModel
  let thread: WatchThread
  @State private var lines: [WatchLine] = []

  var body: some View {
    ScrollViewReader { proxy in
      ScrollView {
        VStack(alignment: .leading, spacing: 8) {
          ForEach(lines) { l in
            Bubble(line: l).id(l.id)
          }
        }
      }
      .navigationTitle(thread.title)
      .task {
        lines = await model.lines(thread.id)
        if let last = lines.last { proxy.scrollTo(last.id, anchor: .bottom) }
      }
    }
  }
}

/// One line of a chat: yours as plain text on the right, Mercury's rendered on the left.
struct Bubble: View {
  let line: WatchLine

  var body: some View {
    content
      .padding(8)
      .background(RoundedRectangle(cornerRadius: 10).fill(line.mine ? Color.gray.opacity(0.3) : Color.mercuryGreen.opacity(0.15)))
      .frame(maxWidth: .infinity, alignment: line.mine ? .trailing : .leading)
  }

  @ViewBuilder private var content: some View {
    if line.mine {
      Text(line.text).font(.caption)
    } else {
      WatchMarkdown(text: line.text.count > 2500 ? String(line.text.prefix(2500)) + "\n\n…" : line.text)
    }
  }
}
