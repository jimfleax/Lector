import type { BookRecord } from "@lector/contracts";
import { type ChangeEvent, type FormEvent, useState } from "react";
import type { LibraryApiClient } from "./api.js";
import type { SessionFileStore } from "./session-file-store.js";
import { type UseLibraryResult, useLibrary } from "./useLibrary.js";

export interface LibraryViewProps {
  readonly api: LibraryApiClient;
  readonly fileStore: SessionFileStore;
  readonly onOpenBook: (book: BookRecord) => void;
  readonly autoLoad?: boolean;
  /** Optional externally-managed hook result for tests or custom shells. */
  readonly library?: UseLibraryResult;
}

export function LibraryView(props: LibraryViewProps) {
  const { api, fileStore, onOpenBook, autoLoad = true, library: externalLibrary } = props;
  const internalLibrary = useLibrary({
    api,
    fileStore,
    autoLoad: externalLibrary ? false : autoLoad,
  });
  const library = externalLibrary ?? internalLibrary;

  const [newCollectionName, setNewCollectionName] = useState("");

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }
    void library.importFile(file);
  };

  const handleCreateCollection = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = newCollectionName.trim();
    if (!name) {
      return;
    }
    void library.createCollection(name).then((created) => {
      if (created) {
        setNewCollectionName("");
      }
    });
  };

  const handleSelectCollection = (collectionId: string | null) => {
    library.setActiveCollectionId(collectionId);
    void library.refresh(collectionId);
  };

  return (
    <section aria-label="Library" style={{ marginTop: "1.5rem", width: "100%" }}>
      <header
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "0.75rem",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: "1rem",
        }}
      >
        <h2 style={{ margin: 0, fontSize: "1.2rem" }}>Library</h2>
        <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
          <label htmlFor="lector-import-file" style={{ fontSize: "0.9rem", fontWeight: 500 }}>
            Import book
          </label>
          <input
            id="lector-import-file"
            type="file"
            accept=".epub,.pdf,.txt,.html,.htm"
            disabled={library.busy}
            onChange={handleFileChange}
          />
          <button
            type="button"
            disabled={library.loading || library.busy}
            onClick={() => void library.refresh()}
          >
            Refresh
          </button>
        </div>
      </header>

      {library.errorMessage !== null && (
        <div role="alert" style={{ marginBottom: "0.75rem", color: "#991b1b" }}>
          {library.errorMessage}
        </div>
      )}

      <nav aria-label="Collections" style={{ marginBottom: "1rem" }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center" }}>
          <button
            type="button"
            aria-pressed={library.activeCollectionId === null}
            onClick={() => handleSelectCollection(null)}
          >
            All books
          </button>
          {library.collections.map((collection) => (
            <button
              key={collection.publicId}
              type="button"
              aria-pressed={library.activeCollectionId === collection.publicId}
              onClick={() => handleSelectCollection(collection.publicId)}
            >
              {collection.name}
            </button>
          ))}
        </div>

        <form
          onSubmit={handleCreateCollection}
          style={{ display: "flex", gap: "0.5rem", marginTop: "0.5rem", flexWrap: "wrap" }}
        >
          <label htmlFor="lector-new-collection" style={{ position: "absolute", left: "-9999px" }}>
            New collection name
          </label>
          <input
            id="lector-new-collection"
            type="text"
            placeholder="New collection"
            value={newCollectionName}
            disabled={library.busy}
            onChange={(event) => setNewCollectionName(event.target.value)}
          />
          <button type="submit" disabled={library.busy || newCollectionName.trim() === ""}>
            Create collection
          </button>
        </form>
      </nav>

      {library.loading ? (
        <p>Loading library…</p>
      ) : library.books.length === 0 ? (
        <p>No books yet. Import an EPUB, PDF, TXT, or HTML file to start reading.</p>
      ) : (
        <ul aria-label="Books" style={{ listStyle: "none", padding: 0, margin: 0 }}>
          {library.books.map((book) => {
            const hasFile = library.hasSessionFile(book.publicId);
            return (
              <li
                key={book.publicId}
                style={{
                  border: "1px solid #d4d4d8",
                  borderRadius: 6,
                  padding: "0.75rem",
                  marginBottom: "0.5rem",
                  display: "flex",
                  flexWrap: "wrap",
                  gap: "0.5rem",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <div>
                  <strong>{book.title}</strong>
                  {book.authors.length > 0 && <span> — {book.authors.join(", ")}</span>}
                  <div style={{ fontSize: "0.85rem", color: "#52525b" }}>
                    <span>{book.format.toUpperCase()}</span>
                    {" · "}
                    <span>{book.status.replace(/_/g, " ")}</span>
                    {!hasFile && " · File needed to open"}
                  </div>
                </div>
                <div style={{ display: "flex", gap: "0.5rem" }}>
                  <button type="button" onClick={() => onOpenBook(book)}>
                    Open
                  </button>
                  <button
                    type="button"
                    disabled={library.busy}
                    onClick={() => void library.deleteBook(book.publicId)}
                  >
                    Delete
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
