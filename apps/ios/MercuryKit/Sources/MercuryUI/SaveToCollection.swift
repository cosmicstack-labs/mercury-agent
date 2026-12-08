import SwiftUI
import MercuryCore

/// Collections of saved chats, shared by the save sheet and the Saved list. Saved (the default)
/// is always there; a runtime from before collections answers with an error and `supported` turns
/// false, so saving stays a plain bookmark there.
@MainActor @Observable
final class CollectionsModel {
  var list: [SaveCollection] = [.saved]
  var supported = true
  var error: String?
  let client: MercuryClient

  init(client: MercuryClient) { self.client = client }

  func load() async {
    do {
      let l = try await client.collections()
      list = l.isEmpty ? [.saved] : l
      supported = true
    } catch MercuryError.server(404, _) {
      supported = false
    } catch {
      self.error = error.localizedDescription
    }
  }

  func create(_ name: String) async -> SaveCollection? {
    do {
      let c = try await client.createCollection(name)
      await load()
      return c
    } catch {
      self.error = error.localizedDescription
      return nil
    }
  }

  func rename(_ id: String, to name: String) async {
    do { list = try await client.renameCollection(id, to: name); error = nil }
    catch { self.error = error.localizedDescription }
  }

  func delete(_ id: String) async {
    do { list = try await client.deleteCollection(id); error = nil }
    catch { self.error = error.localizedDescription }
  }

  func named(_ id: String?) -> SaveCollection { SaveCollection.of(id, in: list) }
}

/// What opens after a chat is saved, as when saving a post: it's already in Saved, and here it can
/// move to another collection or a new one, or be unsaved.
struct SaveToCollectionSheet: View {
  var collections: CollectionsModel
  /// Where the chat is now.
  var current: String?
  /// Move it (the id of an existing or just-created collection).
  var move: (String) -> Void
  var unsave: () -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var naming = false
  @State private var newName = ""

  var body: some View {
    let here = collections.named(current)
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 10) {
        Image(systemName: "bookmark.fill").font(.system(size: 17)).foregroundStyle(Theme.ink)
        (Text("Saved to ").foregroundStyle(Theme.ink3) + Text(here.name).foregroundStyle(Theme.ink).bold())
          .font(.system(size: 16))
          .lineLimit(1)
        Spacer()
        Button("Done") { dismiss() }.font(.system(size: 16, weight: .medium)).foregroundStyle(Theme.ink)
      }
      .padding(.horizontal, 20).padding(.top, 20).padding(.bottom, 14)

      Text("Move to").font(.system(size: 13, weight: .medium)).foregroundStyle(Theme.ink3)
        .padding(.horizontal, 20).padding(.bottom, 6)

      ScrollView {
        VStack(spacing: 2) {
          ForEach(collections.list) { c in
            Button {
              if c.id != here.id { move(c.id) }
              dismiss()
            } label: {
              HStack(spacing: 12) {
                Image(systemName: c.isDefault ? "bookmark" : "folder")
                  .font(.system(size: 16)).foregroundStyle(Theme.ink3).frame(width: 22)
                Text(c.name).font(.system(size: 16)).foregroundStyle(Theme.ink).lineLimit(1)
                Spacer()
                if c.count > 0 { Text("\(c.count)").font(.system(size: 13).monospacedDigit()).foregroundStyle(Theme.ink4) }
                if c.id == here.id { Image(systemName: "checkmark").font(.system(size: 14, weight: .semibold)).foregroundStyle(Theme.ink) }
              }
              .padding(.horizontal, 20).frame(height: 48).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(c.id == here.id ? .isSelected : [])
          }
          Button { newName = ""; naming = true } label: {
            HStack(spacing: 12) {
              Image(systemName: "plus").font(.system(size: 16)).foregroundStyle(Theme.ink3).frame(width: 22)
              Text("New collection").font(.system(size: 16)).foregroundStyle(Theme.ink)
              Spacer()
            }
            .padding(.horizontal, 20).frame(height: 48).contentShape(Rectangle())
          }
          .buttonStyle(.plain)
        }
      }

      if let e = collections.error {
        Text(e).font(.system(size: 13)).foregroundStyle(Theme.red).padding(.horizontal, 20).padding(.top, 6)
      }

      Divider().overlay(Theme.line).padding(.top, 6)
      Button(role: .destructive) { unsave(); dismiss() } label: {
        Label("Remove from saved", systemImage: "bookmark.slash").font(.system(size: 16))
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.horizontal, 20).frame(height: 52).contentShape(Rectangle())
      }
      .buttonStyle(.plain).foregroundStyle(Theme.ink2)
    }
    .background(Theme.bg)
    .presentationDetents([.medium, .large])
    .presentationDragIndicator(.visible)
    .task { await collections.load() }
    .alert("New collection", isPresented: $naming) {
      TextField("Trip ideas", text: $newName)
      Button("Save") {
        let name = newName.trimmingCharacters(in: .whitespacesAndNewlines)
        Task {
          if let c = await collections.create(name) { move(c.id); dismiss() }
        }
      }
      .disabled(CollectionName.invalid(newName))
      Button("Cancel", role: .cancel) {}
    } message: { Text("Up to \(SaveCollection.nameMax) characters.") }
  }
}

