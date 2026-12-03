import Foundation

// Auto / Ask Me / Allow All (ADR-053): Mercury checks each risky action itself with a reviewer
// model and never asks (anything it blocks is reported), asks before each risky step, or just
// does it. One setting for the whole Mercury, the same one Desktop's composer picker and status
// bar switch (apps/desktop/src/app/permission.ts is the reference).

public enum PermissionMode: String, Sendable, Equatable, CaseIterable {
  /// Listed first: the recommended mode.
  case auto = "auto"
  case askMe = "ask-me"
  case allowAll = "allow-all"

  public var allowAll: Bool { self == .allowAll }

  public var title: String {
    switch self {
    case .auto: "Auto"
    case .askMe: "Ask Me"
    case .allowAll: "Allow All"
    }
  }

  public var detail: String {
    switch self {
    case .auto: "Mercury checks risky steps itself; blocks are reported"
    case .askMe: "Approve each risky step"
    case .allowAll: "Just do it (only MCP and sends still ask)"
    }
  }

  /// The SF Symbol in the picker.
  public var symbol: String {
    switch self {
    case .auto: "sparkles"
    case .askMe: "shield"
    case .allowAll: "shield.slash"
    }
  }

  /// The mode a settings answer names: `bypassPermissions` wins (an older Mercury only sends
  /// that), then `permissionMode == "auto"`, else Ask Me.
  public static func from(bypassPermissions: Bool?, permissionMode: String?) -> PermissionMode? {
    if bypassPermissions == true { return .allowAll }
    if permissionMode == "auto" { return .auto }
    if bypassPermissions != nil || permissionMode.flatMap(PermissionMode.init(rawValue:)) != nil { return .askMe }
    return nil
  }

  /// GET/PUT /api/chat/settings, nil when it says nothing about permissions.
  public static func decode(_ data: Data) -> PermissionMode? {
    guard let j = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return nil }
    return from(bypassPermissions: j["bypassPermissions"] as? Bool, permissionMode: j["permissionMode"] as? String)
  }

  /// The runtime's live `status` event (`permission: "auto" | "allow-all" | "ask-me"`), nil when it doesn't say.
  public static func fromStatus(_ data: [String: Any]) -> PermissionMode? {
    (data["permission"] as? String).flatMap(PermissionMode.init(rawValue:))
  }
}

extension MercuryClient {
  /// GET /api/chat/settings: Auto, Ask Me or Allow All.
  public func permissionMode() async throws -> PermissionMode {
    let (data, res) = try await send(request("GET", "/api/chat/settings"))
    switch res.statusCode {
    case 200..<300:
      guard let m = PermissionMode.decode(data) else { throw MercuryError.server(res.statusCode, "Mercury didn't say how it asks.") }
      return m
    case 401: throw MercuryError.unauthorized
    default: throw MercuryError.server(res.statusCode, Self.message(data))
    }
  }

  /// PUT /api/chat/settings { permissionMode, bypassPermissions } (both: a Mercury from before Auto
  /// reads only the flag, and its answer says what it really applied). A current Mercury switches
  /// at once for a paired device; an older one answers 428 for Allow All (run it through an
  /// OwnerGate, `approval` then carries the owner's go-ahead). Returns the mode Mercury now has.
  public func setPermissionMode(_ mode: PermissionMode, approval: String? = nil) async throws -> PermissionMode {
    let body: [String: Any] = ["permissionMode": mode.rawValue, "bypassPermissions": mode.allowAll]
    let (data, res) = try await send(gated("PUT", "/api/chat/settings", body: body, approval: approval))
    switch res.statusCode {
    case 200..<300: return PermissionMode.decode(data) ?? mode
    case 401: throw MercuryError.unauthorized
    case 428:
      let j = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
      if let id = j["approvalId"] as? String, let code = j["code"] as? String {
        throw MercuryError.needsOwner(OwnerQuestion(id: id, code: code, where_: j["where"] as? String ?? "this computer", message: j["error"] as? String ?? "Waiting for the owner."))
      }
      throw MercuryError.server(428, j["error"] as? String)
    default: throw MercuryError.server(res.statusCode, Self.message(data))
    }
  }
}
