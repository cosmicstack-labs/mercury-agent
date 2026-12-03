import AVFAudio
import Foundation
import Observation
import WatchKit

/// What the call did, printed to the device console for debugging.
func callLog(_ s: String) { print("[MercuryCall] \(s)") }

/// A live voice call with Mercury from the watch.
///
/// watchOS only lets an app hold a live connection to a voice model inside a CallKit VoIP call
/// (which needs push, not available to every signing team), so your Mercury holds the call
/// (src/voice/watch-relay.ts: the phone call's engine, voice, instructions and tools) and the watch
/// trades audio with it in small requests, about eight a second: phone-quality µ-law at 8 kHz both
/// ways. Mercury hears you while it talks (talk over it to interrupt), answers in about a second,
/// and asks Mercury itself for anything real.
@MainActor @Observable
final class WatchCall {
  enum Phase: Equatable { case idle, connecting, listening, speaking, working, ended(String?) }

  var phase: Phase = .idle
  /// What you said last, and what Mercury said last.
  var heard = ""
  var said = ""
  var muted = false
  var started: Date?
  /// The microphone's level, 0…1, for the screen.
  var level: Double = 0

  private let model: WatchModel
  private var relayId: String?
  private let audio = CallAudio()
  private var loop: Task<Void, Never>?
  private var ticks: Task<Void, Never>?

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
      // voiceChat: the system's echo cancellation, so Mercury doesn't hear itself.
      try s.setCategory(.playAndRecord, mode: .voiceChat, options: [])
      _ = try await s.activate(options: [])
      let started = try await model.call("POST", "/api/voice/relay", body: [:], timeout: 20)
      guard let id = started["id"] as? String else { throw WatchError.server("Mercury didn't start the call.") }
      self.relayId = id
      audio.onLevel = { [weak self] l in Task { @MainActor in self?.level = l } }
      try audio.start()
    } catch {
      callLog("start: \(error)")
      finish(WatchModel.message(error))
      return
    }
    WKInterfaceDevice.current().play(.start)
    self.started = .now
    loop = Task { await self.run() }
  }

  func hangUp() {
    if let id = relayId { Task { _ = try? await model.call("DELETE", "/api/voice/relay/\(id)") } }
    finish(nil)
  }

  func toggleMute() {
    muted.toggle()
    audio.muted = muted
    WKInterfaceDevice.current().play(.click)
  }

  private func finish(_ why: String?) {
    callLog("finish: \(why ?? "hung up")")
    loop?.cancel()
    ticks?.cancel()
    audio.stop()
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    if active || phase == .connecting { WKInterfaceDevice.current().play(.stop) }
    phase = .ended(why)
  }

  // MARK: The call

  private func run() async {
    var misses = 0
    while !Task.isCancelled, active, let id = relayId {
      let began = Date.now
      let chunk = audio.takeMic()
      do {
        let r = try await model.relay(id, chunk)
        misses = 0
        if let b64 = r["audio"] as? String, !b64.isEmpty, let data = Data(base64Encoded: b64) { audio.play(ulaw: data) }
        for e in r["events"] as? [String] ?? [] where e == "interrupted" { audio.flush() }
        if let h = r["heard"] as? String, !h.isEmpty { heard = h }
        if let s = r["said"] as? String, !s.isEmpty { said = s }
        if r["ended"] != nil || r["state"] as? String == "ended" {
          // Let the goodbye finish, then hang up.
          for _ in 0..<40 where audio.playing { try? await Task.sleep(for: .milliseconds(100)) }
          let why = (r["ended"] as? String).flatMap { $0.isEmpty ? nil : $0 }
          finish(why.map { "The call ended: \($0)." })
          return
        }
        apply(r["state"] as? String)
      } catch {
        misses += 1
        callLog("relay: \(error)")
        if misses >= 8 { finish("Lost the connection to Mercury."); return }
      }
      // About eight exchanges a second (the server holds a quiet one up to 200 ms itself).
      let spent = Date.now.timeIntervalSince(began)
      if spent < 0.12 { try? await Task.sleep(for: .milliseconds(Int((0.12 - spent) * 1000))) }
    }
  }

  private func apply(_ state: String?) {
    let next: Phase
    switch state {
    case "connecting": next = .connecting
    case "speaking": next = .speaking
    case "working": next = .working
    default: next = audio.playing ? .speaking : .listening
    }
    guard next != phase else { return }
    phase = next
    // Feel what's happening without looking: a tap when it's your turn, a soft tick while Mercury works.
    switch next {
    case .listening: WKInterfaceDevice.current().play(.click)
    case .working:
      ticks?.cancel()
      ticks = Task {
        while !Task.isCancelled, self.phase == .working {
          self.audio.tick()
          try? await Task.sleep(for: .seconds(1.4))
        }
      }
    default: break
    }
  }
}

/// The call's audio: the microphone as 8 kHz µ-law, and Mercury's 8 kHz µ-law voice played as it
/// arrives. While Mercury talks, only clearly louder speech (you, close to the watch) is sent, so
/// its own voice from the speaker doesn't interrupt it.
final class CallAudio: @unchecked Sendable {
  var muted = false
  var onLevel: (Double) -> Void = { _ in }
  var playing: Bool { lock.withLock { queued > 0 } }

