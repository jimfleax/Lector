import type { BookRecord } from "@lector/contracts";
import type { ChangeEvent } from "react";
import type { LibraryApiClient } from "../library/api.js";
import type { SessionFileStore } from "../library/session-file-store.js";
import { ReaderSettingsPanel } from "./ReaderSettingsPanel.js";
import { type UseReaderControllerResult, useReaderController } from "./useReaderController.js";

export interface ReaderShellProps {
  readonly book: BookRecord;
  readonly api: Pick<LibraryApiClient, "getProgress" | "upsertProgress">;
  readonly fileStore: SessionFileStore;
  readonly onBack: () => void;
  readonly pdfWorkerSrc?: string;
  /** Optional externally-managed controller result for tests or custom shells. */
  readonly controller?: UseReaderControllerResult;
}

export function ReaderShell(props: ReaderShellProps) {
  const { book, api, fileStore, onBack, pdfWorkerSrc, controller: externalController } = props;
  const internalController = useReaderController({
    book,
    api,
    fileStore,
    ...(pdfWorkerSrc !== undefined ? { pdfWorkerSrc } : {}),
  });
  const controller = externalController ?? internalController;

  const handleReselect = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }
    void controller.reselectFile(file);
  };

  const progressPercent = Math.round(controller.progress * 100);

  return (
    <section aria-label={`Reader: ${book.title}`} style={{ marginTop: "1.5rem", width: "100%" }}>
      <header
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "0.75rem",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: "0.5rem",
        }}
      >
        <div style={{ display: "flex", gap: "0.75rem", alignItems: "center", flexWrap: "wrap" }}>
          <button type="button" onClick={onBack}>
            Back to library
          </button>
          <h2 style={{ margin: 0, fontSize: "1.15rem" }}>{book.title}</h2>
        </div>
        <span aria-live="polite" style={{ fontSize: "0.9rem", color: "#52525b" }}>
          {progressPercent}%
        </span>
      </header>

      {controller.errorMessage !== null && (
        <div role="alert" style={{ marginBottom: "0.5rem", color: "#991b1b" }}>
          {controller.errorMessage}
        </div>
      )}

      {controller.missingFile ? (
        <section
          aria-label="Re-select local book file"
          style={{
            border: "1px solid #d4d4d8",
            borderRadius: 6,
            padding: "1rem",
            marginTop: "0.75rem",
          }}
        >
          <p style={{ marginTop: 0 }}>
            This book file is not stored in this browser session. Re-select the local{" "}
            <strong>{book.format.toUpperCase()}</strong> file to continue reading.
          </p>
          <label
            htmlFor="lector-reselect-file"
            style={{ display: "block", marginBottom: "0.35rem" }}
          >
            Choose local file
          </label>
          <input
            id="lector-reselect-file"
            type="file"
            accept={book.format === "html" ? ".html,.htm" : `.${book.format}`}
            onChange={handleReselect}
          />
        </section>
      ) : (
        <>
          <ReaderSettingsPanel
            capabilities={controller.capabilities}
            presentation={controller.presentation}
            zoom={controller.zoom}
            onChangePresentation={(settings) => void controller.applyPresentation(settings)}
            onChangeZoom={(zoom) => void controller.setZoom(zoom)}
          />

          {controller.controls.showPagination && (
            <nav
              aria-label="Pagination"
              style={{ display: "flex", gap: "0.5rem", margin: "0.5rem 0" }}
            >
              <button type="button" onClick={() => void controller.stepPage(-1)}>
                Previous
              </button>
              <button type="button" onClick={() => void controller.stepPage(1)}>
                Next
              </button>
            </nav>
          )}

          {controller.controls.showToc && controller.toc.length > 0 && (
            <nav aria-label="Table of contents" style={{ margin: "0.5rem 0" }}>
              <strong>Contents</strong>
              <ul style={{ margin: "0.25rem 0", paddingLeft: "1.25rem" }}>
                {controller.toc.map((item) => (
                  <li key={item.id}>
                    <button type="button" onClick={() => void controller.goTo(item.anchor)}>
                      {item.label}
                    </button>
                  </li>
                ))}
              </ul>
            </nav>
          )}

          {controller.status === "loading" && <p>Opening book…</p>}

          <div
            ref={controller.mountRef}
            data-testid="reader-surface"
            style={{
              border: "1px solid #d4d4d8",
              borderRadius: 6,
              minHeight: 320,
              width: "100%",
              boxSizing: "border-box",
              overflowWrap: "break-word",
            }}
          />
        </>
      )}
    </section>
  );
}
