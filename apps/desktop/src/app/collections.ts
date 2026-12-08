import { create } from "zustand";
import * as api from "~/api/mercury";
import type { SaveCollection } from "~/api/types";

/** The default collection: every saved chat without another collection is in it. */
export const DEFAULT_COLLECTION: SaveCollection = { id: "saved", name: "Saved", default: true, count: 0 };

interface CollectionsState {
  list: SaveCollection[];
  /** False on a runtime from before collections: saving still works, without the picker. */
  supported: boolean;
  set(list: SaveCollection[]): void;
}

export const useCollections = create<CollectionsState>((set) => ({
  list: [DEFAULT_COLLECTION],
  supported: true,
  set: (list) => set({ list: list.length ? list : [DEFAULT_COLLECTION] }),
}));

export async function refreshCollections(): Promise<void> {
  try {
    useCollections.getState().set((await api.chat.collections()).collections);
    useCollections.setState({ supported: true });
  } catch {
    useCollections.setState({ supported: false, list: [DEFAULT_COLLECTION] });
  }
}

/** Create a collection (or get the one with that name) and return it. */
export async function createCollection(name: string): Promise<SaveCollection> {
  const res = await api.chat.createCollection(name);
  useCollections.getState().set(res.collections);
  return res.collection;
}

export async function renameCollection(id: string, name: string): Promise<void> {
  useCollections.getState().set((await api.chat.renameCollection(id, name)).collections);
}

/** Delete a collection; its chats stay saved, in Saved. */
export async function deleteCollection(id: string): Promise<void> {
  useCollections.getState().set((await api.chat.deleteCollection(id)).collections);
}

/** The collection a saved chat is in, by id; an unknown or missing id is Saved. */
export function collectionOf(list: SaveCollection[], id: string | undefined): SaveCollection {
  return list.find((c) => c.id === id) ?? list.find((c) => c.default) ?? DEFAULT_COLLECTION;
}