  private let engine = AVAudioEngine()
  private let player = AVAudioPlayerNode()
  private let wire = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 8000, channels: 1, interleaved: true)!
  private let playFormat = AVAudioFormat(standardFormatWithSampleRate: 8000, channels: 1)!
  private var converter: AVAudioConverter?
  private var mic = Data()
  private var queued = 0
  private let lock = NSLock()
  private var lastLevel = Date.distantPast

  func start() throws {
    engine.attach(player)
    engine.connect(player, to: engine.mainMixerNode, format: playFormat)
    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    converter = AVAudioConverter(from: format, to: wire)
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in self?.capture(buffer) }
    engine.prepare()
    try engine.start()
    player.play()
  }

  func stop() {
    engine.inputNode.removeTap(onBus: 0)
    player.stop()
    engine.stop()
  }

  /// The microphone audio gathered since the last call (µ-law).
  func takeMic() -> Data {
    lock.withLock { let d = mic; mic = Data(); return d }
  }

  private func capture(_ buffer: AVAudioPCMBuffer) {
    guard let converter else { return }
    let capacity = AVAudioFrameCount(Double(buffer.frameLength) * 8000 / buffer.format.sampleRate) + 16
    guard let out = AVAudioPCMBuffer(pcmFormat: wire, frameCapacity: capacity) else { return }
    var fed = false
    var error: NSError?
    converter.convert(to: out, error: &error) { _, status in
      if fed { status.pointee = .noDataNow; return nil }
      fed = true
      status.pointee = .haveData
      return buffer
    }
    guard error == nil, out.frameLength > 0, let s = out.int16ChannelData?[0] else { return }
    let n = Int(out.frameLength)
    var sum = 0.0
    for i in 0..<n { let v = Double(s[i]) / 32768; sum += v * v }
    let rms = sqrt(sum / Double(n))
    let db = 20 * log10(max(rms, 1e-6))
    if Date.now.timeIntervalSince(lastLevel) > 0.1 {
      lastLevel = .now
      onLevel(max(0, min(1, (db + 55) / 45)))
    }
    // Muted, or Mercury talking and this isn't clearly someone speaking up: send silence.
    let gated = muted || (playing && db < -24)
    var bytes = [UInt8](repeating: 0xFF, count: n)
    if !gated { for i in 0..<n { bytes[i] = Self.ulaw(s[i]) } }
    lock.withLock { mic.append(contentsOf: bytes) }
  }

  func play(ulaw: Data) {
    let frames = ulaw.count
    guard frames > 0, let buffer = AVAudioPCMBuffer(pcmFormat: playFormat, frameCapacity: AVAudioFrameCount(frames)), let out = buffer.floatChannelData else { return }
    buffer.frameLength = AVAudioFrameCount(frames)
    ulaw.withUnsafeBytes { raw in
      let b = raw.bindMemory(to: UInt8.self)
      for i in 0..<frames { out[0][i] = Float(Self.linear(b[i])) / 32768 }
    }
    schedule(buffer)
  }

  /// Drop what's still to play (you talked over Mercury).
  func flush() {
    player.stop()
    lock.withLock { queued = 0 }
    player.play()
  }

  /// A soft, short tick: Mercury is working on it.
  func tick() {
    let frames = 480
    guard let buffer = AVAudioPCMBuffer(pcmFormat: playFormat, frameCapacity: AVAudioFrameCount(frames)), let out = buffer.floatChannelData else { return }
    buffer.frameLength = AVAudioFrameCount(frames)
    for i in 0..<frames {
      let t = Double(i) / 8000
      out[0][i] = Float(sin(2 * .pi * 880 * t) * 0.12 * exp(-t * 40))
    }
    player.scheduleBuffer(buffer)
    if !player.isPlaying { player.play() }
  }

  private func schedule(_ buffer: AVAudioPCMBuffer) {
    lock.withLock { queued += 1 }
    player.scheduleBuffer(buffer) { [weak self] in
      guard let self else { return }
      self.lock.withLock { self.queued = max(0, self.queued - 1) }
    }
    if !player.isPlaying { player.play() }
  }

  // G.711 µ-law, as the server reads and writes it.
  static func ulaw(_ sample: Int16) -> UInt8 {
    let bias = 0x84
    var s = Int(sample)
    let sign = s < 0 ? 0x80 : 0
    s = min(abs(s), 32635) + bias
    var exponent = 7
    var mask = 0x4000
    while (s & mask) == 0 && exponent > 0 { exponent -= 1; mask >>= 1 }
    let mantissa = (s >> (exponent + 3)) & 0x0F
    return UInt8(~(sign | (exponent << 4) | mantissa) & 0xFF)
  }

  static func linear(_ u: UInt8) -> Int {
    let v = Int(~u & 0xFF)
    let sign = v & 0x80
    let exponent = (v >> 4) & 0x07
    let mantissa = v & 0x0F
    let sample = (((mantissa << 3) + 0x84) << exponent) - 0x84
    return sign != 0 ? -sample : sample
  }
}
