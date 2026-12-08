/**
 * Collections for saved threads: like saving a post to a collection.
 *
 * Saving a thread puts it in the default collection, "Saved", unless the
 * owner picks or creates another. The default always exists and is not
 * stored: every thread saved before collections existed (no collectionId)
 * is in it, and so is any thread whose collection was deleted or is unknown
 * here (for example, one synced from another Mercury).
 *
 * Stored next to the sessions as collections.json.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export interface SaveCollection {
  id: string;
  name: string;
  createdAt: number;
}

export const DEFAULT_COLLECTION_ID = 'saved';
export const DEFAULT_COLLECTION_NAME = 'Saved';
export const COLLECTION_NAME_MAX = 40;
export const MAX_COLLECTIONS = 100;

export class CollectionError extends Error {
  constructor(message: string, readonly status: 400 | 404 | 409) {
    super(message);
  }
}

/** A name as stored: one line, single spaces, at most COLLECTION_NAME_MAX characters. */
export function cleanCollectionName(raw: unknown): string {
  if (typeof raw !== 'string') throw new CollectionError('Give the collection a name.', 400);
  const name = raw.replace(/\s+/g, ' ').trim();
  if (!name) throw new CollectionError('Give the collection a name.', 400);
  if (name.length > COLLECTION_NAME_MAX) throw new CollectionError(`Keep the name to ${COLLECTION_NAME_MAX} characters.`, 400);
  return name;
}

export class CollectionStore {
  private readonly path: string;
  private items: SaveCollection[];

  constructor(rootDir: string) {
    this.path = join(rootDir, 'collections.json');
    this.items = this.load();
  }

  /** The owner's collections, oldest first, without the default. */
  list(): SaveCollection[] {
    return this.items.map((c) => ({ ...c }));
  }

  /** True for the default and for every stored collection. */
  has(id: string): boolean {
    return id === DEFAULT_COLLECTION_ID || this.items.some((c) => c.id === id);
  }

  /** The collection a thread is in: its own when it still exists, otherwise the default. */
  resolve(id: string | undefined): string {
    return id && this.has(id) ? id : DEFAULT_COLLECTION_ID;
  }

  /** Create a collection. A name that already exists (ignoring case) returns that collection instead of a copy. */
  create(rawName: unknown): SaveCollection {
    const name = cleanCollectionName(rawName);
    const key = name.toLowerCase();
    if (key === DEFAULT_COLLECTION_NAME.toLowerCase()) return { id: DEFAULT_COLLECTION_ID, name: DEFAULT_COLLECTION_NAME, createdAt: 0 };
    const existing = this.items.find((c) => c.name.toLowerCase() === key);
    if (existing) return { ...existing };
    if (this.items.length >= MAX_COLLECTIONS) throw new CollectionError(`You can have up to ${MAX_COLLECTIONS} collections.`, 409);
    const created: SaveCollection = { id: `c_${randomUUID().replace(/-/g, '').slice(0, 12)}`, name, createdAt: Date.now() };
    this.items.push(created);
    this.write();
    return { ...created };
  }

  rename(id: string, rawName: unknown): SaveCollection {
    if (id === DEFAULT_COLLECTION_ID) throw new CollectionError(`"${DEFAULT_COLLECTION_NAME}" is the default collection and keeps its name.`, 400);
    const item = this.items.find((c) => c.id === id);
    if (!item) throw new CollectionError('Collection not found.', 404);
    const name = cleanCollectionName(rawName);
    const clash = name.toLowerCase() === DEFAULT_COLLECTION_NAME.toLowerCase()
      || this.items.some((c) => c.id !== id && c.name.toLowerCase() === name.toLowerCase());
    if (clash) throw new CollectionError(`There is already a collection called "${name}".`, 409);
    item.name = name;
    this.write();
    return { ...item };
  }

  /** Remove a collection (not the default). Its threads stay saved and fall back to the default. */
  delete(id: string): void {
    if (id === DEFAULT_COLLECTION_ID) throw new CollectionError(`"${DEFAULT_COLLECTION_NAME}" is the default collection and can't be deleted.`, 400);
    const before = this.items.length;
    this.items = this.items.filter((c) => c.id !== id);
    if (this.items.length === before) throw new CollectionError('Collection not found.', 404);
    this.write();
  }

  private load(): SaveCollection[] {
    if (!existsSync(this.path)) return [];
    try {
      const parsed = JSON.parse(readFileSync(this.path, 'utf8')) as { collections?: unknown };
      if (!Array.isArray(parsed.collections)) return [];
      return parsed.collections.filter((c): c is SaveCollection =>
        !!c && typeof c === 'object'
        && typeof (c as SaveCollection).id === 'string' && (c as SaveCollection).id !== DEFAULT_COLLECTION_ID
        && typeof (c as SaveCollection).name === 'string' && (c as SaveCollection).name.trim() !== ''
        && typeof (c as SaveCollection).createdAt === 'number');
    } catch {
      return [];
    }
  }

  private write(): void {
    const temp = `${this.path}.${process.pid}.tmp`;
    writeFileSync(temp, `${JSON.stringify({ version: 1, collections: this.items }, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
    renameSync(temp, this.path);
  }
}
