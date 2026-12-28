export {};

interface IpcError {
  code: string;
  message: string;
}

type IpcResult<T> = { ok: true; data: T } | { ok: false; error: IpcError };

interface AppInfo {
  appName: string;
  version: string;
  platform: string;
  arch: string;
  electronVersion: string;
  isPackaged: boolean;
  signingStatus: "unsigned_alpha";
}

interface LibraryBook {
  bookId: string;
  originalFilename: string;
  format: "txt" | "epub" | "pdf" | "html";
  sizeBytes: number;
  sha256: string;
  importedAt: string;
  title?: string;
  author?: string;
}

interface BookContent {
  bookId: string;
  originalFilename: string;
  format: "txt" | "epub" | "pdf" | "html";
  content: string;
}

interface AuthStorageStatus {
  mode: "os_encrypted" | "session_only";
  backend?: string;
  persistentAllowed: boolean;
  warning?: string;
}

interface LectorDesktopBridge {
  getAppInfo: () => Promise<IpcResult<AppInfo>>;
  listBooks: () => Promise<IpcResult<LibraryBook[]>>;
  importBook: (request?: { sourcePath?: string }) => Promise<IpcResult<LibraryBook | null>>;
  readBook: (request: { bookId: string }) => Promise<IpcResult<BookContent>>;
  deleteBook: (request: { bookId: string }) => Promise<IpcResult<{ deleted: boolean }>>;
  getAuthStorageStatus: () => Promise<IpcResult<AuthStorageStatus>>;
}

declare global {
  interface Window {
    lectorDesktop?: LectorDesktopBridge;
  }
}

const appTitleEl = document.getElementById("app-title");
const appMetaEl = document.getElementById("app-meta");
const signingBadgeEl = document.getElementById("signing-badge");
const storageStatusEl = document.getElementById("storage-status");
const storageWarningEl = document.getElementById("storage-warning");
const importBtn = document.getElementById("import-book-btn") as HTMLButtonElement | null;
const bookListEl = document.getElementById("book-list");
const emptyStateEl = document.getElementById("empty-state");
const readerTitleEl = document.getElementById("reader-title");
const readerFormatEl = document.getElementById("reader-format");
const readerTextEl = document.getElementById("reader-text");
const readerHtmlEl = document.getElementById("reader-html") as HTMLIFrameElement | null;
const readerStatusEl = document.getElementById("reader-status");

function setReaderMessage(message: string): void {
  if (readerTextEl) {
    readerTextEl.hidden = true;
    readerTextEl.textContent = "";
  }
  if (readerHtmlEl) {
    readerHtmlEl.hidden = true;
    readerHtmlEl.removeAttribute("srcdoc");
  }
  if (readerStatusEl) {
    readerStatusEl.hidden = false;
    readerStatusEl.textContent = message;
  }
}

async function openBook(bookId: string): Promise<void> {
  const bridge = window.lectorDesktop;
  if (!bridge) {
    return;
  }

  const res = await bridge.readBook({ bookId });
  if (!res.ok) {
    setReaderMessage(`Failed to open book: ${res.error.message}`);
    return;
  }

  if (readerTitleEl) {
    readerTitleEl.textContent = res.data.originalFilename;
  }
  if (readerFormatEl) {
    readerFormatEl.textContent = res.data.format.toUpperCase();
  }
  if (readerStatusEl) {
    readerStatusEl.hidden = true;
  }

  if (res.data.format === "html" && readerHtmlEl && readerTextEl) {
    readerTextEl.hidden = true;
    readerHtmlEl.hidden = false;
    readerHtmlEl.srcdoc = res.data.content;
    return;
  }

  if (readerTextEl && readerHtmlEl) {
    readerHtmlEl.hidden = true;
    readerHtmlEl.removeAttribute("srcdoc");
    readerTextEl.hidden = false;
    readerTextEl.textContent = res.data.content;
  }
}

async function removeBook(bookId: string): Promise<void> {
  const bridge = window.lectorDesktop;
  if (!bridge) {
    return;
  }

  const res = await bridge.deleteBook({ bookId });
  if (!res.ok) {
    setReaderMessage(`Failed to delete book: ${res.error.message}`);
    return;
  }

  await refreshLibrary();
}

function renderBookList(books: LibraryBook[]): void {
  if (!bookListEl || !emptyStateEl) {
    return;
  }

  bookListEl.textContent = "";
  emptyStateEl.hidden = books.length > 0;

  for (const book of books) {
    const li = document.createElement("li");
    li.className = "book-item";

    const openButton = document.createElement("button");
    openButton.type = "button";
    openButton.className = "book-open";
    openButton.textContent = book.title ?? book.originalFilename;
    openButton.addEventListener("click", () => {
      void openBook(book.bookId);
    });

    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "book-delete";
    deleteButton.textContent = "Delete";
    deleteButton.addEventListener("click", () => {
      void removeBook(book.bookId);
    });

    li.append(openButton, deleteButton);
    bookListEl.append(li);
  }
}

async function refreshLibrary(): Promise<void> {
  const bridge = window.lectorDesktop;
  if (!bridge) {
    return;
  }

  const res = await bridge.listBooks();
  if (!res.ok) {
    setReaderMessage(`Unable to load library: ${res.error.message}`);
    return;
  }
  renderBookList(res.data);
}

async function init(): Promise<void> {
  const bridge = window.lectorDesktop;
  if (!bridge) {
    setReaderMessage("Desktop preload bridge unavailable.");
    return;
  }

  const [infoRes, storageRes] = await Promise.all([
    bridge.getAppInfo(),
    bridge.getAuthStorageStatus(),
  ]);

  if (infoRes.ok) {
    if (appTitleEl) {
      appTitleEl.textContent = infoRes.data.appName;
    }
    if (appMetaEl) {
      appMetaEl.textContent = `v${infoRes.data.version} · ${infoRes.data.platform}/${infoRes.data.arch}`;
    }
    if (signingBadgeEl) {
      signingBadgeEl.textContent = infoRes.data.signingStatus;
    }
  }

  if (storageRes.ok) {
    if (storageStatusEl) {
      storageStatusEl.textContent = `storage: ${storageRes.data.mode}`;
    }
    if (storageWarningEl && storageRes.data.mode === "session_only") {
      storageWarningEl.hidden = false;
      storageWarningEl.textContent =
        storageRes.data.warning ?? "Keyring unavailable; running in session_only mode.";
    }
  }

  importBtn?.addEventListener("click", () => {
    void (async () => {
      const imported = await bridge.importBook({});
      if (!imported.ok) {
        setReaderMessage(`Import failed: ${imported.error.message}`);
        return;
      }
      if (imported.data) {
        await refreshLibrary();
        await openBook(imported.data.bookId);
      }
    })();
  });

  await refreshLibrary();
}

void init();
