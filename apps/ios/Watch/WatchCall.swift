import AVFAudio
import CallKit
import Foundation
import Observation

/// A live voice call with Mercury from the watch, the same call the iPhone makes:
/// Mercury mints a short-lived voice session (POST /api/mobile/voice/session, the same voice,
/// instructions and tools), the watch streams the microphone to the voice model and plays its
/// answers. When the voice calls `ask_mercury`, the question goes to your Mercury as a chat
/// message (a "Voice call · <time>" thread) and the reply goes back to the voice.
///
/// watchOS allows a live connection like this only during a call, so it's a CallKit call
/// (the watch's call UI, the Digital Crown for volume, a raised wrist keeps it going).
@MainActor @Observable
final class WatchCall: NSObject {
  enum Phase: Equatable { case idle, connecting, listening, speaking, working, ended(String?) }

  var phase: Phase = .idle
  /// What Mercury said last, for the screen.
  var caption = ""
  var muted = false
  var started: Date?

  private let model: WatchModel
  private let provider: CXProvider
  private let controller = CXCallController()
  private var callUUID: UUID?
  private var socket: URLSessionWebSocketTask?
  private var session: [String: Any] = [:]
  private let callId = UUID().uuidString
  private var threadId: String?
  private let audio = CallAudio()

  init(model: WatchModel) {
    self.model = model
    let config = CXProviderConfiguration()
    config.supportsVideo = false
    config.maximumCallGroups = 1
    config.maximumCallsPerCallGroup = 1
    config.supportedHandleTypes = [.generic]
    config.includesCallsInRecents = false
    provider = CXProvider(configuration: config)
    super.init()
    provider.setDelegate(self, queue: nil)
  }

  var active: Bool { phase != .idle && !isEnded }
  private var isEnded: Bool { if case .ended = phase { return true } else { return false } }

  // MARK: Starting and ending

  func start() async {
    guard !active else { return }
    phase = .connecting
    caption = ""
    guard await AVAudioApplication.requestRecordPermission() else {
      phase = .ended("Mercury needs the microphone. Allow it in the watch's Settings › Privacy › Microphone.")
      return
    }
    do {
      session = try await model.call("POST", "/api/mobile/voice/session", body: ["engine": "openai"], timeout: 30)
    } catch {
      phase = .ended(WatchModel.message(error))
      return
    }
    guard session["engine"] as? String == "openai", session["token"] is String else {
      phase = .ended("Calls from the watch use OpenAI's voice. Choose it in Mercury's Settings › Voice.")
      return
    }
    let id = UUID()
    callUUID = id
    let action = CXStartCallAction(call: id, handle: CXHandle(type: .generic, value: "Mercury"))
    do {
      try await controller.request(CXTransaction(action: action))
    } catch {
      callUUID = nil
      phase = .ended("The watch couldn't start the call (\(error.localizedDescription)).")
    }
    // The call goes on in provider(_:didActivate:), once watchOS hands over the audio.
  }

  /// Hang up from the watch.
  func hangUp() {
    guard let callUUID else { finish(nil); return }
    controller.request(CXTransaction(action: CXEndCallAction(call: callUUID))) { _ in }
  }

  func toggleMute() {
    muted.toggle()
    audio.muted = muted
  }

  private func finish(_ why: String?) {
    socket?.cancel(with: .normalClosure, reason: nil)
    socket = nil
    audio.stop()
    if let callUUID { provider.reportCall(with: callUUID, endedAt: .now, reason: why == nil ? .remoteEnded : .failed) }
    callUUID = nil
    phase = .ended(why)
  }

  // MARK: The voice model

