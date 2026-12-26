/**
 * @lector/application
 * Use cases and repository/platform port interfaces.
 * Depends only on @lector/domain; never imports frameworks or infrastructure.
 */
import type { PublicId } from "@lector/domain";

export interface BookBinaryStore {
  has(bookId: PublicId): Promise<boolean>;
  get(bookId: PublicId): Promise<ArrayBuffer | null>;
  put(bookId: PublicId, data: ArrayBuffer): Promise<void>;
  delete(bookId: PublicId): Promise<void>;
}

export interface ConnectivityMonitor {
  isOnline(): boolean;
  subscribe(listener: (online: boolean) => void): () => void;
}
