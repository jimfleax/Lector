export type GlossaryCategory = "character" | "concept" | "place" | "other";

export const GLOSSARY_CATEGORIES: ReadonlyArray<{
  readonly id: GlossaryCategory;
  readonly label: string;
}> = [
  { id: "character", label: "Character" },
  { id: "concept", label: "Concept" },
  { id: "place", label: "Place" },
  { id: "other", label: "Other" },
];

export interface GlossaryEntry {
  readonly id: string;
  readonly bookId: string;
  readonly term: string;
  readonly category: GlossaryCategory;
  readonly note: string;
  readonly firstSeenProgress?: number | undefined;
  readonly firstSeenLabel?: string | undefined;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CreateGlossaryEntryInput {
  readonly bookId: string;
  readonly term: string;
  readonly category?: GlossaryCategory | undefined;
  readonly note?: string | undefined;
  readonly firstSeenProgress?: number | undefined;
  readonly firstSeenLabel?: string | undefined;
}

export interface UpdateGlossaryEntryInput {
  readonly term?: string | undefined;
  readonly category?: GlossaryCategory | undefined;
  readonly note?: string | undefined;
  readonly firstSeenProgress?: number | null | undefined;
  readonly firstSeenLabel?: string | null | undefined;
}

export interface ListGlossaryOptions {
  readonly maxProgress?: number | undefined;
  readonly excludeEqualProgress?: boolean | undefined;
  readonly category?: GlossaryCategory | "all" | undefined;
  readonly query?: string | undefined;
  readonly storage?: Storage | null | undefined;
}

export const GLOSSARY_STORAGE_PREFIX = "lector:catchup-glossary:v1";

const VALID_CATEGORIES = new Set<string>(["character", "concept", "place", "other"]);

export function clampProgress(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function getSafeStorage(): Storage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return null;
    }
    return window.localStorage;
  } catch {
    return null;
  }
}

function buildStorageKey(bookId: string): string {
  return `${GLOSSARY_STORAGE_PREFIX}:${bookId.trim()}`;
}