  private func connect() {
    guard let token = session["token"] as? String else { finish("Mercury didn't give the watch a voice session."); return }
    let model = session["model"] as? String ?? "gpt-realtime"
    let url = (session["url"] as? String).flatMap(URL.init(string:)) ?? URL(string: "wss://api.openai.com/v1/realtime?model=\(model)")!
    var r = URLRequest(url: url)
    r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    let ws = URLSession.shared.webSocketTask(with: r)
    socket = ws
    ws.resume()

    let voice = session["voice"] as? String ?? "marin"
    send(["type": "session.update", "session": [
      "type": "realtime", "model": model,
      "instructions": session["instructions"] as? String ?? "",
      "tools": session["tools"] as? [Any] ?? [],
      "audio": [
        "input": ["format": ["type": "audio/pcm", "rate": 24_000],
                  "turn_detection": ["type": "server_vad", "interrupt_response": true, "create_response": true],
                  "noise_reduction": ["type": "near_field"]],
        "output": ["format": ["type": "audio/pcm", "rate": 24_000], "voice": voice],
      ],
    ]])
    // Mercury speaks first, as on the phone.
    let opener = (session["opener"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    instruct(opener ?? "[The owner just called you from their Apple Watch. Greet them in a few words and ask what they need.]")
    receive()

    audio.onChunk = { [weak self] base64 in
      self?.socket?.send(.string(Self.json(["type": "input_audio_buffer.append", "audio": base64]))) { _ in }
    }
    do {
      try audio.start()
    } catch {
      finish("The watch couldn't use its microphone (\(error.localizedDescription)).")
      return
    }
    started = .now
    phase = .listening
  }

  private func send(_ event: [String: Any]) {
    socket?.send(.string(Self.json(event))) { _ in }
  }

  private func instruct(_ text: String) {
    send(["type": "conversation.item.create", "item": ["type": "message", "role": "user", "content": [["type": "input_text", "text": text]]]])
    send(["type": "response.create"])
  }

  nonisolated private static func json(_ v: [String: Any]) -> String {
    (try? JSONSerialization.data(withJSONObject: v)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
  }

  private func receive() {
    socket?.receive { [weak self] result in
      Task { @MainActor in
        guard let self, self.socket != nil else { return }
        switch result {
        case .failure(let e):
          if self.active { self.finish("The call dropped (\(e.localizedDescription)).") }
        case .success(.string(let text)):
          self.handle(text)
          self.receive()
        case .success:
          self.receive()
        }
      }
    }
  }

  private func handle(_ text: String) {
    guard let data = text.data(using: .utf8), let v = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return }
    let s = { (k: String) in v[k] as? String ?? "" }
    switch s("type") {
    case "response.created":
      if phase != .working { phase = .speaking }
    case "response.done", "response.cancelled":
      if phase == .speaking { phase = .listening }
    case "response.output_audio.delta", "response.audio.delta":
      audio.play(base64: s("delta"))
    case "input_audio_buffer.speech_started":
      // The owner talks over Mercury: stop playing what's left of the reply.
      audio.interrupt()
      if phase == .speaking { phase = .listening }
    case "response.output_audio_transcript.done", "response.audio_transcript.done":
      let t = s("transcript").trimmingCharacters(in: .whitespacesAndNewlines)
      if !t.isEmpty { caption = t }
    case "response.function_call_arguments.done":
      let args = (s("arguments").data(using: .utf8).flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]) ?? [:]
      tool(id: s("call_id"), name: s("name"), args: args)
    case "error":
      let message = (v["error"] as? [String: Any])?["message"] as? String ?? "the voice model reported an error"
      if phase == .connecting { finish(message) }
    default:
      break
    }
  }

  // MARK: Tools

  private func tool(id: String, name: String, args: [String: Any]) {
    switch name {
    case "end_conversation", "end_call":
      // Let the goodbye play, then hang up.
      Task {
        for _ in 0..<50 where self.audio.playing { try? await Task.sleep(for: .milliseconds(100)) }
        self.hangUp()
      }
    case "ask_mercury":
      let q = (args["question"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      guard !q.isEmpty else {
        result(id, "No question was given: ask the user what they need, then call ask_mercury with a clear request.")
        return
      }
      phase = .working
      Task {
        let out: String
        do {
          let (reply, thread) = try await model.ask(q, threadId: threadId, voiceCall: callId)
          threadId = thread
          out = Self.spoken(reply)
        } catch {
          out = "Mercury couldn't do it: \(WatchModel.message(error)). Tell the user plainly."
        }
        guard self.active else { return }
        self.phase = .speaking
        self.result(id, out)
      }
    case "answer_approval":
      result(id, "On the watch, approvals are answered on screen: tell the user to tap Allow or Deny on their watch.")
    default:
      result(id, "There's no tool called \(name).")
    }
  }

  private func result(_ id: String, _ output: String) {
    send(["type": "conversation.item.create", "item": ["type": "function_call_output", "call_id": id, "output": output]])
    send(["type": "response.create"])
  }

  /// What the voice reads out: the answer without links and code, and a note that the rest is in the chat.
  static func spoken(_ reply: String) -> String {
    var text = reply.replacingOccurrences(of: #"```[\s\S]*?```"#, with: " ", options: .regularExpression)
    text = text.replacingOccurrences(of: #"\[([^\]]+)\]\([^)]+\)"#, with: "$1", options: .regularExpression)
    text = text.replacingOccurrences(of: #"https?://\S+"#, with: " ", options: .regularExpression)
    let detailed = text.count < reply.count || text.count > 1200
    text = String(text.prefix(1200)).trimmingCharacters(in: .whitespacesAndNewlines)
    if text.isEmpty { text = "Done." }
    return detailed ? text + "\n[The links and details are in the user's Mercury chat: say you've put them there, don't read them out.]" : text
  }
}

extension WatchCall: CXProviderDelegate {
  nonisolated func providerDidReset(_ provider: CXProvider) {
    Task { @MainActor in if self.active { self.finish("The call was reset.") } }
  }

  nonisolated func provider(_ provider: CXProvider, perform action: CXStartCallAction) {
    do {
      // Ready for watchOS to activate it (activating is the system's job during a call).
      try AVAudioSession.sharedInstance().setCategory(.playAndRecord, mode: .voiceChat, options: [])
    } catch {}
    provider.reportOutgoingCall(with: action.callUUID, startedConnectingAt: .now)
    action.fulfill()
  }

  nonisolated func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
    action.fulfill()
    Task { @MainActor in
      self.callUUID = nil
      if self.active { self.finish(nil) }
    }
  }

  nonisolated func provider(_ provider: CXProvider, perform action: CXSetMutedCallAction) {
    let on = action.isMuted
    action.fulfill()
    Task { @MainActor in self.muted = on; self.audio.muted = on }
  }

  nonisolated func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {
    Task { @MainActor in
      if let id = self.callUUID { provider.reportOutgoingCall(with: id, connectedAt: .now) }
      self.connect()
    }
  }

  nonisolated func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) {
    Task { @MainActor in if self.active { self.finish(nil) } }
  }
}

/// The call's audio: the microphone as 24 kHz 16-bit mono chunks (base64, about every 100 ms),
/// and the voice's 24 kHz 16-bit audio played back as it arrives.
final class CallAudio: @unchecked Sendable {
  var onChunk: (String) -> Void = { _ in }
  var muted = false
  var playing: Bool { player.isPlaying && pending > 0 }

  private let engine = AVAudioEngine()
  private let player = AVAudioPlayerNode()
  private let wire = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 24_000, channels: 1, interleaved: true)!
  private let playFormat = AVAudioFormat(standardFormatWithSampleRate: 24_000, channels: 1)!
  private var converter: AVAudioConverter?
  private var outgoing = Data()
  private var pending = 0
  private let lock = NSLock()

  func start() throws {
    engine.attach(player)
    engine.connect(player, to: engine.mainMixerNode, format: playFormat)
    let input = engine.inputNode
    let micFormat = input.outputFormat(forBus: 0)
    converter = AVAudioConverter(from: micFormat, to: wire)
    input.installTap(onBus: 0, bufferSize: 2048, format: micFormat) { [weak self] buffer, _ in self?.mic(buffer) }
    engine.prepare()
    try engine.start()
    player.play()
  }

  func stop() {
    engine.inputNode.removeTap(onBus: 0)
    player.stop()
    engine.stop()
  }

  /// Stop what's playing now (the owner started talking).
  func interrupt() {
    player.stop()
    lock.lock(); pending = 0; lock.unlock()
    player.play()
  }

  private func mic(_ buffer: AVAudioPCMBuffer) {
    guard !muted, let converter else { return }
    let ratio = wire.sampleRate / buffer.format.sampleRate
    guard let out = AVAudioPCMBuffer(pcmFormat: wire, frameCapacity: AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 32) else { return }
    var fed = false
    var error: NSError?
    converter.convert(to: out, error: &error) { _, status in
      if fed { status.pointee = .noDataNow; return nil }
      fed = true
      status.pointee = .haveData
      return buffer
    }
    guard error == nil, out.frameLength > 0, let samples = out.int16ChannelData else { return }
    outgoing.append(Data(bytes: samples[0], count: Int(out.frameLength) * 2))
    // About 100 ms of audio per message.
    if outgoing.count >= 4800 {
      let chunk = outgoing
      outgoing = Data()
      onChunk(chunk.base64EncodedString())
    }
  }

  func play(base64: String) {
    guard let data = Data(base64Encoded: base64), data.count >= 2 else { return }
    let frames = data.count / 2
    guard let buffer = AVAudioPCMBuffer(pcmFormat: playFormat, frameCapacity: AVAudioFrameCount(frames)), let out = buffer.floatChannelData else { return }
    buffer.frameLength = AVAudioFrameCount(frames)
    data.withUnsafeBytes { raw in
      let pcm = raw.bindMemory(to: Int16.self)
      for i in 0..<frames { out[0][i] = Float(pcm[i]) / 32768 }
    }
    lock.lock(); pending += 1; lock.unlock()
    player.scheduleBuffer(buffer) { [weak self] in
      guard let self else { return }
      self.lock.lock(); self.pending = max(0, self.pending - 1); self.lock.unlock()
    }
    if !player.isPlaying { player.play() }
  }
}
