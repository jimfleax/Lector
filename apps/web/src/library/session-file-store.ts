/**
 * Session-scoped in-memory binary file store (Phase 2).
 *
 * Holds File references for the active browser tab only — no IndexedDB/OPFS
 * persistence yet (Phase 4). After a reload the book metadata remains in the
 * API library and the reader prompts the user to re-select the local file.
 */
export interface SessionFileStore {
  set(publicId: string, file: File): void;
  get(publicId: string): File | undefined;
  has(publicId: string): boolean;
  delete(publicId: string): boolean;
  clear(): void;
  readonly size: number;
}

export function createSessionFileStore(): SessionFileStore {
  const files = new Map<string, File>();

  return {
    set(publicId: string, file: File): void {
      files.set(publicId, file);
    },
    get(publicId: string): File | undefined {
      return files.get(publicId);
    },
    has(publicId: string): boolean {
      return files.has(publicId);
    },
    delete(publicId: string): boolean {
      return files.delete(publicId);
    },
    clear(): void {
      files.clear();
    },
    get size(): number {
      return files.size;
    },
  };
}
