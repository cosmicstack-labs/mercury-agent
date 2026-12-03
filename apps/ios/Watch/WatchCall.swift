import AVFAudio
import Foundation
import Observation

/// What the call did, printed to the device console for debugging.
func callLog(_ s: String) { print("[MercuryCall] \(s)") }

/// A hands-free voice conversation with Mercury from the watch.
///
/// watchOS lets an app hold a live voice connection only inside a CallKit VoIP call, which needs
/// push notifications (not available to a free Apple developer team). So the watch talks with
/// plain requests, which it may always make: it listens until you stop talking, Mercury turns the
/// speech into text (POST /api/transcribe), answers it in a "Voice call" chat like any call
/// question (POST /api/chat/send), reads the answer aloud (POST /api/speak), and the watch
/// listens again. Tap while Mercury speaks to cut in; say "goodbye" or tap End to hang up.
@MainActor @Observable
final class WatchCall: NSObject, AVAudioPlayerDelegate {
  enum Phase: Equatable { case idle, connecting, listening, hearing, working, speaking, ended(String?) }

  var phase: Phase = .idle
  /// What Mercury said last, and what it heard from you.
  var caption = ""
  var heard = ""
  var muted = false
  var started: Date?

  private let model: WatchModel
  private let callId = UUID().uuidString
  private var threadId: String?
  private var recorder: AVAudioRecorder?
  private var player: AVAudioPlayer?
  private var loop: Task<Void, Never>?
  private var cutIn = false

  init(model: WatchModel) { self.model = model }

  var active: Bool { if case .ended = phase { return false } else { return phase != .idle } }

  // MARK: Starting and ending

  func start() async {
    guard !active else { return }
    phase = .connecting
    guard await AVAudioApplication.requestRecordPermission() else {
      phase = .ended("Mercury needs the microphone. Allow it in the watch's Settings › Privacy › Microphone.")
      return
    }
    do {
      let s = AVAudioSession.sharedInstance()
      try s.setCategory(.playAndRecord, mode: .default, options: [])
      _ = try await s.activate(options: [])
    } catch {
      callLog("audio session: \(error)")
      phase = .ended("The watch couldn't use its microphone (\(error.localizedDescription)).")
      return
    }
    started = .now
    loop = Task { await self.converse() }
  }

  func hangUp() {
    loop?.cancel()
    finish(nil)
  }

  /// Tap while Mercury talks: stop it and listen.
  func cutInNow() {
    guard phase == .speaking else { return }
    cutIn = true
    player?.stop()
  }

  func toggleMute() { muted.toggle() }

  private func finish(_ why: String?) {
    callLog("finish: \(why ?? "hung up")")
    recorder?.stop()
    player?.stop()
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    phase = .ended(why)
  }

  // MARK: The conversation

  private func converse() async {
    // Mercury speaks first, as on a phone call.
    await say("Hi, it's Mercury. What can I do for you?")
    var quiet = 0
    while !Task.isCancelled, active {
      if muted { phase = .listening; try? await Task.sleep(for: .milliseconds(300)); continue }
      guard let clip = await listen() else {
        // Nothing said: after a minute of silence, hang up.
        quiet += 1
        if quiet >= 6 { await say("I'll hang up now. Call me again any time."); finish(nil); return }
        continue
      }
      quiet = 0
      phase = .working
      let text: String
      do { text = try await transcribe(clip) } catch {
        callLog("transcribe: \(error)")
        await say("Sorry, I couldn't hear that. Could you say it again?")
        continue
      }
      guard !text.isEmpty else { continue }
      heard = text
      if Self.isGoodbye(text) { await say("Bye for now."); finish(nil); return }
      do {
        let (reply, thread) = try await model.ask(text, threadId: threadId, voiceCall: callId)
        threadId = thread
        caption = reply
        await say(Self.spokenOnly(reply))
      } catch {
        callLog("ask: \(error)")
        await say("Mercury couldn't do that: \(WatchModel.message(error))")
      }
    }
  }

  static func isGoodbye(_ text: String) -> Bool {
    let t = text.lowercased().trimmingCharacters(in: .punctuationCharacters.union(.whitespaces))
    return ["bye", "goodbye", "bye bye", "end call", "end the call", "hang up", "that's all", "thats all", "thank you bye", "thanks bye"].contains(t)
  }

  /// Record until you've spoken and then paused for a moment. nil: nothing was said.
  private func listen() async -> URL? {
    phase = .listening
    // 16 kHz 16-bit WAV: every speech service Mercury uses reads it (Gemini doesn't take AAC).
    let url = FileManager.default.temporaryDirectory.appendingPathComponent("turn-\(UUID().uuidString).wav")
    let settings: [String: Any] = [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 16_000, AVNumberOfChannelsKey: 1,
                                   AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false]
    guard let r = try? AVAudioRecorder(url: url, settings: settings) else { return nil }
    r.isMeteringEnabled = true
    recorder = r
    guard r.record() else { return nil }
    var spoke = false
    var silentSince: Date?
    let began = Date.now
    while !Task.isCancelled, active, !muted {
      try? await Task.sleep(for: .milliseconds(100))
      r.updateMeters()
      let level = r.averagePower(forChannel: 0)
      if level > -38 {
        if !spoke { spoke = true; phase = .hearing }
        silentSince = nil
      } else if spoke {
        if silentSince == nil { silentSince = .now }
        if let s = silentSince, Date.now.timeIntervalSince(s) > 1.1 { break }
      }
      // Ten seconds of nothing, or thirty of talking: stop this turn.
      if !spoke && Date.now.timeIntervalSince(began) > 10 { break }
      if Date.now.timeIntervalSince(began) > 30 { break }
    }
    r.stop()
    recorder = nil
    return spoke ? url : nil
  }

  private func transcribe(_ clip: URL) async throws -> String {
    defer { try? FileManager.default.removeItem(at: clip) }
    let data = try Data(contentsOf: clip)
    let j = try await model.upload("/api/transcribe", data: data, type: "audio/wav")
    return (j["text"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
  }

  /// Read something aloud in Mercury's voice; returns when it's done (or you cut in).
  private func say(_ text: String) async {
    guard active else { return }
    phase = .working
    let audio: Data
    do { audio = try await model.speech(String(text.prefix(4000))) } catch {
      callLog("speak: \(error)")
      return
    }
    guard active, let p = try? AVAudioPlayer(data: audio) else { return }
    player = p
    p.delegate = self
    cutIn = false
    phase = .speaking
    p.play()
    while p.isPlaying, !Task.isCancelled, active { try? await Task.sleep(for: .milliseconds(100)) }
  }

  /// What the voice reads: the answer without code, links and tables.
  static func spokenOnly(_ reply: String) -> String {
    var t = reply.replacingOccurrences(of: #"```[\s\S]*?```"#, with: " ", options: .regularExpression)
    t = t.replacingOccurrences(of: #"\[([^\]]+)\]\([^)]+\)"#, with: "$1", options: .regularExpression)
    t = t.replacingOccurrences(of: #"https?://\S+"#, with: " ", options: .regularExpression)
    t = t.components(separatedBy: "\n").filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("|") }.joined(separator: "\n")
    t = t.replacingOccurrences(of: #"[*_#>`]"#, with: "", options: .regularExpression)
    t = t.trimmingCharacters(in: .whitespacesAndNewlines)
    if t.count > 900 { t = String(t.prefix(900)) + "… The rest is in your Mercury chat." }
    return t.isEmpty ? "Done. The details are in your Mercury chat." : t
  }
}
