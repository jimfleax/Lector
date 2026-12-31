import type { UpsertReadingProgressRequest } from "@lector/contracts";
import type { ReaderLocator, ReaderSelection } from "@lector/reader-core";

export type ReaderActivityEvent =
  | {
      readonly type: "locationchange";
      readonly locator: ReaderLocator;
      readonly timestamp: string;
    }
  | {
      readonly type: "selectionchange";
      readonly selection: ReaderSelection | null;
      readonly timestamp: string;
    };

export interface ProgressSyncScheduler {
  schedule(bookId: string, payload: UpsertReadingProgressRequest): void;
  flush(): Promise<void>;
  cancel(): void;
}

export type ReaderStatus =
  | "idle"
  | "loading"
  | "waiting_for_drive"
  | "downloading"
  | "download_error"
  | "ready"
  | "missing_file"
  | "error";
