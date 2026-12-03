import SwiftUI

/// Mercury's replies are Markdown. On the watch: headings, lists, quotes, code blocks and tables
/// read as such, and bold, italics, `code` and links inline.
struct WatchMarkdown: View {
  let text: String

  var body: some View {
    VStack(alignment: .leading, spacing: 5) {
      ForEach(Array(Self.blocks(text).enumerated()), id: \.offset) { _, block in view(block) }
    }
  }

  enum Block: Equatable {
    case heading(String)
    case paragraph(String)
    case bullet(String, marker: String)
    case quote(String)
    case code(String)
    case row([String])
    case rule
  }

  @ViewBuilder private func view(_ b: Block) -> some View {
    switch b {
    case .heading(let t):
      Text(Self.inline(t)).font(.footnote.weight(.bold))
    case .paragraph(let t):
      Text(Self.inline(t)).font(.caption)
    case .bullet(let t, let marker):
      HStack(alignment: .firstTextBaseline, spacing: 4) {
        Text(marker).font(.caption).foregroundStyle(.secondary)
        Text(Self.inline(t)).font(.caption)
      }
    case .quote(let t):
      Text(Self.inline(t)).font(.caption).italic().foregroundStyle(.secondary)
        .padding(.leading, 6).overlay(alignment: .leading) { Rectangle().fill(.secondary).frame(width: 2) }
    case .code(let t):
      Text(t).font(.system(size: 11, design: .monospaced)).padding(6)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 6).fill(Color.gray.opacity(0.25)))
    case .row(let cells):
      Text(Self.inline(cells.joined(separator: " · "))).font(.caption2)
    case .rule:
      Divider()
    }
  }

  /// Bold, italics, `code` and links, as the system reads them.
  static func inline(_ s: String) -> AttributedString {
    (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
  }

  static func blocks(_ text: String) -> [Block] {
    var out: [Block] = []
    var paragraph: [String] = []
    var code: [String]?
    func flush() {
      if !paragraph.isEmpty { out.append(.paragraph(paragraph.joined(separator: " "))); paragraph = [] }
    }
    for raw in text.components(separatedBy: "\n") {
      let line = raw.trimmingCharacters(in: .whitespaces)
      if line.hasPrefix("```") {
        if let c = code { out.append(.code(c.joined(separator: "\n"))); code = nil } else { flush(); code = [] }
        continue
      }
      if code != nil { code!.append(raw); continue }
      if line.isEmpty { flush(); continue }
      if let m = line.range(of: #"^#{1,6}\s+"#, options: .regularExpression) {
        flush(); out.append(.heading(String(line[m.upperBound...]))); continue
      }
      if line.range(of: #"^(-{3,}|\*{3,}|_{3,})$"#, options: .regularExpression) != nil { flush(); out.append(.rule); continue }
      if let m = line.range(of: #"^[-*+]\s+(\[[ xX]\]\s+)?"#, options: .regularExpression) {
        flush()
        let box = line[m].contains("[x]") || line[m].contains("[X]") ? "☑" : line[m].contains("[ ]") ? "☐" : "•"
        out.append(.bullet(String(line[m.upperBound...]), marker: box)); continue
      }
      if let m = line.range(of: #"^\d+[.)]\s+"#, options: .regularExpression) {
        flush(); out.append(.bullet(String(line[m.upperBound...]), marker: String(line[m]).trimmingCharacters(in: .whitespaces))); continue
      }
      if line.hasPrefix(">") { flush(); out.append(.quote(line.drop(while: { $0 == ">" || $0 == " " }).description)); continue }
      if line.hasPrefix("|") {
        flush()
        // The separator row (|---|:--:|) carries nothing to read.
        if line.range(of: #"^\|?[\s:|-]+\|?$"#, options: .regularExpression) != nil { continue }
        let cells = line.split(separator: "|").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        out.append(.row(cells)); continue
      }
      paragraph.append(line)
    }
    if let c = code { out.append(.code(c.joined(separator: "\n"))) }
    flush()
    return out
  }
}