enum CollectionName {
  static func clean(_ s: String) -> String {
    s.split(whereSeparator: \.isWhitespace).joined(separator: " ")
  }
  static func invalid(_ s: String) -> Bool {
    let c = clean(s)
    return c.isEmpty || c.count > SaveCollection.nameMax
  }
}

/// The Saved list's collection filter: All, Saved, then the owner's, and a New chip. A collection
/// of the owner's can be renamed or deleted from its chip's menu.
struct CollectionChips: View {
  var collections: CollectionsModel
  @Binding var selected: String?
  var allCount: Int
  @State private var naming = false
  @State private var renaming: SaveCollection?
  @State private var deleting: SaveCollection?
  @State private var name = ""

  var body: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: 8) {
        chip("All", count: allCount, on: selected == nil) { selected = nil }
        ForEach(collections.list) { c in
          chip(c.name, count: c.count, on: selected == c.id) { selected = c.id }
            .contextMenu {
              if !c.isDefault {
                Button { name = c.name; renaming = c } label: { Label("Rename", systemImage: "pencil") }
                Button(role: .destructive) { deleting = c } label: { Label("Delete collection", systemImage: "trash") }
              }
            }
        }
        Button { name = ""; naming = true } label: {
          Label("New", systemImage: "plus").font(.system(size: 14)).foregroundStyle(Theme.ink3)
            .padding(.horizontal, 12).frame(height: 32)
            .overlay(Capsule().strokeBorder(Theme.line, style: StrokeStyle(lineWidth: 1, dash: [4, 3])))
        }
        .buttonStyle(.plain)
        .accessibilityLabel("New collection")
      }
      .padding(.horizontal, 16)
    }
    .task { await collections.load() }
    .onChange(of: collections.list) { _, list in
      if let s = selected, !list.contains(where: { $0.id == s }) { selected = nil }
    }
    .alert("New collection", isPresented: $naming) {
      TextField("Trip ideas", text: $name)
      Button("Save") { Task { if let c = await collections.create(CollectionName.clean(name)) { selected = c.id } } }
        .disabled(CollectionName.invalid(name))
      Button("Cancel", role: .cancel) {}
    }
    .alert("Rename collection", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
      TextField("Name", text: $name)
      Button("Save") { if let c = renaming { Task { await collections.rename(c.id, to: CollectionName.clean(name)) } } }
        .disabled(CollectionName.invalid(name))
      Button("Cancel", role: .cancel) {}
    }
    .confirmationDialog(deleting.map { "Delete “\($0.name)”?" } ?? "", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible) {
      Button("Delete", role: .destructive) { if let c = deleting { Task { await collections.delete(c.id) } } }
    } message: {
      Text(deleting.map { $0.count == 0 ? "It's empty. Nothing else changes." : "Its \($0.count == 1 ? "chat stays" : "\($0.count) chats stay") saved and move to Saved." } ?? "")
    }
  }

  private func chip(_ label: String, count: Int, on: Bool, tap: @escaping () -> Void) -> some View {
    Button(action: tap) {
      HStack(spacing: 6) {
        Text(label).lineLimit(1)
        if count > 0 { Text("\(count)").monospacedDigit().foregroundStyle(Theme.ink4) }
      }
      .font(.system(size: 14, weight: on ? .medium : .regular))
      .foregroundStyle(on ? Theme.ink : Theme.ink3)
      .padding(.horizontal, 12).frame(height: 32)
      .background(Capsule().fill(on ? Theme.surface3 : Color.clear))
      .overlay(Capsule().strokeBorder(on ? Color.clear : Theme.line, lineWidth: 1))
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(on ? .isSelected : [])
  }
}