function createId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `gloss-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function sanitizeEntry(raw: unknown, expectedBookId: string): GlossaryEntry | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const candidate = raw as Record<string, unknown>;
  const id = typeof candidate.id === "string" ? candidate.id.trim() : "";
  const term = typeof candidate.term === "string" ? candidate.term.trim() : "";
  if (!id || !term) {
    return null;
  }
  const category: GlossaryCategory =
    typeof candidate.category === "string" && VALID_CATEGORIES.has(candidate.category)
      ? (candidate.category as GlossaryCategory)
      : "other";
  const note = typeof candidate.note === "string" ? candidate.note.trim() : "";
  const bookId =
    typeof candidate.bookId === "string" && candidate.bookId.trim().length > 0
      ? candidate.bookId.trim()
      : expectedBookId;
  const firstSeenProgress =
    typeof candidate.firstSeenProgress === "number" && Number.isFinite(candidate.firstSeenProgress)
      ? clampProgress(candidate.firstSeenProgress)
      : undefined;
  const firstSeenLabel =
    typeof candidate.firstSeenLabel === "string" && candidate.firstSeenLabel.trim().length > 0
      ? candidate.firstSeenLabel.trim().slice(0, 120)
      : undefined;
  const now = new Date().toISOString();
  const createdAt =
    typeof candidate.createdAt === "string" && candidate.createdAt.length > 0
      ? candidate.createdAt
      : now;
  const updatedAt =
    typeof candidate.updatedAt === "string" && candidate.updatedAt.length > 0
      ? candidate.updatedAt
      : createdAt;

  return {
    id,
    bookId,
    term: term.slice(0, 160),
    category,
    note: note.slice(0, 2000),
    ...(firstSeenProgress !== undefined ? { firstSeenProgress } : {}),
    ...(firstSeenLabel !== undefined ? { firstSeenLabel } : {}),
    createdAt,
    updatedAt,
  };
}

function readRawEntries(
  bookId: string,
  storage: Storage | null = getSafeStorage(),
): GlossaryEntry[] {
  const normalizedBookId = bookId.trim();
  if (!normalizedBookId || !storage) {
    return [];
  }
  try {
    const raw = storage.getItem(buildStorageKey(normalizedBookId));
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    const entries: GlossaryEntry[] = [];
    for (const item of parsed) {
      const sanitized = sanitizeEntry(item, normalizedBookId);
      if (sanitized) {
        entries.push(sanitized);
      }
    }
    return entries;
  } catch {
    return [];
  }
}

function writeRawEntries(
  bookId: string,
  entries: ReadonlyArray<GlossaryEntry>,
  storage: Storage | null = getSafeStorage(),
): boolean {
  const normalizedBookId = bookId.trim();
  if (!normalizedBookId || !storage) {
    return false;
  }
  try {
    storage.setItem(buildStorageKey(normalizedBookId), JSON.stringify(entries));
    return true;
  } catch {
    return false;
  }
}

function sortEntries(entries: GlossaryEntry[]): GlossaryEntry[] {
  return [...entries].sort((a, b) => {
    const termCmp = a.term.localeCompare(b.term, undefined, { sensitivity: "base" });
    if (termCmp !== 0) {
      return termCmp;
    }
    return a.createdAt.localeCompare(b.createdAt);
  });
}

export function listGlossaryEntries(
  bookId: string,
  options: ListGlossaryOptions = {},
): GlossaryEntry[] {
  const storage = options.storage === undefined ? getSafeStorage() : options.storage;
  const entries = readRawEntries(bookId, storage);
  const maxProgress =
    options.maxProgress !== undefined ? clampProgress(options.maxProgress) : undefined;
  const category = options.category ?? "all";
  const query = options.query?.trim().toLocaleLowerCase() ?? "";

  const filtered = entries.filter((entry) => {
    if (maxProgress !== undefined && entry.firstSeenProgress !== undefined) {
      if (options.excludeEqualProgress) {
        if (entry.firstSeenProgress >= maxProgress) {
          return false;
        }
      } else if (entry.firstSeenProgress > maxProgress) {
        return false;
      }
    }
    if (category !== "all" && entry.category !== category) {
      return false;
    }
    if (query.length > 0) {
      const haystack = `${entry.term} ${entry.note}`.toLocaleLowerCase();
      if (!haystack.includes(query)) {
        return false;
      }
    }
    return true;
  });

  return sortEntries(filtered);
}

export function addGlossaryEntry(
  input: CreateGlossaryEntryInput,
  storage: Storage | null = getSafeStorage(),
): GlossaryEntry | null {
  const bookId = input.bookId.trim();
  const term = input.term.trim();
  if (!bookId || !term) {
    return null;
  }
  const now = new Date().toISOString();
  const category: GlossaryCategory =
    input.category && VALID_CATEGORIES.has(input.category) ? input.category : "other";
  const firstSeenProgress =
    input.firstSeenProgress !== undefined && Number.isFinite(input.firstSeenProgress)
      ? clampProgress(input.firstSeenProgress)
      : undefined;
  const firstSeenLabel = input.firstSeenLabel?.trim().slice(0, 120) || undefined;

  const entry: GlossaryEntry = {
    id: createId(),
    bookId,
    term: term.slice(0, 160),
    category,
    note: (input.note ?? "").trim().slice(0, 2000),
    ...(firstSeenProgress !== undefined ? { firstSeenProgress } : {}),
    ...(firstSeenLabel !== undefined ? { firstSeenLabel } : {}),
    createdAt: now,
    updatedAt: now,
  };

  const existing = readRawEntries(bookId, storage);
  writeRawEntries(bookId, [...existing, entry], storage);
  return entry;
}

export function updateGlossaryEntry(
  bookId: string,
  id: string,
  patch: UpdateGlossaryEntryInput,
  storage: Storage | null = getSafeStorage(),
): GlossaryEntry | null {
  const normalizedBookId = bookId.trim();
  if (!normalizedBookId || !id) {
    return null;
  }
  const existing = readRawEntries(normalizedBookId, storage);
  const index = existing.findIndex((entry) => entry.id === id);
  if (index === -1) {
    return null;
  }
  const current = existing[index];
  if (!current) {
    return null;
  }

  const nextTerm = patch.term !== undefined ? patch.term.trim().slice(0, 160) : current.term;
  if (!nextTerm) {
    return null;
  }
  const nextCategory: GlossaryCategory =
    patch.category && VALID_CATEGORIES.has(patch.category) ? patch.category : current.category;
  const nextNote = patch.note !== undefined ? patch.note.trim().slice(0, 2000) : current.note;
  const nextFirstSeenProgress =
    patch.firstSeenProgress === null
      ? undefined
      : patch.firstSeenProgress !== undefined && Number.isFinite(patch.firstSeenProgress)
        ? clampProgress(patch.firstSeenProgress)
        : current.firstSeenProgress;
  const nextFirstSeenLabel =
    patch.firstSeenLabel === null
      ? undefined
      : patch.firstSeenLabel !== undefined
        ? patch.firstSeenLabel.trim().slice(0, 120) || undefined
        : current.firstSeenLabel;

  const updated: GlossaryEntry = {
    id: current.id,
    bookId: current.bookId,
    term: nextTerm,
    category: nextCategory,
    note: nextNote,
    ...(nextFirstSeenProgress !== undefined ? { firstSeenProgress: nextFirstSeenProgress } : {}),
    ...(nextFirstSeenLabel !== undefined ? { firstSeenLabel: nextFirstSeenLabel } : {}),
    createdAt: current.createdAt,
    updatedAt: new Date().toISOString(),
  };

  const next = [...existing];
  next[index] = updated;
  writeRawEntries(normalizedBookId, next, storage);
  return updated;
}

export function deleteGlossaryEntry(
  bookId: string,
  id: string,
  storage: Storage | null = getSafeStorage(),
): boolean {
  const normalizedBookId = bookId.trim();
  if (!normalizedBookId || !id) {
    return false;
  }
  const existing = readRawEntries(normalizedBookId, storage);
  const next = existing.filter((entry) => entry.id !== id);
  if (next.length === existing.length) {
    return false;
  }
  writeRawEntries(normalizedBookId, next, storage);
  return true;
}

export function clearBookGlossary(
  bookId: string,
  storage: Storage | null = getSafeStorage(),
): void {
  const normalizedBookId = bookId.trim();
  if (!normalizedBookId || !storage) {
    return;
  }
  try {
    storage.removeItem(buildStorageKey(normalizedBookId));
  } catch {
    // Ignore storage removal errors cleanly.
  }
}
