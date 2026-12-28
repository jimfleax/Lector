/**
 * @lector/domain — Curated public-domain fallback quotes about reading and books.
 *
 * RULE: Pure domain module — zero node, framework, database, browser, or external API imports.
 */

export interface CuratedReadingQuote {
  readonly quote: string;
  readonly author: string;
  readonly work?: string;
  readonly categories: readonly string[];
}

export const FALLBACK_READING_QUOTES: readonly CuratedReadingQuote[] = [
  {
    quote: "A room without books is like a body without a soul.",
    author: "Marcus Tullius Cicero",
    categories: ["books", "reading"],
  },
  {
    quote: "I have always imagined that Paradise will be a kind of library.",
    author: "Jorge Luis Borges",
    work: "Poem of the Gifts",
    categories: ["books", "reading"],
  },
  {
    quote: "We read to know we are not alone.",
    author: "C. S. Lewis",
    categories: ["reading"],
  },
  {
    quote:
      "A great book should leave you with many experiences, and slightly exhausted at the end.",
    author: "William Styron",
    categories: ["books", "reading"],
  },
  {
    quote: "To learn to read is to light a fire; every syllable that is spelled out is a spark.",
    author: "Victor Hugo",
    categories: ["reading"],
  },
  {
    quote: "There is no friend as loyal as a book.",
    author: "Ernest Hemingway",
    categories: ["books"],
  },
  {
    quote:
      "The reading of all good books is like conversation with the finest minds of past centuries.",
    author: "René Descartes",
    work: "Discourse on the Method",
    categories: ["books", "reading"],
  },
  {
    quote: "Books are a uniquely portable magic.",
    author: "Stephen King",
    work: "On Writing",
    categories: ["books", "reading"],
  },
  {
    quote: "I declare after all there is no enjoyment like reading!",
    author: "Jane Austen",
    work: "Pride and Prejudice",
    categories: ["reading"],
  },
  {
    quote: "A house without books is like a room without windows.",
    author: "Heinrich Mann",
    categories: ["books"],
  },
  {
    quote:
      "If you only read the books that everyone else is reading, you can only think what everyone else is thinking.",
    author: "Haruki Murakami",
    work: "Norwegian Wood",
    categories: ["reading", "books"],
  },
  {
    quote: "Once you learn to read, you will be forever free.",
    author: "Frederick Douglass",
    categories: ["reading"],
  },
  {
    quote: "A book is a dream that you hold in your hand.",
    author: "Neil Gaiman",
    categories: ["books"],
  },
  {
    quote:
      "You don’t have to burn books to destroy a culture. Just get people to stop reading them.",
    author: "Ray Bradbury",
    categories: ["books", "reading"],
  },
  {
    quote:
      "The person, be it gentleman or lady, who has not pleasure in a good novel, must be intolerably stupid.",
    author: "Jane Austen",
    work: "Northanger Abbey",
    categories: ["reading", "books"],
  },
  {
    quote:
      "Reading furnishes the mind only with materials of knowledge; it is thinking that makes what we read ours.",
    author: "John Locke",
    categories: ["reading"],
  },
];

function hashDateKey(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * Formats a Date into `YYYY-MM-DD` using UTC calendar components.
 */
export function formatUtcDateKey(date: Date = new Date()): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Picks a deterministic curated fallback quote for a given date key.
 */
export function pickFallbackReadingQuote(dateKey: string, offset = 0): CuratedReadingQuote {
  const pool = FALLBACK_READING_QUOTES;
  const idx = (hashDateKey(dateKey) + Math.abs(Math.floor(offset))) % pool.length;
  return (
    pool[idx] ?? {
      quote: "We read to know we are not alone.",
      author: "C. S. Lewis",
      categories: ["reading"],
    }
  );
}
